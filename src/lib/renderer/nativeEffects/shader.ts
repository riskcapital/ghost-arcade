// The effect pass shader source, assembled from ./wgsl/, and its precompile command.
// Split out of nativeEffectPass.ts, which re-exports what it always exported.

import { buildNativeCubeLutPrecompileCommand } from '../nativeCubeLut';
import type { NativeEffectPassPrecompileCommand } from './types';
import { NATIVE_EFFECT_PASS_SHADER_ID } from './manifest';
import { NATIVE_EFFECT_PASS_WGSL } from './wgsl';

export function getNativeEffectPassShaderSource() {
  return {
    shaderId: NATIVE_EFFECT_PASS_SHADER_ID,
    stage: 'render',
    entry: 'fs_effect',
    source: NATIVE_EFFECT_PASS_WGSL,
  };
}

export function buildNativeEffectPassPrecompileCommands(): NativeEffectPassPrecompileCommand[] {
  const source = getNativeEffectPassShaderSource();
  return [{
    type: 'precompile_shader',
    shader_id: source.shaderId,
    stage: source.stage,
    entry: source.entry,
    source: source.source,
  }, buildNativeCubeLutPrecompileCommand()];
}
