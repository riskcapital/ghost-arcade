/**
 * The Ableton bridge in LAN mode, end to end on this computer: the app's
 * listener (electron/ableton-bridge.cjs) on test ports, and a stand-in for
 * the script in Live in its own Python process (ableton/GhostArcade/lan.py,
 * the file the real script signs with), talking over this computer's network
 * address so the listener sees it as another computer.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import dgram from 'node:dgram';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const APP_PORT = 21050 + Math.floor(Math.random() * 400);
const SCRIPT_PORT = APP_PORT + 500;
process.env.GA_ABLETON_APP_PORT = String(APP_PORT);
process.env.GA_ABLETON_SCRIPT_PORT = String(SCRIPT_PORT);
const require = createRequire(import.meta.url);
const auth = require(join(ROOT, 'electron/ableton-lan-auth.cjs'));
const bridge = require(join(ROOT, 'electron/ableton-bridge.cjs'));

const lanAddress = Object.values(networkInterfaces()).flat().find((a) => a && a.family === 'IPv4' && !a.internal)?.address ?? null;
const hasPython = (() => { try { require('node:child_process').execFileSync('python3', ['-c', 'pass']); return true; } catch { return false; } })();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const received: unknown[] = [];
const win = { isDestroyed: () => false, webContents: { send: (ch: string, payload: unknown) => { if (ch === 'ableton-bridge-msg') received.push(...(payload as unknown[])); } } };

/** The script in Live, signing with lan.py: argv = key, app host, app port, its own port, mode. */
const PEER = `
import json, socket, sys, time
sys.path.insert(0, sys.argv[1])
import lan
key, host, app_port, port, mode = sys.argv[2], sys.argv[3], int(sys.argv[4]), int(sys.argv[5]), sys.argv[6]
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
s.bind(("0.0.0.0", port))
s.settimeout(5)
send = lambda text: s.sendto(text.encode("utf-8"), (host, app_port))
if mode == "good":
    send(lan.seal(key, {"t": "hello", "v": 8, "tempo": 123, "lan": True}))
elif mode == "unsigned":
    send(json.dumps({"t": "hello", "v": 8, "tempo": 666}))
elif mode == "wrongkey":
    send(lan.seal("00" * 32, {"t": "hello", "v": 8, "tempo": 667}))
elif mode == "replay":
    p = lan.seal(key, {"t": "hello", "v": 8, "tempo": 124})
    send(p); time.sleep(0.05); send(p)
elif mode == "stale":
    send(lan.seal(key, {"t": "hello", "v": 8, "tempo": 668}, now=time.time() * 1000 - 60000))
if mode == "good":
    data, addr = s.recvfrom(65536)
    msg, why = lan.open_packet(key, data.decode("utf-8"), lan.ReplayGuard())
    print("PEER " + json.dumps({"msg": msg, "why": why}))
    sys.stdout.flush()
`;

function peer(key: string, mode: string): Promise<{ msg: unknown; why: string | null } | null> {
  const p = spawn('python3', ['-c', PEER, join(ROOT, 'ableton/GhostArcade'), key, lanAddress!, String(APP_PORT), String(SCRIPT_PORT), mode], { stdio: ['ignore', 'pipe', 'inherit'] });
  let out = '';
  p.stdout.on('data', (d) => (out += d));
  return new Promise((resolve) => p.on('exit', () => {
    const line = out.split('\n').find((l) => l.startsWith('PEER '));
    resolve(line ? JSON.parse(line.slice(5)) : null);
  }));
}

