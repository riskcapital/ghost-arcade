import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { importPhoneServer, type PhoneServer } from './phoneServerUnderTest';
import { WebSocket } from 'ws';

/**
 * Drives the real remote server (server/ws-server.js) over real sockets, the
 * way a phone or a stranger on the venue Wi-Fi would. The property worth
 * holding onto: nothing reaches the show without the pairing token, and a
 * reset cuts off whoever held the old one, including connections already open.
 */

const TOKEN = 'ABCD0EFGH1JKMN2P';
const HOST = 'host-secret-'.repeat(6);
const NEW_TOKEN = 'QRST3VWXY4Z56789';

let server: PhoneServer;
let wsPort = 0;
let httpPort = 0;
const quiet: Array<{ mockRestore(): void }> = [];

beforeAll(async () => {
  // Ephemeral ports, so this never collides with a running copy of the app.
  vi.stubEnv('GA_REMOTE_BIND_HOST', '127.0.0.1');
  vi.stubEnv('WS_PORT', '0');
  vi.stubEnv('HTTP_PORT', '0');
  vi.stubEnv('GA_PAIRING_TOKEN', '');
  quiet.push(vi.spyOn(console, 'log').mockImplementation(() => {}));
  quiet.push(vi.spyOn(console, 'warn').mockImplementation(() => {}));
  server = await importPhoneServer();
  ({ wsPort, httpPort } = await server.listening);
  await server.setDesktopCredential(HOST);
});

afterAll(() => {
  server?.shutdownServer({ force: true });
  for (const spy of quiet) spy.mockRestore();
  vi.unstubAllEnvs();
});

/** Resolves with the open socket, or the HTTP status the upgrade was refused with. */
function openSocket(query = '', headers: Record<string, string> = {}): Promise<{ ws?: WebSocket; status?: number; received?: any[] }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${wsPort}/${query}`, { headers });
    // The server's greeting can arrive in the same read as the handshake, so
    // start listening before 'open' rather than after.
    const received: any[] = [];
    ws.on('message', (data) => received.push(JSON.parse(data.toString())));
    ws.once('open', () => resolve({ ws, received }));
    ws.once('error', (err) => {
      const status = /Unexpected server response: (\d+)/.exec(err.message)?.[1];
      resolve({ status: status ? Number(status) : -1 });
    });
  });
}

async function waitFor<T>(read: () => T | undefined, ms = 2000): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const value = read();
    if (value !== undefined) return value;
    if (Date.now() > until) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 10));
  }
}

async function openDesktop() {
  const peer = await openSocket(`?pair=${TOKEN}`);
  peer.ws!.send(JSON.stringify({type:'register_desktop', credential:HOST}));
  await waitFor(() => peer.received!.find(m => m.type === 'desktop_registered'));
  return peer;
}

function closed(ws: WebSocket): Promise<number> {
  return new Promise((resolve) => ws.once('close', (code) => resolve(code)));
}

describe('before the desktop hands over a token', () => {
  it('refuses everyone', async () => {
    expect((await openSocket('?pair=')).status).toBe(401);
    const res = await fetch(`http://127.0.0.1:${httpPort}/info`);
    expect(res.status).toBe(401);
  });
});

