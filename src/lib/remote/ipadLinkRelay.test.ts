import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { importPhoneServer, type PhoneServer } from './phoneServerUnderTest';
import { WebSocket } from 'ws';

/**
 * Ghost Arcade Pro's Desktop Link (iPad) through the remote server, for both
 * servers (GA_TEST_PHONE_SERVER=rust runs them on the Rust one): every message
 * the iPad sends reaches the desktop, the desktop's answers reach the iPad and
 * only the desktop may send them, mapping edits are checked and kept for later
 * phones, and every sync carries what the desktop said it understands.
 */

const TOKEN = 'ABCD0EFGH1JKMN2P';
const HOST = 'host-secret-'.repeat(6);

let server: PhoneServer;
let wsPort = 0;
const quiet: Array<{ mockRestore(): void }> = [];
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  vi.stubEnv('GA_REMOTE_BIND_HOST', '127.0.0.1');
  vi.stubEnv('WS_PORT', '0');
  vi.stubEnv('HTTP_PORT', '0');
  vi.stubEnv('GA_PAIRING_TOKEN', '');
  quiet.push(vi.spyOn(console, 'log').mockImplementation(() => {}));
  quiet.push(vi.spyOn(console, 'warn').mockImplementation(() => {}));
  server = await importPhoneServer();
  ({ wsPort } = await server.listening);
  await server.setDesktopCredential(HOST);
  await server.setPairingToken(TOKEN);
});

afterAll(() => {
  server?.shutdownServer({ force: true });
  for (const spy of quiet) spy.mockRestore();
  vi.unstubAllEnvs();
});

async function until<T>(find: () => T | undefined, ms = 2000): Promise<T> {
  for (let t = 0; t < ms; t += 10) {
    const hit = find();
    if (hit !== undefined) return hit;
    await pause(10);
  }
  throw new Error('timed out');
}

