import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseISF } from './parser';
import { MUSIC_MOTION_INPUTS, shaderIsMusicMotionReady } from '../audio/musicMotion';
import { MUSIC_MOTION_SHADER_FILES, isMusicMotionShaderFile } from './musicMotionShaders';

const dir = join(process.cwd(), 'public', 'ISF');
const files = readdirSync(dir).filter((f) => f.endsWith('.fs'));

describe('shaders made for Music motion', () => {
  it('the list matches the shaders on disk', () => {
    const ready = files.filter((f) => shaderIsMusicMotionReady(readFileSync(join(dir, f), 'utf8'))).sort();
    expect([...MUSIC_MOTION_SHADER_FILES].sort()).toEqual(ready);
  });

  it('looks files up by base name or path', () => {
    expect(isMusicMotionShaderFile('Featured-prism.fs')).toBe(true);
    expect(isMusicMotionShaderFile('sub/Featured-prism.fs')).toBe(true);
    expect(isMusicMotionShaderFile('DM-SolidColor.fs')).toBe(false);
    expect(isMusicMotionShaderFile(undefined)).toBe(false);
  });

  for (const file of MUSIC_MOTION_SHADER_FILES) {
    it(`${file} declares the inputs so that off is the original look`, () => {
      const code = readFileSync(join(dir, file), 'utf8');
      const parsed = parseISF(code);
      const byName = new Map(parsed.metadata.INPUTS.map((i) => [i.NAME, i]));
      for (const name of MUSIC_MOTION_INPUTS) {
        const input = byName.get(name);
        expect(input, `${file} declares ${name}`).toBeTruthy();
        expect(input!.TYPE).toBe('float');
        expect(input!.DEFAULT).toBe(name === 'mmFlow' ? -1 : 0);
      }
      const body = code.slice(code.indexOf('*/') + 2);
      // The ease pass keeps the music's state between frames and runs the clock.
      const ease = (parsed.metadata.PASSES ?? []).find((pass) => pass.TARGET === 'mmEase');
      expect(ease, `${file} has the mmEase pass`).toMatchObject({ PERSISTENT: true, FLOAT: true, WIDTH: 2, HEIGHT: 1 });
      let outsideEase: string;
      if (/^(AF\d\d|AB0[123]|VE01|RX0[12]|CT0[12])-/.test(file)) {
        // These packs also follow a live input directly, with a separate bloom composite.
        expect(parsed.metadata.PASSES?.map((pass) => pass.TARGET)).toEqual(['mmEase', 'litScene', undefined]);
        for (const name of ['driftAmount', 'lightBloom']) {
          expect(byName.get(name)).toMatchObject({ TYPE: 'float', MIN: 0, MAX: 1 });
        }
        if (/^(RX|VE)/.test(file)) {
          expect(byName.get('showWater')).toMatchObject({ TYPE: 'bool', DEFAULT: true });
        }
        const composite = body.indexOf('if(PASSINDEX==2');
        expect(composite).toBeGreaterThan(0);
        const state = body.slice(0, composite);
        expect(state).toContain('if(PASSINDEX==0)');
        expect(state).toContain('mmFlow>=0.0?mmSwell');
        expect(state).toContain('1.0-exp(-dt/tau)');
        expect(state).toContain('dt*rate');
        outsideEase = body.slice(composite).replace(/fresh\?TIME(\*speed)?:/, '');
        expect(outsideEase).toContain('lightBloom*amount*envState.w');
        expect(outsideEase).toContain('driftAt(driftTime');
        expect(outsideEase).not.toMatch(/\baudio(Bass|High|Mid|Level)\b/);
      } else {
        expect(body).toMatch(/if \(PASSINDEX == 0\) \{ mmEaseStep\(\); return; \}/);
        // Off, the clock runs at normal speed.
        expect(body).toMatch(/on \? MM_REST \+ MM_BY_SWELL \* e\.y \+ MM_BY_HIT \* e\.x : 1\.0/);
        // Motion runs on the music clock: raw TIME only in the ease pass and the film grain.
        outsideEase = body.replace(/void mmEaseStep\(\) \{[\s\S]*?\r?\n\}\r?\n/, '');
      }
      const lines = outsideEase.split(/\r?\n/).map((l) => l.replace(/\/\/.*$/, ''));
      const stray = lines.filter((l) => /\bTIME\b/.test(l) && !/fract\(TIME\)/.test(l));
      expect(stray, `${file} still runs on raw TIME`).toEqual([]);
      // The body reads the eased values, not the raw inputs.
      const raw = lines.filter((l) => /\bmm(Pulse|Swell|Morph)\b/.test(l));
      expect(raw, `${file} reads raw music inputs`).toEqual([]);
      expect(parsed.fragmentShader).toContain('uniform float mmFlow');
    });
  }
});