describe('signed datagrams, the same in JavaScript and Python', () => {
  it('JS seals, JS opens; tampering, a wrong key, a replay and a stale one are refused', () => {
    const key = auth.newKey();
    const guard = auth.createReplayGuard();
    const sealed = auth.seal(key, { t: 'fire_scene', i: 2 });
    expect(auth.open(key, sealed, guard).message).toEqual({ t: 'fire_scene', i: 2 });
    expect(auth.open(key, sealed, guard).reason).toBe('replayed');
    expect(auth.open(auth.newKey(), auth.seal(key, { a: 1 }), guard).reason).toBe('bad signature');
    const tampered = JSON.parse(auth.seal(key, { t: 'stop' }));
    tampered.b = JSON.stringify({ t: 'play' });
    expect(auth.open(key, JSON.stringify(tampered), guard).reason).toBe('bad signature');
    expect(auth.open(key, auth.seal(key, { a: 1 }, Date.now() - 60000), guard).reason).toBe('stale');
    expect(auth.open(key, JSON.stringify({ t: 'hello' }), guard).reason).toBe('unsigned');
    expect(auth.pairingCode(key)).toMatch(/^[A-Z2-9]{6}$/);
  });

  it.runIf(hasPython)('Python seals what JavaScript opens, and the other way round', async () => {
    const key = auth.newKey();
    const { execFileSync } = await import('node:child_process');
    const fromPy = execFileSync('python3', ['-c', `import sys; sys.path.insert(0, sys.argv[1]); import lan; print(lan.seal(sys.argv[2], {"t": "hello", "name": "Scène ✓"}))`, join(ROOT, 'ableton/GhostArcade'), key]).toString().trim();
    expect(auth.open(key, fromPy, auth.createReplayGuard()).message).toEqual({ t: 'hello', name: 'Scène ✓' });
    const toPy = auth.seal(key, { t: 'fire_scene', i: 3, name: 'Ü' });
    const opened = execFileSync('python3', ['-c', `import sys, json; sys.path.insert(0, sys.argv[1]); import lan; m, why = lan.open_packet(sys.argv[2], sys.argv[3], lan.ReplayGuard()); print(json.dumps([m, why]))`, join(ROOT, 'ableton/GhostArcade'), key, toPy]).toString().trim();
    expect(JSON.parse(opened)).toEqual([{ t: 'fire_scene', i: 3, name: 'Ü' }, null]);
  });
});

describe.runIf(hasPython && lanAddress)('the bridge between two processes over the network address', () => {
  const key = auth.newKey();

  beforeAll(async () => {
    bridge.configureLan({ enabled: true, key });
    const started = await bridge.start(win);
    expect(started.ok).toBe(true);
  });
  afterAll(() => bridge.stop());

  it('a signed script is heard, and the app answers it signed at the address it spoke from', async () => {
    received.length = 0;
    const answer = peer(key, 'good');
    for (let n = 0; n < 100 && !received.length; n++) await sleep(20);
    expect(received).toEqual([{ t: 'hello', v: 8, tempo: 123, lan: true }]);
    expect(bridge.status().lan.peer).toBe(lanAddress);
    expect(bridge.send({ t: 'fire_scene', i: 1 }).ok).toBe(true);
    expect(await answer).toEqual({ msg: { t: 'fire_scene', i: 1 }, why: null });
  });

  it('unsigned, wrongly signed, replayed and stale datagrams from the network are dropped and counted', async () => {
    received.length = 0;
    const before = bridge.status().lan.rejected;
    for (const mode of ['unsigned', 'wrongkey', 'replay', 'stale']) await peer(key, mode);
    await sleep(150);
    // Only the first copy of the replayed one gets in.
    expect(received).toEqual([{ t: 'hello', v: 8, tempo: 124 }]);
    expect(bridge.status().lan.rejected - before).toBe(4);
  });

  it('plain JSON from this computer still works (a local Live beside a LAN one)', async () => {
    received.length = 0;
    const s = dgram.createSocket('udp4');
    await new Promise<void>((r) => s.send(Buffer.from(JSON.stringify({ t: 'hello', v: 8, tempo: 99 })), APP_PORT, '127.0.0.1', () => r()));
    for (let n = 0; n < 50 && !received.length; n++) await sleep(10);
    s.close();
    expect(received).toEqual([{ t: 'hello', v: 8, tempo: 99 }]);
  });

  it('with LAN mode off the listener is on loopback only: the network address does not reach it', async () => {
    bridge.configureLan({ enabled: false, key });
    for (let n = 0; n < 50 && !bridge.status().listening; n++) await sleep(10);
    received.length = 0;
    const s = dgram.createSocket('udp4');
    await new Promise<void>((r) => s.send(Buffer.from(auth.seal(key, { t: 'hello', tempo: 1 })), APP_PORT, lanAddress!, () => r()));
    await sleep(150);
    s.close();
    expect(received).toEqual([]);
    expect(bridge.status().lan.enabled).toBe(false);
  });
});

describe('a busy port', () => {
  it('says so, and the bridge takes the port once it is free', async () => {
    bridge.stop();
    bridge.configureLan({ enabled: false, key: null });
    const squatter = dgram.createSocket('udp4');
    await new Promise<void>((r) => squatter.bind(APP_PORT, '127.0.0.1', () => r()));
    const first = await bridge.start(win);
    expect(first.ok).toBe(false);
    expect(first.error).toMatch(/in use.*Trying again/);
    squatter.close();
    for (let n = 0; n < 60 && !bridge.status().listening; n++) await sleep(100);
    expect(bridge.status().listening).toBe(true);
    bridge.stop();
  }, 15000);
});

