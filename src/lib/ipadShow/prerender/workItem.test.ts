import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: Array<{ subject: unknown; opts: Record<string, unknown> }> = [];
vi.mock('./prerender', () => ({
  prerenderLayer: vi.fn(async (subject: unknown, opts: Record<string, unknown>) => {
    calls.push({ subject, opts });
    return { tempName: 'prerender-0123456789abcdef.mp4', bytes: 1, durationSec: 19, renderedSec: 20, start: 0, width: 1000, height: 562, fps: 30, loop: null };
  }),
  prerenderMediaItem: (r: { tempName: string }, item: { path: string; name?: string; need?: { width: number; height: number }; target?: unknown }) => ({
    path: item.path, name: item.name, source: { temp: r.tempName }, job: { kind: 'video', need: { longEdge: Math.max(item.need!.width, item.need!.height) }, target: item.target },
  }),
}));

vi.mock('../../stores/layers', async () => {
  const { writable } = await import('svelte/store');
  return { project: writable({ layers: [], vjMode: { compositions: [] } }) };
});

const { prerenderWorkItem, shaderFallbackLayer } = await import('./workItem');

const ISF = `/*{ "INPUTS": [ { "NAME": "speed", "TYPE": "float", "DEFAULT": 1 } ] }*/
void main() { gl_FragColor = vec4(isf_FragNormCoord, 0.0, 1.0); }`;

beforeEach(() => { calls.length = 0; });

describe('shaderFallbackLayer', () => {
  it('makes a full-frame layer showing only the shader at the export\'s values', async () => {
    const layer = await shaderFallbackLayer({ media: 'sh-heavy', text: ISF, params: { speed: 3 } }, 'Heavy');
    expect(layer.id).toBe('ipad-fallback-sh-heavy');
    expect(layer.source).toMatchObject({ type: 'shader', shaderCode: ISF, shaderValues: { speed: 3 } });
    expect(layer.source?.shaderInputs?.map((i) => i.NAME)).toEqual(['speed']);
    expect(layer.visible).toBe(true);
  });

  it('refuses a library path outside the shader library', async () => {
    await expect(shaderFallbackLayer({ media: 'x', libraryPath: '../etc/passwd' }, 'X')).rejects.toThrow(/no source/);
  });
});

describe('prerenderWorkItem', () => {
  const base = { id: 'fb-sh', kind: 'video' as const, name: 'Heavy', action: 'prerender' as const, file: 'media/video/fb-sh.mp4', need: { width: 800, height: 450 }, usedBy: ['s1'] };

  it('renders a shader fallback from its shader, not the surface\'s layer', async () => {
    const { media } = await prerenderWorkItem({
      ...base,
      prerender: { layerId: 's1', presetId: null, surface: 's1', seconds: 20, reason: 'shader:heavy', shader: { media: 'sh', text: ISF } },
    }, { tier: 'all' });
    expect((calls[0].subject as { id: string }).id).toBe('ipad-fallback-sh');
    expect(calls[0].opts).toMatchObject({ size: { width: 1000, height: 562 }, seconds: 20, span: null });
    expect(media).toMatchObject({ path: 'media/video/fb-sh.mp4', source: { temp: 'prerender-0123456789abcdef.mp4' }, job: { kind: 'video', need: { longEdge: 800 } } });
  });

  it('renders a layer by id, on its span, at the dialog\'s length when set', async () => {
    await prerenderWorkItem({
      ...base, id: 'pr-layer',
      prerender: { layerId: 'layer-1', presetId: null, surface: 'layer-1', seconds: 45, span: [30, 75], reason: 'content.prerendered' },
    }, { tier: 'high', seconds: 12 });
    expect(calls[0].subject).toBe('layer-1');
    expect(calls[0].opts).toMatchObject({ seconds: 12, span: { start: 30, end: 75 }, size: { width: 1000, height: 562 } });
  });

  it('refuses an item that is not a pre-render', async () => {
    await expect(prerenderWorkItem({ ...base, action: 'convert-video' } as never, { tier: 'all' })).rejects.toThrow(/not a pre-render/);
  });
});
