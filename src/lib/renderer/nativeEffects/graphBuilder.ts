// Compute graphs that run the effect pass: one effect, a chain, or the composite chain.
// Split out of nativeEffectPass.ts, which re-exports what it always exported.

import { cubeLutForHandle } from '../../color/cubeLutAssets';
import { buildNativeCubeLutGraph } from '../nativeCubeLut';
import type {
  NativeEffectPassChainOptions,
  NativeEffectPassGraph,
  NativeEffectPassManifestEntry,
  NativeEffectPassOptions,
} from './types';
import {
  NATIVE_EFFECT_PASS_BY_ID,
  NATIVE_EFFECT_PASS_SHADER_ID,
  nativeEffectPassManifestEntry,
} from './manifest';
import { packNativeEffectPassUniforms } from './uniforms';
import { getCustomEffect } from '../../effects/customEffects';
import {
  CUSTOM_EFFECT_FRAGMENT_ENTRY,
  CUSTOM_EFFECT_UNIFORM_BYTES,
  CUSTOM_EFFECT_VERTEX_ENTRY,
  CustomEffectTranslateError,
  customEffectShaderId,
  customEffectTranslation,
  packCustomEffectUniforms,
} from '../../effects/customEffectNative';

function safeGraphId(value: string): string {
  return String(value || 'effect').replace(/[^a-zA-Z0-9:_-]+/g, '_').slice(0, 180);
}

function buildNativeEffectPassRenderPass(
  options: NativeEffectPassOptions,
  manifest: NativeEffectPassManifestEntry,
  uniformId: string,
  nameSuffix = '',
): Record<string, unknown> {
  return {
    name: `effect-pass-${manifest.id}${nameSuffix}`,
    shader_id: NATIVE_EFFECT_PASS_SHADER_ID,
    target: 'source_frame',
    source_id: options.targetSourceId,
    seq: Math.max(0, Math.round(options.seq ?? options.frameIndex ?? 0)),
    vertex_entry: 'vs_full',
    fragment_entry: 'fs_effect',
    vertex_count: 3,
    instance_count: 1,
    clear: options.clear ?? true,
    clear_color: [0, 0, 0, 0],
    blend: 'replace',
    bindings: [
      { binding: 0, kind: 'source-frame-texture', source_id: options.sourceId },
      { binding: 1, kind: 'source-frame-sampler' },
      { binding: 2, resource: uniformId, kind: 'uniform' },
    ],
  };
}


/**
 * Imported custom effects run their own converted shader (registered with the
 * core by buildCustomEffectPrecompileCommand) with a larger uniform block in
 * the same layout. A custom effect that is no longer installed draws the
 * layer unchanged, through the shared pass at mix 0.
 */
function withCustomEffects(graph: NativeEffectPassGraph, options: NativeEffectPassChainOptions): NativeEffectPassGraph {
  options.effects.forEach((effect, index) => {
    if (effect.effect !== 'custom-fx') return;
    const pass = graph.config.render_passes[index];
    const bindings = pass.bindings as Array<Record<string, unknown>>;
    const uniformId = String(bindings[2].resource);
    const params = (effect.params ?? {}) as Record<string, unknown>;
    const custom = getCustomEffect(String(params.customFxType ?? ''));
    const buffer = graph.config.buffers.find((b) => b.id === uniformId);
    if (!custom || !buffer || customEffectTranslation(custom) instanceof CustomEffectTranslateError) {
      if (buffer && Array.isArray(buffer.initial_f32)) (buffer.initial_f32 as number[])[6] = 0;
      return;
    }
    buffer.byte_length = CUSTOM_EFFECT_UNIFORM_BYTES;
    buffer.initial_f32 = packCustomEffectUniforms(custom, {
      width: Math.max(1, Math.round(options.width ?? 1920)),
      height: Math.max(1, Math.round(options.height ?? 1080)),
      time: Number.isFinite(options.time) ? Number(options.time) : 0,
      frameDelta: Number.isFinite(options.frameDelta) ? Number(options.frameDelta) : 1 / 60,
      frameIndex: Math.max(0, Math.round(options.frameIndex ?? 0)),
      amount: Number.isFinite(effect.amount) ? Number(effect.amount) : 1,
      mix: Number.isFinite(effect.mix) ? Number(effect.mix) : 1,
      params,
    });
    pass.shader_id = customEffectShaderId(custom);
    pass.vertex_entry = CUSTOM_EFFECT_VERTEX_ENTRY;
    pass.fragment_entry = CUSTOM_EFFECT_FRAGMENT_ENTRY;
  });
  return graph;
}