describe('Export LAN Remote Script', () => {
  it('writes the script with a config.json the script reads back: this address, the ports and the key', async () => {
    const { mkdtempSync, readFileSync, existsSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const userData = mkdtempSync(join(tmpdir(), 'ga-lan-'));
    const dest = mkdtempSync(join(tmpdir(), 'ga-lan-out-'));
    const app = { getPath: () => userData, isPackaged: false };
    expect(bridge.exportLanScript(app, ROOT, dest, '192.168.1.42').ok).toBe(false); // not turned on yet
    const on = bridge.setLan(app, { enabled: true });
    expect(on.pairingCode).toMatch(/^[A-Z2-9]{6}$/);
    bridge.configureLan({ enabled: false, key: null });
    expect(bridge.exportLanScript(app, ROOT, dest, 'bad host;rm').ok).toBe(false);
    const r = bridge.exportLanScript(app, ROOT, dest, '192.168.1.42');
    expect(r.ok).toBe(true);
    expect(r.pairingCode).toBe(on.pairingCode);
    for (const f of ['__init__.py', 'GhostArcade.py', 'lan.py', 'config.json']) expect(existsSync(join(r.path, f)), f).toBe(true);
    const config = JSON.parse(readFileSync(join(r.path, 'config.json'), 'utf8'));
    expect(config).toMatchObject({ app_host: '192.168.1.42', app_port: APP_PORT, script_port: SCRIPT_PORT, bind_host: '0.0.0.0' });
    expect(auth.validKey(config.key)).toBe(true);
    if (hasPython) {
      const { execFileSync } = await import('node:child_process');
      const read = execFileSync('python3', ['-c', 'import sys, json; sys.path.insert(0, sys.argv[1]); import lan; print(json.dumps(lan.load_config(sys.argv[1])))', r.path]).toString();
      expect(JSON.parse(read)).toMatchObject({ app_host: '192.168.1.42', app_port: APP_PORT, key: config.key, pairing_code: on.pairingCode });
      // A datagram whose time is not a number is dropped, not thrown on; the replay guard stays bounded and O(1).
      const check = execFileSync('python3', ['-c', [
        'import sys, json, time; sys.path.insert(0, sys.argv[1]); import lan',
        'k = "ab" * 32; p = json.loads(lan.seal(k, {"t": "x"})); p["t"] = "soon"',
        'print(lan.open_packet(k, json.dumps(p), lan.ReplayGuard())[1])',
        'g = lan.ReplayGuard(); now = time.time() * 1000',
        'start = time.time()',
        '[g.first("s%d" % i, now, now) for i in range(40000)]',
        'print(len(g._seen), time.time() - start < 2)',
      ].join('\n'), join(ROOT, 'ableton/GhostArcade')]).toString().trim().split('\n');
      expect(check).toEqual(['bad time', '8192 True']);
    }
    // The key file is its owner's only, and says the pairing code the script logs.
    const { statSync } = await import('node:fs');
    if (process.platform !== 'win32') expect(statSync(join(r.path, 'config.json')).mode & 0o777).toBe(0o600);
    expect(config.pairing_code).toBe(on.pairingCode);
    // An IPv6 address is refused (the script's socket is IPv4); the GhostArcade folder itself is not nested into.
    expect(bridge.exportLanScript(app, ROOT, dest, 'fe80::1').ok).toBe(false);
    const again = bridge.exportLanScript(app, ROOT, r.path, '192.168.1.42');
    expect(again.path).toBe(r.path);
    // Turning it on or making a key keeps the addresses Settings lists.
    expect(on.addresses).toEqual(bridge.lanAddresses());
    // A new key: the exported script no longer pairs.
    expect(bridge.setLan(app, { enabled: true, newKey: true }).pairingCode).not.toBe(on.pairingCode);
    bridge.stop();
  });
});

describe('LAN mode after a restart', () => {
  it('reads as saved before the bridge has started', async () => {
    const { mkdtempSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const userData = mkdtempSync(join(tmpdir(), 'ga-lan-restart-'));
    const app = { getPath: () => userData, isPackaged: false };
    // A fresh process: the bridge module as main.js loads it, nothing configured yet.
    const fresh = (() => {
      const id = require.resolve(join(ROOT, 'electron/ableton-bridge.cjs'));
      delete require.cache[id];
      return require(id);
    })();
    writeFileSync(join(userData, 'ableton-bridge.json'), JSON.stringify({ lan: { enabled: true, key: auth.newKey() } }));
    const s = fresh.lanStatus(app);
    expect(s.enabled).toBe(true);
    expect(s.pairingCode).toMatch(/^[A-Z2-9]{6}$/);
    expect(s.addresses).toEqual(fresh.lanAddresses());
    fresh.stop();
  });
});