function open(): Promise<{ ws: WebSocket; got: any[] }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${wsPort}/?pair=${TOKEN}`);
    const got: any[] = [];
    ws.on('message', (d) => got.push(JSON.parse(d.toString())));
    ws.once('open', () => resolve({ ws, got }));
    ws.once('error', reject);
  });
}

const PROJECT = { layers: [{ id: 'L', meshGrid: { rows: 2, cols: 2, points: [[{ x: 0, y: 0 }, { x: 1, y: 0 }], [{ x: 0, y: 1 }, { x: 1, y: 1 }]] } }, { id: 'P' }] };

async function linked() {
  const host = await open();
  host.ws.send(JSON.stringify({ type: 'register_desktop', credential: HOST }));
  await until(() => host.got.find((m) => m.type === 'desktop_registered'));
  host.ws.send(JSON.stringify({ type: 'sync', project: PROJECT, capabilities: ['lightpainting-bulk', 'ipad-link', 'Not A Name'] }));
  const ipad = await open();
  await until(() => ipad.got.find((m) => m.type === 'sync' && m.capabilities));
  return { host, ipad, close: () => { host.ws.close(); ipad.ws.close(); } };
}

describe('before the desktop has sent its project', () => {
  // Runs first: no desktop has synced on this server yet.
  it('a linked iPad is not handed the empty stand-in as if it were the desktop', async () => {
    const ipad = await open();
    try {
      ipad.ws.send(JSON.stringify({ type: 'sync_request' }));
      const sync = await until(() => ipad.got.find((m) => m.type === 'sync'));
      // The JS server marks it pending; the Rust server sends no project at all.
      expect(sync.pending === true || !('project' in sync)).toBe(true);
    } finally { ipad.ws.close(); }
  });

  it('a desktop that comes back is pending again until it sends its project', async () => {
    const { host, ipad, close } = await linked();
    try {
      host.ws.close();
      const again = await open();
      again.ws.send(JSON.stringify({ type: 'register_desktop', credential: HOST }));
      await until(() => again.got.find((m) => m.type === 'desktop_registered'));
      const n = ipad.got.length;
      ipad.ws.send(JSON.stringify({ type: 'sync_request' }));
      expect((await until(() => ipad.got.slice(n).find((m) => m.type === 'sync'))).pending).toBe(true);
      const m = ipad.got.length;
      again.ws.send(JSON.stringify({ type: 'sync', project: PROJECT }));
      expect((await until(() => ipad.got.slice(m).find((x) => x.type === 'sync'))).pending).toBeUndefined();
      again.ws.close();
    } finally { close(); }
  });
});

describe('Desktop Link through the remote server', () => {
  it('passes every message the iPad sends on to the desktop', async () => {
    const { host, ipad, close } = await linked();
    try {
      const sent = [
        { type: 'lightpainting_stroke_start', layerId: 'P', strokeId: 's1', brush: { size: 3 } },
        { type: 'lightpainting_stroke_point', x: 0.1, y: 0.2, pressure: 0.5, timestamp: 4 },
        { type: 'lightpainting_stroke_end', layerId: 'P' },
        { type: 'lightpainting_stroke_add', layerId: 'P', strokeId: 's1', brush: {}, points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] },
        { type: 'lightpainting_stroke_remove', layerId: 'P', strokeIds: ['s1'] },
        { type: 'lightpainting_hover', x: 0.5, y: 0.5 },
        { type: 'lightpainting_strokes_add', layerId: 'new', requestId: 'r1', strokes: [{ strokeId: 'a', brush: {}, points: [{ x: 0, y: 0, pressure: 1, timestamp: 0 }, { x: 1, y: 1, pressure: 1, timestamp: 9 }], duration: 9 }], playback: { sequenceMode: 'random', staggerStrokes: true, staggerDelay: 80, loopMode: 'once' } },
        { type: 'mesh_bezier', layerId: 'L', bezier: true },
        { type: 'mesh_tangents', layerId: 'L', row: 0, col: 1, tangents: { right: { x: 0.1, y: 0 } } },
        { type: 'layer_mask', layerId: 'L', mask: null },
        { type: 'select_layer', layerId: 'L' },
        { type: 'warp_mode', layerId: 'L', mode: 'mesh' },
        { type: 'mesh_resize', layerId: 'L', rows: 3, cols: 3 },
        { type: 'parameter', layerId: 'L', param: 'opacity', value: 0.4 },
        { type: 'instrument_param', layerId: 'L', key: 'speed', value: 0.5 },
        { type: 'paint_mask_stroke', layerId: 'L', gestureId: 'g1', stroke: { id: 's1', mode: 'erase', rx: 0.05, ry: 0.05, softness: 0.5, opacity: 1, points: 'AAAAAA==' } },
        { type: 'paint_mask_stroke_remove', layerId: 'L', strokeId: 's1' },
        { type: 'paint_mask_set', layerId: 'L', op: 'invert' },
        { type: 'desktop_history', op: 'undo' },
        { type: 'ink_begin', streamId: 'k1', layerId: 'P', strokeId: 's9', brush: {} },
        { type: 'ink_samples', streamId: 'k1', from: 0, points: [{ x: 0.1, y: 0.1 }] },
        { type: 'ink_end', streamId: 'k1' },
        { type: 'ink_layer_new', requestId: 'r', kind: 'lightpainting' },
        { type: 'link_ping', id: 1 },
        { type: 'desktop_save', requestId: 's' },
        { type: 'layer_content_set', requestId: 'c', layerId: 'L', content: { kind: 'map-blocks', look: 'hex-iris' } },
        { type: 'lines_add', requestId: 'l', layerId: 'new', points: [{ x: 0.1, y: 0.1 }, { x: 0.2, y: 0.2 }] },
        { type: 'lines_trace', requestId: 't', overLayerId: 'L', mode: 'outline' },
        { type: 'control_point', layerId: 'L', corner: 'topLeft', position: { x: 0.1, y: 0.1 } },
        { type: 'mesh_point', layerId: 'L', row: 0, col: 0, position: { x: 0.1, y: 0.1 } },
        { type: 'output_preview_request', on: true, width: 480 },
      ];
      for (const m of sent) ipad.ws.send(JSON.stringify(m));
      for (const m of sent) await until(() => host.got.find((g) => g.type === m.type));
      const bulk = host.got.find((m) => m.type === 'lightpainting_strokes_add');
      expect(bulk.strokes[0].points).toHaveLength(2);
      expect(bulk.playback).toEqual({ sequenceMode: 'random', staggerStrokes: true, staggerDelay: 80, loopMode: 'once' });
      expect(host.got.find((m) => m.type === 'output_preview_request')).toEqual({ type: 'output_preview_request', on: true, width: 480 });
      // Strokes are not echoed back to the iPad that drew them.
      expect(ipad.got.some((m) => String(m.type).startsWith('lightpainting_'))).toBe(false);
    } finally { close(); }
  });

  it("passes the desktop's answers to the iPad, and takes them only from the desktop", async () => {
    const { host, ipad, close } = await linked();
    try {
      ipad.ws.send(JSON.stringify({ type: 'lightpainting_strokes_added', layerId: 'fake' }));
      ipad.ws.send(JSON.stringify({ type: 'output_preview_frame', jpeg: 'AA' }));
      await pause(150);
      expect(host.got.some((m) => m.type === 'lightpainting_strokes_added' || m.type === 'output_preview_frame')).toBe(false);
      host.ws.send(JSON.stringify({ type: 'lightpainting_strokes_added', requestId: 'r1', layerId: 'N', created: true, count: 1 }));
      host.ws.send(JSON.stringify({ type: 'output_preview_frame', jpeg: 'AA', width: 2, height: 1 }));
      expect((await until(() => ipad.got.find((m) => m.type === 'lightpainting_strokes_added'))).layerId).toBe('N');
      await until(() => ipad.got.find((m) => m.type === 'output_preview_frame'));
    } finally { close(); }
  });

  it('checks curves and masks, and keeps them for a phone that connects later', async () => {
    const { host, ipad, close } = await linked();
    try {
      ipad.ws.send(JSON.stringify({ type: 'mesh_tangents', layerId: 'L', row: 99, col: 0, tangents: null }));
      ipad.ws.send(JSON.stringify({ type: 'mesh_tangents', layerId: 'L', row: 1, col: 1, tangents: { right: { x: 5, y: 0.5 } } }));
      ipad.ws.send(JSON.stringify({ type: 'layer_mask', layerId: 'L', mask: { shapes: 'no' } }));
      ipad.ws.send(JSON.stringify({ type: 'layer_mask', layerId: 'L', mask: { shapes: [{ points: [{ x: 0.5, y: 0.5, cpIn: { x: 'a', y: 0 } }] }], feather: 3 } }));
      const t = await until(() => host.got.find((m) => m.type === 'mesh_tangents'));
      expect(t.row).toBe(1);
      expect(t.tangents).toEqual({ right: { x: 2, y: 0.5 } });
      const mask = await until(() => host.got.find((m) => m.type === 'layer_mask'));
      expect(mask.mask).toEqual({ enabled: true, inverted: false, feather: 1, shapes: [{ points: [{ x: 0.5, y: 0.5 }], closed: true }] });
      await pause(100);
      expect(host.got.filter((m) => m.type === 'mesh_tangents' || m.type === 'layer_mask')).toHaveLength(2);
      const later = await open();
      const sync = await until(() => later.got.find((m) => m.type === 'sync'));
      expect(sync.project.layers[0].mask).toEqual(mask.mask);
      expect(sync.project.layers[0].meshGrid.tangents[1][1]).toEqual({ right: { x: 2, y: 0.5 } });
      later.ws.close();
    } finally { close(); }
  });

  it("carries the desktop's capabilities in every sync, and none from a desktop that sends none", async () => {
    const { host, ipad, close } = await linked();
    try {
      const first = ipad.got.find((m) => m.type === 'sync' && m.capabilities);
      expect(first.capabilities).toEqual(['lightpainting-bulk', 'ipad-link']);
      ipad.ws.send(JSON.stringify({ type: 'sync_request' }));
      await until(() => ipad.got.filter((m) => m.type === 'sync').length >= 2 ? true : undefined);
      expect(ipad.got.filter((m) => m.type === 'sync').at(-1).capabilities).toEqual(['lightpainting-bulk', 'ipad-link']);
      const n = ipad.got.length;
      host.ws.send(JSON.stringify({ type: 'sync', project: PROJECT }));
      const plain = await until(() => ipad.got.slice(n).find((m) => m.type === 'sync'));
      expect('capabilities' in plain).toBe(false);
    } finally { close(); }
  });
});

describe('Desktop Link session truth through the remote server (sidecar M0)', () => {
  const LINK = { desktopId: 'desk-1', name: 'Studio Mac', projectId: 'proj-9', revision: 4, outputs: [{ id: 'screen-1', name: 'Projector', width: 1920, height: 1080 }, { id: 'bad', width: -1, height: 2 }], permissions: { geometry: true, performance: true, patterns: false, extra: 1 }, history: { canUndo: true, canRedo: 'yes' } };

  it('passes on who the desktop is, its project, outputs and permissions, and whether it is still there', async () => {
    const { host, ipad, close } = await linked();
    try {
      const n = ipad.got.length;
      host.ws.send(JSON.stringify({ type: 'sync', project: PROJECT, capabilities: ['ipad-link'], link: LINK }));
      const sync = await until(() => ipad.got.slice(n).find((m) => m.type === 'sync' && m.link));
      expect(sync.link).toEqual({ version: 1, desktopId: 'desk-1', name: 'Studio Mac', projectId: 'proj-9', revision: 4, outputs: [{ id: 'screen-1', name: 'Projector', width: 1920, height: 1080 }], permissions: { geometry: true, performance: true, patterns: false }, history: { canUndo: true, canRedo: false }, project: { name: '', dirty: false, saved: false }, app: { version: '', protocol: 0 } });
      expect(sync.desktopOnline).toBe(true);
      const m = ipad.got.length;
      host.ws.close();
      const gone = await until(() => ipad.got.slice(m).find((x) => x.type === 'sync'));
      expect(gone.desktopOnline).toBe(false);
      expect(gone.link.projectId).toBe('proj-9');
    } finally { close(); }
  });

  it('drops a malformed identity and sends none for an older desktop', async () => {
    const { host, ipad, close } = await linked();
    try {
      const n = ipad.got.length;
      host.ws.send(JSON.stringify({ type: 'sync', project: PROJECT, link: { desktopId: '', projectId: 'x'.repeat(500) } }));
      const sync = await until(() => ipad.got.slice(n).find((m) => m.type === 'sync'));
      expect('link' in sync).toBe(false);
      expect('desktopOnline' in sync).toBe(false);
    } finally { close(); }
  });

  it('passes mapping gestures to the desktop and its answers back, taking answers only from the desktop', async () => {
    const { host, ipad, close } = await linked();
    try {
      ipad.ws.send(JSON.stringify({ type: 'mapping_edit_begin', gestureId: 'g1', layerId: 'L', base: 'abc' }));
      ipad.ws.send(JSON.stringify({ type: 'mapping_edit_commit', gestureId: 'g1', layerId: 'L' }));
      ipad.ws.send(JSON.stringify({ type: 'mapping_edit_ack', gestureId: 'g1', layerId: 'L' }));
      await until(() => host.got.find((m) => m.type === 'mapping_edit_commit'));
      expect(host.got.find((m) => m.type === 'mapping_edit_begin')).toMatchObject({ gestureId: 'g1', base: 'abc' });
      await pause(100);
      expect(host.got.some((m) => m.type === 'mapping_edit_ack')).toBe(false);
      host.ws.send(JSON.stringify({ type: 'mapping_edit_ack', gestureId: 'g1', layerId: 'L', base: 'def' }));
      expect((await until(() => ipad.got.find((m) => m.type === 'mapping_edit_ack'))).base).toBe('def');
    } finally { close(); }
  });
});

describe('gesture-tagged edits (M0: a refused edit never gets through)', () => {
  it('keep their gesture id, go to the desktop only, and stay out of the cache a late joiner gets', async () => {
    const { host, ipad, close } = await linked();
    try {
      const edits = [
        { type: 'control_point', layerId: 'P', corner: 'topLeft', position: { x: 0.21, y: 0.3 }, gestureId: 'g1' },
        { type: 'mesh_point', layerId: 'L', row: 0, col: 0, position: { x: 0.21, y: 0.3 }, gestureId: 'g1' },
        { type: 'mesh_bezier', layerId: 'L', bezier: true, gestureId: 'g1' },
        { type: 'mesh_tangents', layerId: 'L', row: 0, col: 0, tangents: { right: { x: 0.1, y: 0 } }, gestureId: 'g1' },
        { type: 'layer_mask', layerId: 'L', mask: null, gestureId: 'g1' },
        { type: 'warp_mode', layerId: 'P', mode: 'mesh', gestureId: 'g1' },
        { type: 'mesh_resize', layerId: 'L', rows: 3, cols: 3, gestureId: 'g1' },
      ];
      const n = ipad.got.length;
      for (const m of edits) ipad.ws.send(JSON.stringify(m));
      for (const m of edits) {
        const seen = await until(() => host.got.find((g) => g.type === m.type && g.gestureId));
        expect(seen.gestureId).toBe('g1');
      }
      await pause(50);
      expect(ipad.got.slice(n).some((m) => edits.some((e) => e.type === m.type))).toBe(false);
      const late = await open();
      try {
        const sync = await until(() => late.got.find((m) => m.type === 'sync'));
        expect(sync.project.layers[0].meshGrid).toEqual(PROJECT.layers[0].meshGrid);
        expect(sync.project.layers[1].warpMode).toBeUndefined();
      } finally { late.ws.close(); }
    } finally { close(); }
  });
});