function withCubeLuts(graph: NativeEffectPassGraph, options: NativeEffectPassChainOptions): NativeEffectPassGraph {
  withCustomEffects(graph, options);
  options.effects.forEach((effect, index) => {
    if (effect.effect !== 'cube-lut') return;
    const pass = graph.config.render_passes[index];
    const bindings = pass.bindings as Array<Record<string, unknown>>;
    const uniformId = String(bindings[2].resource);
    const handle = effect.params?.lutHandle ?? 0;
    const lut = cubeLutForHandle(handle);
    const replacement = buildNativeCubeLutGraph({ lut, sourceId: '__input', targetSourceId: '__output', strength: handle === 0 ? 0 : (effect.params?.amount ?? effect.amount ?? 1) * (effect.mix ?? 1) });
    // The `:table` suffix ends the id, so a buffer prune by prefix removes
    // only this table (handle 1 must not also match handle 12).
    const tableId = `${uniformId}:lut:${handle}:table`;
    graph.config.buffers = graph.config.buffers.filter(buffer => buffer.id !== uniformId);
    graph.config.buffers.push({ ...replacement.buffers[0], id: uniformId }, { ...replacement.buffers[1], id: tableId, persistent: true, immutable_lut: true });
    pass.shader_id = replacement.render_passes[0].shader_id;
    bindings.push({ binding: 3, kind: 'read-only-storage', resource: tableId });
  });
  return graph;
}

export function buildNativeEffectPassGraph(options: NativeEffectPassOptions): NativeEffectPassGraph {
  const manifest = nativeEffectPassManifestEntry(options.effect);
  const targetSourceId = options.targetSourceId || `${options.sourceId}:effect:${options.effect}`;
  const safeTarget = safeGraphId(targetSourceId);
  const uniformId = `effect-pass:${safeTarget}:uniform`;
  const renderOptions = { ...options, targetSourceId };
  return withCubeLuts({
    effect: manifest.id,
    config: {
      buffers: [{
        id: uniformId,
        kind: 'uniform',
        byte_length: 112,
        initial_f32: packNativeEffectPassUniforms(options),
      }],
      passes: [],
      readbacks: [],
      render_passes: [buildNativeEffectPassRenderPass(renderOptions, manifest, uniformId)],
    },
  }, { ...options, effects: [options] });
}

/** Ping-pong layers in the core's full-resolution composite texture. */
const COMPOSITE_FRAME_SLOTS = 2;

/**
 * Effect-pass chain over the finished composite, for composition FX.
 *
 * Same shaders and same uniforms as the per-layer chain — the only
 * difference is where the pixels live. Per-layer effects read and write the
 * square, quality-tier-sized source-frame array; the composite must stay at
 * output resolution, so the core keeps a separate pair of full-size layers
 * and these passes ping-pong between them.
 *
 * The core seeds layer 0 with the composited frame, so pass i reads layer
 * i % 2 and writes the other. The last pass therefore lands on
 * effects.length % 2, which is the layer the core blits back to the mirror.
 */
