import { describe, expect, it } from 'vitest';
import { createDefaultTextContent, createLayer } from '../types';
import { discoverKeyframeableParams as discoverParams } from './paramDiscovery';
import { applyParamOverrides } from './applyParamOverrides';

describe('text params', () => {
  it('a Text layer offers its size, spacing, motion and 3D to lines, keys and MIDI', () => {
    const layer = { ...createLayer('t', 'Text', 'text'), textContent: createDefaultTextContent() } as any;
    const keys = discoverParams(layer).map((p: any) => p.key);
    expect(keys).toEqual(expect.arrayContaining(['text:fontSize', 'text:letterSpacing', 'text:animation.speed', 'text:rotateZ', 'text:highlight.dim']));
  });
  it('overrides write into a copy of the text, leaving the layer alone', () => {
    const text = createDefaultTextContent();
    const layer = { ...createLayer('t', 'Text', 'text'), textContent: text } as any;
    const next = { ...layer };
    applyParamOverrides(next, { 'text:fontSize': 300, 'text:animation.speed': 2, 'text:highlight.dim': 0.1 });
    expect(next.textContent.fontSize).toBe(300);
    expect(next.textContent.animation.speed).toBe(2);
    expect(next.textContent.highlight.dim).toBe(0.1);
    expect(next.textContent.highlight.mode).toBe('karaoke');
    expect(text.fontSize).toBe(120);
    expect(text.animation.speed).toBe(1);
  });
});
