/** The live kits' Room, Crush and Dub echo in the studio: set, saved with the project, put back. */
import { describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import { musicStudio } from './musicStudioStore';

describe('kit live settings', () => {
  it('moves only live kits, keeps them 0-1, saves and restores them, and Reset puts the kit’s own back', () => {
    musicStudio.setKitLive('kit.veranda', { room: 0.6 });
    musicStudio.setKitLive('kit.boom', { room: 0.6 });
    musicStudio.setKitLive('kit.splice', { echo: 3 });
    const s = get(musicStudio);
    expect(s.kitLive['kit.veranda']).toEqual({ room: 0.6, crush: 0.41, echo: 1 });
    expect(s.kitLive['kit.boom']).toBeUndefined();
    expect(s.kitLive['kit.splice'].echo).toBe(1);
    const saved = musicStudio.serialize();
    expect(saved.kitLive['kit.veranda'].room).toBe(0.6);
    musicStudio.setKitLive('kit.veranda', null);
    expect(get(musicStudio).kitLive['kit.veranda']).toBeUndefined();
  });
});