export function buildCompositeEffectPassChainGraph(
  options: NativeEffectPassChainOptions,
): NativeEffectPassGraph {
  const effects = options.effects.filter(
    (effect) => effect && NATIVE_EFFECT_PASS_BY_ID.has(effect.effect),
  );
  if (!effects.length) {
    throw new Error('Composite effect-pass chain requires at least one supported effect');
  }

  const buffers: Array<Record<string, unknown>> = [];
  const renderPasses: Array<Record<string, unknown>> = [];

  effects.forEach((effect, index) => {
    const manifest = nativeEffectPassManifestEntry(effect.effect);
    const readIndex = index % COMPOSITE_FRAME_SLOTS;
    const writeIndex = (index + 1) % COMPOSITE_FRAME_SLOTS;
    const uniformId = `composite-fx:pass:${index}:uniform`;
    const passOptions: NativeEffectPassOptions = {
      ...options,
      sourceId: `composite-frame:${readIndex}`,
      targetSourceId: `composite-frame:${writeIndex}`,
      effect: effect.effect,
      amount: effect.amount,
      mix: effect.mix,
      params: effect.params,
    };
    buffers.push({
      id: uniformId,
      kind: 'uniform',
      byte_length: 112,
      initial_f32: packNativeEffectPassUniforms(passOptions),
    });
    renderPasses.push({
      name: `composite-fx-${manifest.id}-${index}`,
      shader_id: NATIVE_EFFECT_PASS_SHADER_ID,
      target: 'composite_frame',
      slot: writeIndex,
      seq: Math.max(0, Math.round(options.seq ?? options.frameIndex ?? 0)) + index,
      vertex_entry: 'vs_full',
      fragment_entry: 'fs_effect',
      vertex_count: 3,
      instance_count: 1,
      // Replace, not blend: each pass owns its target layer outright.
      clear: true,
      clear_color: [0, 0, 0, 0],
      blend: 'replace',
      bindings: [
        { binding: 0, kind: 'composite-frame-texture', slot: readIndex },
        { binding: 1, kind: 'source-frame-sampler' },
        { binding: 2, resource: uniformId, kind: 'uniform' },
      ],
    });
  });

  return withCubeLuts({
    effect: effects[0].effect,
    effects: effects.map((effect) => effect.effect),
    config: { buffers, passes: [], readbacks: [], render_passes: renderPasses },
  }, { ...options, effects });
}

export function buildNativeEffectPassChainGraph(options: NativeEffectPassChainOptions): NativeEffectPassGraph {
  const effects = options.effects.filter((effect) => effect && NATIVE_EFFECT_PASS_BY_ID.has(effect.effect));
  if (!effects.length) {
    throw new Error('Native effect-pass chain requires at least one supported effect');
  }
  if (effects.length === 1) {
    return buildNativeEffectPassGraph({
      ...options,
      effect: effects[0].effect,
      amount: effects[0].amount,
      mix: effects[0].mix,
      params: effects[0].params,
    });
  }

  const buffers: Array<Record<string, unknown>> = [];
  const renderPasses: Array<Record<string, unknown>> = [];
  const finalTargetSourceId = options.targetSourceId || `${options.sourceId}:effect:${effects[effects.length - 1].effect}`;
  const safeFinalTarget = safeGraphId(finalTargetSourceId);
  const intermediatePrefix = safeGraphId(options.intermediatePrefix || `${finalTargetSourceId}:chain`);
  let currentSourceId = options.sourceId;

  effects.forEach((effect, index) => {
    const manifest = nativeEffectPassManifestEntry(effect.effect);
    const targetSourceId = index === effects.length - 1
      ? finalTargetSourceId
      : `${intermediatePrefix}:step:${index % 2}`;
    const uniformId = `effect-pass:${safeFinalTarget}:pass:${index}:uniform`;
    const passOptions: NativeEffectPassOptions = {
      ...options,
      sourceId: currentSourceId,
      targetSourceId,
      effect: effect.effect,
      amount: effect.amount,
      mix: effect.mix,
      params: effect.params,
      seq: Math.max(0, Math.round(options.seq ?? options.frameIndex ?? 0)) + index,
    };
    buffers.push({
      id: uniformId,
      kind: 'uniform',
      byte_length: 112,
      initial_f32: packNativeEffectPassUniforms(passOptions),
    });
    const renderPass = buildNativeEffectPassRenderPass(passOptions, manifest, uniformId, `-${index + 1}`);
    // An intermediate step is read only by the next pass of this chain, and
    // the effect and cube-LUT shaders read their source at mip 0 only
    // (textureSampleLevel(..., 0.0)): its mip chain was built and never read,
    // four extra GPU passes per step. The chain's output keeps its mips (the
    // compositor samples it at any size).
    if (index < effects.length - 1) renderPass.generate_mips = false;
    renderPasses.push(renderPass);
    currentSourceId = targetSourceId;
  });

  return withCubeLuts({
    effect: effects[0].effect,
    effects: effects.map((effect) => effect.effect),
    config: {
      buffers,
      passes: [],
      readbacks: [],
      render_passes: renderPasses,
    },
  }, { ...options, effects });
}
