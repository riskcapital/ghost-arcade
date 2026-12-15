/**
 * Bundled shaders made for Music motion (they declare mmFlow / mmSwell /
 * mmPulse / mmMorph). Lists that only know a shader's file name, like the
 * Shader Library, read this; anywhere with the code uses
 * shaderIsMusicMotionReady(code). musicMotionShaders.test.ts recomputes it
 * from public/ISF, so it can't drift.
 */
export const MUSIC_MOTION_SHADER_FILES: readonly string[] = [
  'AB01-Ecdysis.fs',
  'AB02-RedShift.fs',
  'AB03-Lacuna.fs',
  'AF01-Whalebone.fs',
  'AF02-FaultAtlas.fs',
  'AF03-Suture.fs',
  'AF04-Occultation.fs',
  'AF05-Switchyard.fs',
  'AF06-PearlDiver.fs',
  'AF07-Selvedge.fs',
  'AF08-EchoChamber.fs',
  'AF09-Brine.fs',
  'AF10-SnowFence.fs',
  'CT01-Cinderline.fs',
  'CT02-Overhang.fs',
  'RX01-RiotGarden.fs',
  'RX02-Blackout.fs',
  'VE01-Vesper.fs',
  'Featured-aurora.fs',
  'Featured-lumenveil.fs',
  'Featured-prism.fs',
];

const READY = new Set(MUSIC_MOTION_SHADER_FILES);

/** True for a bundled shader file (path or base name) made for Music motion. */
export function isMusicMotionShaderFile(file: string | null | undefined): boolean {
  if (!file) return false;
  return READY.has(file.split('/').pop() ?? file);
}
