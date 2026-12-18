import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import { forgeSplatHandoff, forgeSplatLoadFor, forgeSplatLoads, parseForgeSplatLoad, setForgeSplatLoads, type ForgeSplatLoad, forgeSplatWantsPreload } from './forgeSplatLoads';

const loading = (path: string, progress = 0.3): ForgeSplatLoad => ({ state: 'loading', path, stage: 'read', progress });
const ready = (path: string): ForgeSplatLoad => ({ state: 'ready', path, points: 1000 });

/**
 * A Splat layer switching to Apparition keeps its point graph picture until
 * the core has read the file, in every order: file then Apparition,
 * Apparition then file, Relight off and on, a new file.
 */
describe('forge splat hand-off', () => {
  // Steps one frame of the sync's decision for a layer: what the core
  // reports for it, and whether its Forge route already exists.
  function frame(report: Record<string, unknown>, layerId: string, path: string | null, onForge: boolean) {
    setForgeSplatLoads(report);
    const load = forgeSplatLoadFor(get(forgeSplatLoads), layerId, path);
    return forgeSplatHandoff({ preloads: true, onForge, load });
  }

  it('adding a file, then switching to Apparition: points until the read is done, then Apparition', () => {
    // No report yet: preload (the point graph draws).
    expect(frame({}, 'L', '/a.ply', false)).toBe('preload');
    expect(frame({ L: { path: '/a.ply', state: 'loading', stage: 'read', progress: 0.4 } }, 'L', '/a.ply', false)).toBe('preload');
    expect(frame({ L: { path: '/a.ply', state: 'loading', stage: 'surfels', progress: 0.8 } }, 'L', '/a.ply', false)).toBe('preload');
    expect(frame({ L: { path: '/a.ply', state: 'ready', points: 5 } }, 'L', '/a.ply', false)).toBe('forge');
    // Once on the Forge route it stays there, whatever the report says.
    expect(frame({}, 'L', '/a.ply', true)).toBe('forge');
  });

  it('Apparition first, then a file: the same hand-off (no layer route until there is a file)', () => {
    expect(frame({}, 'L', null, false)).toBe('preload');
    expect(frame({ L: { path: '/b.ply', state: 'loading', stage: 'read', progress: 0 } }, 'L', '/b.ply', false)).toBe('preload');
    expect(frame({ L: { path: '/b.ply', state: 'ready', points: 9 } }, 'L', '/b.ply', false)).toBe('forge');
  });

  it('Relight off and on again: the kept read reports ready at once', () => {
    expect(frame({ L: { path: '/a.ply', state: 'ready', points: 5 } }, 'L', '/a.ply', false)).toBe('forge');
    expect(loading('/a.ply').state).toBe('loading');
  });

  it('a report for the file the layer had before does not count for the new one', () => {
    expect(frame({ L: { path: '/old.ply', state: 'ready', points: 5 } }, 'L', '/new.ply', false)).toBe('preload');
    // Swapping files while on Apparition keeps the Forge route (the old cloud draws until the new one is read).
    expect(frame({ L: { path: '/new.ply', state: 'loading', stage: 'read', progress: 0.1 } }, 'L', '/new.ply', true)).toBe('forge');
  });

  it('a failed read keeps the point graph', () => {
    expect(frame({ L: { path: '/a.ply', state: 'failed', reason: 'no such file' } }, 'L', '/a.ply', false)).toBe('points');
  });

  it('a core without preloads goes straight to Apparition', () => {
    expect(forgeSplatHandoff({ preloads: false, onForge: false, load: null })).toBe('forge');
  });

  it('reads the core report', () => {
    expect(parseForgeSplatLoad({ path: '/a.ply', state: 'loading', stage: 'surfels', progress: 2 })).toEqual({ state: 'loading', path: '/a.ply', stage: 'surfels', progress: 1 });
    expect(parseForgeSplatLoad({ path: '/a.ply', state: 'loading', stage: 'upload', progress: 1 })).toEqual({ state: 'loading', path: '/a.ply', stage: 'upload', progress: 1 });
    expect(parseForgeSplatLoad({ path: '/a.ply', state: 'ready', points: 1000 })).toEqual(ready('/a.ply'));
    expect(parseForgeSplatLoad({ state: 'ready' })).toBeNull();
    expect(parseForgeSplatLoad('ready')).toBeNull();
  });
});

describe('a Splat file that failed to read', () => {
  it('is not asked for again every frame (no retry loop, no flicker)', () => {
    expect(forgeSplatWantsPreload(forgeSplatHandoff({ preloads: true, onForge: false, load: { path: '/a.ply', state: 'failed' } as never }))).toBe(false);
    expect(forgeSplatWantsPreload(forgeSplatHandoff({ preloads: true, onForge: false, load: null }))).toBe(true);
    expect(forgeSplatWantsPreload(forgeSplatHandoff({ preloads: true, onForge: true, load: null }))).toBe(false);
    // The sync asks through it.
    const src = readFileSync('src/lib/sync/nativeRendererSync.ts', 'utf8');
    expect(src).toContain('if (forgeSplatWantsPreload(handoff)) this.wantForgeSplatPreload');
  });
});
