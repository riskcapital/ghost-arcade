import { describe, expect, it } from 'vitest';
import { lookAsStack, newEdgeEffect, normalizeEdgeStack, withEdgeEffect, withPartType, MAX_EDGE_EFFECTS } from './edgeStack';
import { drawableEdgeEffect } from './renderer';
import { normalizeLook } from '../model';
import { effectMix } from '../../standaloneEffects';

describe('edge effect stacks', () => {
  it('turns a gallery Look into its own effects, in its palette, keeping amount, speed and width', () => {
    const look = lookAsStack({ id: 'neon-pulse', palette: 'ice', enabled: true, amount: 0.7, speed: 1.5, width: 2 });
    expect(look.id).toBe('stack');
    expect(look.stack!.length).toBeGreaterThan(0);
    expect(look).toMatchObject({ palette: 'ice', amount: 0.7, speed: 1.5, width: 2 });
    for (const e of look.stack!) expect(drawableEdgeEffect(e)).toBe(true);
  });
  it('turns the custom Look into one outline and fill', () => {
    const look = lookAsStack({ id: 'custom', palette: 'fire', enabled: true, amount: 1, speed: 1, width: 1, stroke: 'dashed', fill: 'stripes' });
    expect(look.stack).toHaveLength(1);
    expect(look.stack![0].stroke.type).toBe('dashed');
    expect(look.stack![0].fill.type).toBe('stripes');
  });
  it('starts a surface with no Look on a neon outline', () => {
    expect(lookAsStack(undefined).stack![0].stroke.type).toBe('neon');
  });
  it('keeps only what the renderer can draw, and at most eight effects', () => {
    const many = Array.from({ length: 12 }, () => newEdgeEffect('neon'));
    expect(normalizeEdgeStack(many)).toHaveLength(MAX_EDGE_EFFECTS);
    const [e] = normalizeEdgeStack([{ stroke: { type: 'rainbow' }, fill: { type: 'plasma' }, animation: { type: 'ripple' }, blendMode: 'difference', opacity: 7, chaseMode: 'sideways', react: { mode: 'explode' } }]);
    expect(e).toMatchObject({ stroke: { type: 'none' }, fill: { type: 'none' }, animation: { type: 'none' }, blendMode: 'normal', opacity: 1 });
    expect(e.chaseMode).toBeUndefined();
    expect(e.react).toBeUndefined();
    expect(normalizeEdgeStack('nonsense')).toEqual([]);
  });
  it('drops values that are not numbers, colours, flags or short words', () => {
    const [e] = normalizeEdgeStack([{ stroke: { type: 'glow', width: 6, color: [2, 0.5, -1, 1], evil: { x: 1 }, glowSize: Infinity } }]);
    expect(e.stroke.width).toBe(6);
    expect(e.stroke.color).toEqual([1, 0.5, 0, 1]);
    expect(e.stroke.evil).toBeUndefined();
    expect(Number.isFinite(e.stroke.glowSize)).toBe(true);
  });
  it('changes one effect, and a part type keeps its colours', () => {
    const look = lookAsStack({ id: 'custom', palette: 'neon', enabled: true, amount: 1, speed: 1, width: 1 });
    const next = withEdgeEffect(look, 0, (e) => withPartType(e, 'stroke', 'dashed'));
    expect(next.stack![0].stroke.type).toBe('dashed');
    expect(next.stack![0].stroke.color).toEqual(look.stack![0].stroke.color);
    expect(look.stack![0].stroke.type).toBe('neon');
  });
  it('survives being saved and opened: normalizeLook keeps a stack, and only for id "stack"', () => {
    const look = lookAsStack({ id: 'comet-chase', palette: 'neon', enabled: true, amount: 1, speed: 1, width: 1 });
    const back = normalizeLook(JSON.parse(JSON.stringify(look)));
    expect(back?.id).toBe('stack');
    expect(back?.stack).toEqual(look.stack);
    expect(normalizeLook({ id: 'custom', palette: 'neon', enabled: true, amount: 1, speed: 1, width: 1, stack: look.stack })?.stack).toBeUndefined();
    expect(normalizeLook({ id: 'nope', palette: 'neon', enabled: true, amount: 1, speed: 1, width: 1 })).toBeUndefined();
  });
});

describe('effect opacity', () => {
  it('mixes only when an opacity below 1 is set; chains without one replace their input as before', () => {
    expect(effectMix({ type: 'blur' })).toBeNull();
    expect(effectMix({ type: 'blur', opacity: 1 })).toBeNull();
    expect(effectMix({ type: 'blur', opacity: 0.4 })).toBe(0.4);
    expect(effectMix({ type: 'blur', opacity: -2 })).toBe(0);
    expect(effectMix({ type: 'blur', opacity: Number.NaN })).toBeNull();
    expect(effectMix({ type: '_copy', opacity: 0.4 })).toBeNull();
  });
});
