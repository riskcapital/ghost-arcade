// The effect pass WGSL, one file per section in the order the shader needs them.
// The file names sort in that order; NATIVE_EFFECT_PASS_WGSL_FILES lists them
// so tests and scripts can assemble the same text without Vite.

import wgsl00 from './00-bindings.wgsl?raw';
import wgsl01 from './01-helpers.wgsl?raw';
import wgsl02 from './02-effects-invert-to-kuwahara.wgsl?raw';
import wgsl03 from './03-effects-glitch-to-colorama.wgsl?raw';
import wgsl04 from './04-effects-edge-feather-to-selective-color.wgsl?raw';
import wgsl05 from './05-effects-false-color-to-braille-pattern.wgsl?raw';
import wgsl06 from './06-effects-circuit-board-to-tape-dropout.wgsl?raw';
import wgsl07 from './07-effects-ripple-caustics-to-crystal-refract.wgsl?raw';
import wgsl08 from './08-effects-infinite-mirror-to-audio-shock-bloom.wgsl?raw';
import wgsl09 from './09-effects-analog-feedback-rack-to-sphere-wireframe.wgsl?raw';
import wgsl10 from './10-effects-voxel-cube-cluster-to-shatter3-d.wgsl?raw';
import wgsl11 from './11-effects-mobius-strip-to-paint-drip.wgsl?raw';
import wgsl12 from './12-effects-recursive-echo-to-data-bend.wgsl?raw';
import wgsl13 from './13-entry-points.wgsl?raw';

export const NATIVE_EFFECT_PASS_WGSL_FILES = [
  '00-bindings.wgsl',
  '01-helpers.wgsl',
  '02-effects-invert-to-kuwahara.wgsl',
  '03-effects-glitch-to-colorama.wgsl',
  '04-effects-edge-feather-to-selective-color.wgsl',
  '05-effects-false-color-to-braille-pattern.wgsl',
  '06-effects-circuit-board-to-tape-dropout.wgsl',
  '07-effects-ripple-caustics-to-crystal-refract.wgsl',
  '08-effects-infinite-mirror-to-audio-shock-bloom.wgsl',
  '09-effects-analog-feedback-rack-to-sphere-wireframe.wgsl',
  '10-effects-voxel-cube-cluster-to-shatter3-d.wgsl',
  '11-effects-mobius-strip-to-paint-drip.wgsl',
  '12-effects-recursive-echo-to-data-bend.wgsl',
  '13-entry-points.wgsl',
] as const;

export const NATIVE_EFFECT_PASS_WGSL = [
  wgsl00,
  wgsl01,
  wgsl02,
  wgsl03,
  wgsl04,
  wgsl05,
  wgsl06,
  wgsl07,
  wgsl08,
  wgsl09,
  wgsl10,
  wgsl11,
  wgsl12,
  wgsl13,
].join('');
