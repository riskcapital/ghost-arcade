import { describe, expect, it } from 'vitest';
import { planRemoteBounce, readRemoteBounce } from './remoteLightBounce';
import { DEFAULT_LIGHT_BOUNCE } from '$lib/utils/lightBounce';

describe('Light Bounce from the iPad', () => {
  it('reads and clamps what the iPad asks', () => {
    expect(readRemoteBounce({ enabled: true, intensity: 99, softness: 0, relief: 'lidar' })).toEqual({ enabled: true, intensity: 8, softness: 0.02 });
    expect(readRemoteBounce({ junk: 1 })).toBeNull();
  });
  it('turns bounce on for a light painting with none, on the projector wall', () => {
    const plan = planRemoteBounce([{ id: 'neon', type: 'lightpainting' }], 'neon', { enabled: true, intensity: 2 }, null);
    expect(plan).toEqual({ host: 'neon', patch: { enabled: true, intensity: 2, emitters: ['neon'], surfaceLayerId: 'screen', relief: 'none', reliefLayerId: null } });
    expect(planRemoteBounce([{ id: 'neon', type: 'lightpainting' }], 'neon', { enabled: false }, null)).toBeNull();
  });
  it('changes the layer that already lights from it, and reads relief from the depth feed', () => {
    const wall = { id: 'wall', type: 'media', lightBounce: { ...DEFAULT_LIGHT_BOUNCE, enabled: true, emitters: ['neon'] } };
    expect(planRemoteBounce([wall, { id: 'neon', type: 'lightpainting' }], 'neon', { lightHeight: 80, relief: 'depth' }, 'lidar')).toEqual({
      host: 'wall', patch: { lightHeight: 80, relief: 'layer', reliefLayerId: 'lidar' },
    });
  });
});
