import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

const toasts = vi.hoisted(() => [] as Array<{ message: string; severity: string }>);
vi.mock('../stores/errorToast', () => ({
  showToast: (message: string, severity = 'info') => { toasts.push({ message, severity }); },
}));

// A small project store with the two calls a drop makes.
vi.mock('../stores/layers', async () => {
  const { writable } = await import('svelte/store');
  type L = { id: string; name: string; type: string; svgContent?: { svgSource: string } };
  const state = writable<{ layers: L[]; selectedLayerId: string | null }>({ layers: [], selectedLayerId: null });
  let n = 0;
  return {
    project: {
      subscribe: state.subscribe,
      addSVGLayer(name?: string) {
        state.update((p) => {
          const id = `svg-${++n}`;
          return { layers: [...p.layers, { id, name: name ?? `SVG ${n}`, type: 'svg', svgContent: { svgSource: '' } }], selectedLayerId: id };
        });
      },
      setSVGSource(id: string, svgSource: string) {
        state.update((p) => ({ ...p, layers: p.layers.map((l) => (l.id === id ? { ...l, svgContent: { svgSource } } : l)) }));
      },
    },
  };
});

import { project } from '../stores/layers';
import {
  addSvgLayersFromFiles, dragCarriesSvg, installSvgFileDrop, isSvgDropTarget, svgFilesIn,
} from './svgFileDrop';

const LOGO = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>';
const file = (name: string, text: string, type = '') => ({ name, type, text: async () => text });

/** A stand-in for a DOM element: closest() answers from its own ancestor selectors. */
const el = (...matches: string[]) => ({
  closest: (selector: string) => (selector.split(',').some((s) => matches.includes(s.trim())) ? {} : null),
});

const svgLayers = () => (get(project) as any).layers.filter((l: any) => l.type === 'svg');

describe('dropping .svg files', () => {
  beforeEach(() => { toasts.length = 0; });

  it('picks the .svg files out of a drop', () => {
    const t = { files: [file('a.svg', ''), file('b.png', '', 'image/png'), file('c', '', 'image/svg+xml'), file('D.SVG', '')] };
    expect(svgFilesIn(t).map((f) => f.name)).toEqual(['a.svg', 'c', 'D.SVG']);
    expect(svgFilesIn(null)).toEqual([]);
  });

  it('lights up during a drag only for SVG files', () => {
    expect(dragCarriesSvg({ items: [{ kind: 'file', type: 'image/svg+xml' }] })).toBe(true);
    expect(dragCarriesSvg({ items: [{ kind: 'file', type: 'image/png' }] })).toBe(false);
    expect(dragCarriesSvg({ items: [{ kind: 'string', type: 'image/svg+xml' }] })).toBe(false);
  });

  it('takes drops on the canvas and the layer list, not on zones that load a file into the selected layer', () => {
    expect(isSvgDropTarget(el('.viewport') as any)).toBe(true);
    expect(isSvgDropTarget(el('.layer-panel') as any)).toBe(true);
    expect(isSvgDropTarget(el('.layer-panel', '.media-drop-zone') as any)).toBe(false);
    expect(isSvgDropTarget(el('.right-sidebar') as any)).toBe(false);
    expect(isSvgDropTarget(null)).toBe(false);
  });

  it('makes one SVG layer per file, named after it, with the artwork loaded', async () => {
    const before = svgLayers().length;
    const ids = await addSvgLayersFromFiles([file('Brand Logo.svg', LOGO), file('second.svg', LOGO)]);
    expect(ids).toHaveLength(2);
    const layers = svgLayers();
    expect(layers.length).toBe(before + 2);
    const made = layers.find((l: any) => l.id === ids[0])!;
    expect(made.name).toBe('Brand Logo');
    expect(made.svgContent?.svgSource).toBe(LOGO);
    expect(get(project).selectedLayerId).toBe(ids[1]);
    expect(toasts).toEqual([]);
  });

  it('says so for a broken file and makes no layer for it', async () => {
    const before = svgLayers().length;
    const ids = await addSvgLayersFromFiles([file('broken.svg', '<html><body>oops</body></html>'), file('notes.svg', 'hello')]);
    expect(ids).toEqual([]);
    expect(svgLayers().length).toBe(before);
    expect(toasts.map((t) => t.message)).toEqual(['broken.svg is not a valid SVG file.', 'notes.svg is not a valid SVG file.']);
  });

  it('installs capture-phase listeners that take an SVG drop on the canvas', async () => {
    const listeners = new Map<string, (e: unknown) => void>();
    const target = {
      addEventListener: (type: string, fn: (e: unknown) => void, capture: boolean) => { expect(capture).toBe(true); listeners.set(type, fn); },
      removeEventListener: (type: string) => { listeners.delete(type); },
    };
    const uninstall = installSvgFileDrop(target as any);
    const over = { target: el('.viewport'), dataTransfer: { items: [{ kind: 'file', type: 'image/svg+xml' }], dropEffect: 'none' }, preventDefault: vi.fn() };
    listeners.get('dragover')!(over);
    expect(over.preventDefault).toHaveBeenCalled();
    expect(over.dataTransfer.dropEffect).toBe('copy');

    const before = svgLayers().length;
    const drop = { target: el('.viewport'), dataTransfer: { files: [file('dropped.svg', LOGO)] }, preventDefault: vi.fn(), stopPropagation: vi.fn() };
    listeners.get('drop')!(drop);
    expect(drop.preventDefault).toHaveBeenCalled();
    await vi.waitFor(() => expect(svgLayers().length).toBe(before + 1));

    // A PNG on the canvas is not ours.
    const png = { target: el('.viewport'), dataTransfer: { files: [file('a.png', '', 'image/png')] }, preventDefault: vi.fn(), stopPropagation: vi.fn() };
    listeners.get('drop')!(png);
    expect(png.preventDefault).not.toHaveBeenCalled();

    uninstall();
    expect(listeners.size).toBe(0);
  });
});
