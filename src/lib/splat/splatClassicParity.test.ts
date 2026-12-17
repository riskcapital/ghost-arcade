import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SPLAT_NATIVE_WGSL } from '../renderer/splatNative';

/**
 * native-renderer/src/ghost_forge/splat_classic.wgsl is the point graph's
 * shared WGSL rebound into Apparition's deform pass, so every classic
 * parameter moves a cloud the same way in both renderers. When the point
 * graph's motion changes, regenerate it from SPLAT_SHARED_WGSL.
 */
const CLASSIC = readFileSync(join(__dirname, '../../../native-renderer/src/ghost_forge/splat_classic.wgsl'), 'utf8');

/** Every top-level `fn` in a WGSL source, by name, with its text up to the next one. */
function functions(src: string): Map<string, string> {
  const out = new Map<string, string>();
  const re = /^fn (\w+)\(/gm;
  const starts = [...src.matchAll(re)];
  starts.forEach((m, i) => {
    const end = i + 1 < starts.length ? starts[i + 1].index! : src.length;
    out.set(m[1], src.slice(m.index!, end).split(/\n(?=@|struct |const |var|\/\/ ?[-=]{3})/)[0].trim());
  });
  return out;
}

function block(src: string, head: string): string {
  const at = src.indexOf(head);
  return at < 0 ? '' : src.slice(at, src.indexOf('}', at) + 1);
}

describe('Apparition runs the point graph’s own motion', () => {
  const classic = functions(CLASSIC);
  const graph = functions(SPLAT_NATIVE_WGSL);

  it('packs the same uniform block', () => {
    expect(block(CLASSIC, 'struct SplatParams {')).toBe(block(SPLAT_NATIVE_WGSL, 'struct SplatParams {'));
  });

  it.each(['apply_animation', 'apply_displacement', 'apply_mouse', 'sp_noise3', 'sp_noise3_t', 'sp_axis', 'sp_glitch_hash'])('%s matches the point graph', (name) => {
    expect(classic.get(name), `${name} missing from splat_classic.wgsl`).toBeDefined();
    expect(classic.get(name)).toBe(graph.get(name));
  });

  it('reads the point it is given, not the point buffer', () => {
    expect(CLASSIC).toContain('fn splat_world(ii: u32, t: f32, p0: vec4<f32>)');
    expect(CLASSIC).not.toMatch(/\bpoints\s*\[/);
  });
});
