// The native effect pass: one shared WGSL pass that runs every native effect.
// The code lives in ./nativeEffects/; this file re-exports it so importers keep working.

export type {
  NativeEffectPassId,
  NativeEffectPassManifestEntry,
  NativeEffectPassOptions,
  NativeEffectPassChainPass,
  NativeEffectPassChainOptions,
  NativeEffectPassGraph,
  NativeEffectPassPrecompileCommand,
} from './nativeEffects/types';
export {
  NATIVE_EFFECT_PASS_SHADER_ID,
  NATIVE_EFFECT_PASS_MANIFEST,
  nativeEffectPassManifestEntry,
} from './nativeEffects/manifest';
export {
  getNativeEffectPassShaderSource,
  buildNativeEffectPassPrecompileCommands,
} from './nativeEffects/shader';
export { nativeEffectSeed, packNativeEffectPassUniforms } from './nativeEffects/uniforms';
export {
  buildNativeEffectPassGraph,
  buildCompositeEffectPassChainGraph,
  buildNativeEffectPassChainGraph,
} from './nativeEffects/graphBuilder';