describe('WebSocket upgrades', () => {
  beforeAll(() => server.setPairingToken(TOKEN));

  it('refuses an upgrade with no token or the wrong one', async () => {
    expect((await openSocket()).status).toBe(401);
    expect((await openSocket(`?pair=${NEW_TOKEN}`)).status).toBe(401);
    expect((await openSocket('', { Authorization: `Bearer ${NEW_TOKEN}` })).status).toBe(401);
  });

  it('never takes the token from a cookie', async () => {
    // Browsers attach cookies to sockets any page opens, so a cookie on this
    // path would let other sites' pages drive the show.
    expect((await openSocket('', { Cookie: `ga_pair_0=${TOKEN}; ga_pair_9002=${TOKEN}` })).status).toBe(401);
  });

  it('lets a paired device in, by query or bearer header, and syncs it', async () => {
    const byQuery = await openSocket(`?pair=${TOKEN.toLowerCase()}`);
    expect(byQuery.ws).toBeDefined();
    const sync = await waitFor(() => byQuery.received!.find((m) => m.type === 'sync'));
    expect(sync.project).toBeDefined();
    byQuery.ws!.close();

    const byHeader = await openSocket('', { Authorization: `Bearer ${TOKEN}` });
    expect(byHeader.ws).toBeDefined();
    byHeader.ws!.close();
  });

  it('stamps each phone on its Interactive scenes and answers only that phone', async () => {
    const desktop = await openDesktop();
    const phoneA = await openSocket(`?pair=${TOKEN}`);
    const phoneB = await openSocket(`?pair=${TOKEN}`);
    // A phone cannot pick its own `from`, least of all another phone's.
    phoneA.ws!.send(JSON.stringify({ type: 'studio_scene', clientId: 'a', from: 'spoofed', active: true }));
    phoneB.ws!.send(JSON.stringify({ type: 'studio_scene', clientId: 'b', active: true }));
    const scenes = await waitFor(() => {
      const seen = desktop.received!.filter((m) => m.type === 'studio_scene');
      return seen.length === 2 ? seen : undefined;
    });
    const [fromA, fromB] = ['a', 'b'].map((id) => scenes.find((m) => m.clientId === id).from as string);
    expect(fromA).toMatch(/^[\w.:-]{1,80}$/);
    expect(fromA.endsWith(':a')).toBe(true);
    expect(fromB.endsWith(':b')).toBe(true);
    expect(fromA).not.toBe(fromB);
    // Without an id of its own a phone is still told apart by its address.
    phoneA.ws!.send(JSON.stringify({ type: 'studio_scene', active: false }));
    const bare = await waitFor(() => desktop.received!.find((m) => m.type === 'studio_scene' && !m.clientId));
    expect(bare.from).toMatch(/^[\w.:-]{1,80}$/);

    desktop.ws!.send(JSON.stringify({ type: 'studio_scene_status', to: fromB, accepted: false, error: 'too large' }));
    const status = await waitFor(() => phoneB.received!.find((m) => m.type === 'studio_scene_status'));
    expect(status).toMatchObject({ accepted: false, error: 'too large' });
    await new Promise((r) => setTimeout(r, 60));
    expect(phoneA.received!.some((m) => m.type === 'studio_scene_status')).toBe(false);
    for (const peer of [desktop, phoneA, phoneB]) peer.ws!.close();
  });

  it('relays control messages between paired devices', async () => {
    const desktop = await openDesktop();
    const phone = (await openSocket(`?pair=${TOKEN}`)).ws!;
    phone.send(JSON.stringify({ type: 'set_vj_layer_opacity', layerIndex: 0, opacity: 0.25 }));
    const relayed = await waitFor(() => desktop.received!.find((m) => m.type === 'set_vj_layer_opacity'));
    expect(relayed).toMatchObject({ layerIndex: 0, opacity: 0.25 });
    desktop.ws!.close();
    phone.close();
  });

  it('relays a phone\'s light painting undo and clear to the desktop', async () => {
    const desktop = await openDesktop();
    const phone = (await openSocket(`?pair=${TOKEN}`)).ws!;
    phone.send(JSON.stringify({ type: 'lightpainting_undo', layerId: 'lp-1' }));
    phone.send(JSON.stringify({ type: 'lightpainting_clear', layerId: 'lp-1' }));
    expect(await waitFor(() => desktop.received!.find((m) => m.type === 'lightpainting_undo'))).toMatchObject({ layerId: 'lp-1' });
    expect(await waitFor(() => desktop.received!.find((m) => m.type === 'lightpainting_clear'))).toMatchObject({ layerId: 'lp-1' });
    desktop.ws!.close();
    phone.close();
  });

  it('still closes a connection that sends more than 10 MB at once', async () => {
    const { ws } = await openSocket(`?pair=${TOKEN}`);
    const code = closed(ws!);
    ws!.send('x'.repeat(10 * 1024 * 1024 + 1));
    expect(await code).toBe(1009); // Message Too Big
  });
});

describe('/pair/check on the WebSocket port', () => {
  beforeAll(() => server.setPairingToken(TOKEN));

  it('tells a browser whether its token is the problem', async () => {
    const refused = await fetch(`http://127.0.0.1:${wsPort}/pair/check?pair=${NEW_TOKEN}`);
    expect(refused.status).toBe(401);
    // Any page has to be able to read it: the phone's page is on another port.
    expect(refused.headers.get('access-control-allow-origin')).toBe('*');
    expect((await fetch(`http://127.0.0.1:${wsPort}/pair/check`)).status).toBe(401);
    expect((await fetch(`http://127.0.0.1:${wsPort}/pair/check?pair=${TOKEN}`)).status).toBe(204);
  });

  it('answers nothing else without a token', async () => {
    expect((await fetch(`http://127.0.0.1:${wsPort}/`)).status).toBe(401);
    expect((await fetch(`http://127.0.0.1:${wsPort}/?pair=${TOKEN}`)).status).toBe(426);
  });
});

describe('HTTP requests', () => {
  beforeAll(() => server.setPairingToken(TOKEN));

  it('refuses the API without a token', async () => {
    const res = await fetch(`http://127.0.0.1:${httpPort}/info`);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'unpaired' });
    expect((await fetch(`http://127.0.0.1:${httpPort}/api/shaders`)).status).toBe(401);
  });

  it('shows a browser a page that says what to do', async () => {
    const res = await fetch(`http://127.0.0.1:${httpPort}/`, { headers: { Accept: 'text/html' } });
    expect(res.status).toBe(401);
    const page = await res.text();
    expect(page).toContain("This device isn't paired. Scan the QR code in Ghost Arcade to pair it again.");
    expect(page).toContain('name="pair"');
    expect(page).not.toContain(TOKEN);
  });

  it('accepts the desktop bearer header', async () => {
    const res = await fetch(`http://127.0.0.1:${httpPort}/info`, { headers: { Authorization: `Bearer ${TOKEN}` } });
    expect(res.status).toBe(200);
    expect(await res.json()).toHaveProperty('ips');
  });

  it('turns a QR link into a cookie so the rest of the page loads', async () => {
    const first = await fetch(`http://127.0.0.1:${httpPort}/?pair=${TOKEN}`, { headers: { Accept: 'text/html' } });
    expect(first.status).toBe(200);
    const cookie = first.headers.get('set-cookie') ?? '';
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    const pair = cookie.split(';')[0];
    expect(pair.endsWith(`=${TOKEN}`)).toBe(true);

    const asset = await fetch(`http://127.0.0.1:${httpPort}/info`, { headers: { Cookie: pair } });
    expect(asset.status).toBe(200);
  });

  it('refuses mutation requests with only a browser cookie', async () => {
    const res = await fetch(`http://127.0.0.1:${httpPort}/api/shaders`, {
      method: 'POST', headers: { Cookie: `ga_pair_0=${TOKEN}`, 'Content-Type': 'text/plain' }, body: '{}',
    });
    expect(res.status).toBe(401);
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('rejects malformed and escaping asset paths without crashing', async () => {
    for (const [path, status] of [['/%ZZ', 400], ['/%2e%2e%2fdist-other%2fsecret', 403]] as const) {
      const res = await fetch(`http://127.0.0.1:${httpPort}${path}`, { headers: { Authorization: `Bearer ${TOKEN}` } });
      expect(res.status).toBe(status);
    }
    expect((await fetch(`http://127.0.0.1:${httpPort}/info?pair=${TOKEN}`)).status).toBe(200);
  });

  it('answers a CORS preflight without a token and allows the Authorization header', async () => {
    const res = await fetch(`http://127.0.0.1:${httpPort}/api/shaders`, {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:1420', 'Access-Control-Request-Headers': 'authorization' },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-headers')).toMatch(/Authorization/);
  });
});

describe('paired devices cannot become the host or access other phones', () => {
  beforeAll(() => server.setPairingToken(TOKEN));
  it('rejects host registration and authoritative state writes from a paired phone', async () => {
    const host = await openDesktop();
    const phone = await openSocket(`?pair=${TOKEN}`);
    try {
      phone.ws!.send(JSON.stringify({type:'register_desktop', credential:TOKEN}));
      await waitFor(() => phone.received!.find(m => m.code === 'host_authorization_required'));
      for (const type of ['sync','library_sync','vj_clips_sync','shader_library_sync','output_freeze_state']) {
        phone.ws!.send(JSON.stringify({type, marker:'untrusted',project:{layers:[]},library:[],shaders:[]}));
      }
      // A later benign control is a barrier: WebSocket messages are ordered.
      phone.ws!.send(JSON.stringify({type:'set_vj_master_opacity',opacity:0.5}));
      await waitFor(() => host.received!.find(m => m.type === 'set_vj_master_opacity'));
      expect(host.received!.some(m => m.marker === 'untrusted')).toBe(false);
      const observer = await openSocket(`?pair=${TOKEN}`);
      expect(observer.received!.find(m => m.type === 'sync')?.project).not.toEqual({layers:[]});
      observer.ws!.close();
    } finally { host.ws!.close(); phone.ws!.close(); }
  });

  it('passes the desktop\'s show state to phones (and to one that connects later); a phone cannot send it', async () => {
    const host = await openDesktop();
    const phone = await openSocket(`?pair=${TOKEN}`);
    try {
      host.ws!.send(JSON.stringify({ type: 'show_state', state: { at: 1, doc: 'timeline', playing: true, time: 12.5, section: { name: 'Drop' } } }));
      const got = await waitFor(() => phone.received!.find((m) => m.type === 'show_state'));
      expect(got.state).toMatchObject({ playing: true, time: 12.5, section: { name: 'Drop' } });
      const late = await openSocket(`?pair=${TOKEN}`);
      await waitFor(() => late.received!.find((m) => m.type === 'show_state' && m.state.time === 12.5));
      // From a phone it goes nowhere.
      phone.ws!.send(JSON.stringify({ type: 'show_state', state: { marker: 'untrusted' } }));
      phone.ws!.send(JSON.stringify({ type: 'set_vj_master_opacity', opacity: 0.4 }));
      await waitFor(() => late.received!.find((m) => m.type === 'set_vj_master_opacity'));
      expect(late.received!.some((m) => m.state?.marker === 'untrusted')).toBe(false);
      expect(host.received!.some((m) => m.state?.marker === 'untrusted')).toBe(false);
      late.ws!.close();
    } finally { host.ws!.close(); phone.ws!.close(); }
  });

  it('lets a phone run a presentation: where the talk is out, next and back in', async () => {
    const host = await openDesktop();
    const phone = await openSocket(`?pair=${TOKEN}`);
    try {
      host.ws!.send(JSON.stringify({ type: 'deck_state', state: { active: true, slide: 3, slides: 12, notes: 'Pause here.' } }));
      const got = await waitFor(() => phone.received!.find((m) => m.type === 'deck_state'));
      expect(got.state).toMatchObject({ slide: 3, notes: 'Pause here.' });
      // A phone that joins mid-talk is told at once.
      const late = await openSocket(`?pair=${TOKEN}`);
      await waitFor(() => late.received!.find((m) => m.type === 'deck_state' && m.state.slide === 3));
      late.ws!.close();
      // Only known commands reach the desktop, and nothing else rides along.
      phone.ws!.send(JSON.stringify({ type: 'deck_command', command: 'delete_everything' }));
      phone.ws!.send(JSON.stringify({ type: 'deck_command', command: 'next', extra: 'x' }));
      const cmd = await waitFor(() => host.received!.find((m) => m.type === 'deck_command'));
      expect(cmd).toEqual({ type: 'deck_command', command: 'next' });
      // A phone cannot pretend to be the talk.
      phone.ws!.send(JSON.stringify({ type: 'deck_state', state: { marker: 'untrusted' } }));
      phone.ws!.send(JSON.stringify({ type: 'deck_command', command: 'back' }));
      await waitFor(() => host.received!.find((m) => m.type === 'deck_command' && m.command === 'back'));
      expect(host.received!.filter((m) => m.type === 'deck_command').map((m) => m.command)).toEqual(['next', 'back']);
      expect(host.received!.some((m) => m.state?.marker === 'untrusted')).toBe(false);
    } finally { host.ws!.close(); phone.ws!.close(); }
  });

  it('passes a phone’s pointer and pen to the desktop, and nothing else with them', async () => {
    const host = await openDesktop();
    const phone = await openSocket(`?pair=${TOKEN}`);
    try {
      phone.ws!.send(JSON.stringify({ type: 'deck_ink', op: 'point', x: 0.5, y: 0.25, extra: 'x' }));
      phone.ws!.send(JSON.stringify({ type: 'deck_ink', op: 'point', x: 'nope', y: 0.2 }));
      phone.ws!.send(JSON.stringify({ type: 'deck_ink', op: 'point', x: 9, y: 0.2 }));
      phone.ws!.send(JSON.stringify({ type: 'deck_ink', op: 'erase_disk' }));
      phone.ws!.send(JSON.stringify({ type: 'deck_ink', op: 'clear', x: 0.1 }));
      await waitFor(() => host.received!.find((m) => m.type === 'deck_ink' && m.op === 'clear'));
      expect(host.received!.filter((m) => m.type === 'deck_ink')).toEqual([
        { type: 'deck_ink', op: 'point', x: 0.5, y: 0.25 },
        { type: 'deck_ink', op: 'clear' },
      ]);
    } finally { host.ws!.close(); phone.ws!.close(); }
  });

  it('only lets phones select sources already advertised by the desktop', async () => {
    const host = await openDesktop(); const phone = await openSocket(`?pair=${TOKEN}`);
    try {
      host.ws!.send(JSON.stringify({type:'shader_library_sync',shaders:[{id:'safe',src:'/ISF/Safe.fs'}]}));
      await waitFor(() => phone.received!.find(m => m.type === 'shader_library_sync' && m.shaders?.[0]?.id === 'safe'));
      phone.ws!.send(JSON.stringify({type:'set_layer_source',layerId:'L1',sourceType:'shader',sourceSrc:'http://169.254.169.254/latest/meta-data/'}));
      phone.ws!.send(JSON.stringify({type:'set_layer_source',layerId:'L1',sourceType:'shader',sourceSrc:'/ISF/Safe.fs'}));
      await waitFor(() => host.received!.find(m => m.type === 'set_layer_source'));
      expect(host.received!.filter(m => m.type === 'set_layer_source').map(m=>m.sourceSrc)).toEqual(['/ISF/Safe.fs']);
    } finally { host.ws!.close(); phone.ws!.close(); }
  });

  it('targets camera SDP, ICE and calibration to their owning phone', async () => {
    const host = await openDesktop(); const a = await openSocket(`?pair=${TOKEN}`); const b = await openSocket(`?pair=${TOKEN}`);
    try {
      a.ws!.send(JSON.stringify({type:'phone_camera_offer',sessionId:'camera-a',sdp:'private-offer'}));
      await waitFor(() => host.received!.find(m => m.type === 'phone_camera_offer'));
      b.ws!.send(JSON.stringify({type:'phone_camera_ice',sessionId:'camera-a',candidate:'spoofed'}));
      b.ws!.send(JSON.stringify({type:'set_vj_master_opacity',opacity:0.4}));
      await waitFor(() => host.received!.find(m => m.type === 'set_vj_master_opacity'));
      expect(host.received!.some(m => m.candidate === 'spoofed')).toBe(false);
      host.ws!.send(JSON.stringify({type:'phone_camera_answer',sessionId:'camera-a',sdp:'private-answer'}));
      await waitFor(() => a.received!.find(m => m.type === 'phone_camera_answer'));
      expect(b.received!.some(m => m.type.startsWith('phone_camera_'))).toBe(false);
      a.ws!.send(JSON.stringify({type:'studio_calibration_offer',requestId:'cal-a',json:'private-depth'}));
      await waitFor(() => host.received!.find(m => m.type === 'studio_calibration_offer'));
      host.ws!.send(JSON.stringify({type:'studio_calibration_status',requestId:'cal-a',accepted:true}));
      await waitFor(() => a.received!.find(m => m.type === 'studio_calibration_status'));
      expect(b.received!.some(m => m.type.startsWith('studio_calibration_'))).toBe(false);
    } finally {
      // Gone before the next test: a phone that leaves later tells that test's desktop.
      const gone = [a,b,host].map(peer => closed(peer.ws!)); for (const peer of [a,b,host]) peer.ws!.close(); await Promise.all(gone);
    }
  });

  it('tells the desktop when a phone goes away in the middle of a camera feed', async () => {
    const host = await openDesktop(); const phone = await openSocket(`?pair=${TOKEN}`); const other = await openSocket(`?pair=${TOKEN}`);
    try {
      phone.ws!.send(JSON.stringify({type:'phone_camera_offer',sessionId:'feed-1',sdp:'offer'}));
      other.ws!.send(JSON.stringify({type:'phone_camera_offer',sessionId:'feed-2',sdp:'offer'}));
      await waitFor(() => host.received!.filter(m => m.type === 'phone_camera_offer').length === 2 || undefined);
      const gone = closed(phone.ws!); phone.ws!.close(); await gone;
      const stop = await waitFor(() => host.received!.find(m => m.type === 'phone_camera_stop'));
      expect(stop).toEqual({type:'phone_camera_stop',sessionId:'feed-1',reason:'phone-disconnected'});
      // Only that phone's session.
      expect(host.received!.filter(m => m.type === 'phone_camera_stop')).toHaveLength(1);
    } finally { host.ws!.close(); other.ws!.close(); }
  });

  it('keeps an app 1.0 phone working: query-string token, bundled shader path, camera after a reconnect', async () => {
    const host = await openDesktop(); let phone = await openSocket(`?pair=${TOKEN}`);
    try {
      phone.ws!.send(JSON.stringify({type:'set_layer_source',layerId:'L1',sourceType:'shader',sourceSrc:'./ISF/DM-Plasma%20Wave.fs',sourceName:'Plasma Wave'}));
      await waitFor(() => host.received!.find(m => m.type === 'set_layer_source' && m.sourceSrc === './ISF/DM-Plasma%20Wave.fs'));
      phone.ws!.send(JSON.stringify({type:'phone_vision_native_start',sessionId:'vision-1'}));
      await waitFor(() => host.received!.find(m => m.type === 'phone_vision_native_start'));
      const gone = closed(phone.ws!); phone.ws!.close(); await gone;
      phone = await openSocket(`?pair=${TOKEN}`);
      phone.ws!.send(JSON.stringify({type:'phone_vision_native_frame',sessionId:'vision-1',width:4,height:4}));
      await waitFor(() => host.received!.find(m => m.type === 'phone_vision_native_frame'));
      host.ws!.send(JSON.stringify({type:'phone_vision_status',sessionId:'vision-1',status:'live'}));
      await waitFor(() => phone.received!.find(m => m.type === 'phone_vision_status'));
    } finally { host.ws!.close(); phone.ws!.close(); }
  });

  it('refuses shader writes even with the phone pairing token', async () => {
    const res = await fetch(`http://127.0.0.1:${httpPort}/api/shaders`, {
      method:'POST',headers:{Authorization:`Bearer ${TOKEN}`,'Content-Type':'application/json'},body:'{}',
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({error:'desktop_authorization_required'});
  });
});

describe('resetting the token', () => {
  beforeAll(() => server.setPairingToken(TOKEN));

  it('disconnects devices paired with the old token, then refuses it', async () => {
    // Named after the configured port, which is '0' here.
    const cookie = `ga_pair_${process.env.HTTP_PORT}=${TOKEN}`;
    expect((await fetch(`http://127.0.0.1:${httpPort}/info`, { headers: { Cookie: cookie } })).status).toBe(200);
    const phone = (await openSocket(`?pair=${TOKEN}`)).ws!;
    const code = closed(phone);
    server.setPairingToken(NEW_TOKEN);
    expect(await code).toBe(4401);

    expect((await openSocket(`?pair=${TOKEN}`)).status).toBe(401);
    expect((await fetch(`http://127.0.0.1:${httpPort}/info`, { headers: { Authorization: `Bearer ${TOKEN}` } })).status).toBe(401);
    expect((await fetch(`http://127.0.0.1:${httpPort}/info`, { headers: { Cookie: cookie } })).status).toBe(401);

    const fresh = await openSocket(`?pair=${NEW_TOKEN}`);
    expect(fresh.ws).toBeDefined();
    fresh.ws!.close();
  });

  it('leaves connections alone when the token has not changed', async () => {
    const phone = (await openSocket(`?pair=${NEW_TOKEN}`)).ws!;
    server.setPairingToken(NEW_TOKEN.toLowerCase());
    await new Promise((r) => setTimeout(r, 50));
    expect(phone.readyState).toBe(WebSocket.OPEN);
    phone.close();
  });
});
