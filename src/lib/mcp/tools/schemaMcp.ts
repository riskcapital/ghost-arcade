import { get } from 'svelte/store';
import { project } from '../../stores/layers';
import { BLEND_MODE_ORDER } from '../../types';
import { EFFECT_CATALOG } from '../../effects/effectCatalog';
import { EFFECT_PARAM_DEFS } from '../../effects/effectParamDefs';
import { isNativeSelectableEffect } from '../../renderer/nativeEffectCoverage';
import { AUDIO_SIGNALS, PENCIL_SIGNALS, SIGNAL_CURVES, SIGNAL_ROUTE_MODES, STEM_SIGNALS, signalProviders } from '../../control/signalBus';
import { layerParams, stageParams } from '../../timeline/lines/paramRegistry';
import { FAMILY_LABELS, NODE_DEFS, inputPins } from '../../apparition/studio/nodes';
import { GRAPH_TEMPLATES } from '../../apparition/studio/templates';
import {
  MAP_BLOCKS_BEHAVIORS, MAP_BLOCKS_LAYOUTS, MAP_BLOCKS_PARAMS, MAP_BLOCKS_SYMMETRIES, MAP_BLOCKS_WAVE_SHAPES,
} from '../../forge/mapBlocks';
import { mcpPolicy, liveOutputActive } from '../mcpPolicy';
import { GROUP_IDS, TOOL_GROUPS } from '../toolGroups';
import type { McpToolResult } from '../mcpTools';
import { CREATABLE_LAYER_TYPES } from './layersMcp';
import { audioLabSchema } from './audioLabMcp';
import { abletonSchema } from './abletonMcp';
import { vjSchema } from './vjMcp';
import { timelineSchema } from './timelineMcp';
import { interactiveSchema } from './interactiveMcp';
import { creativeSchema } from './creativeMcp';
import { hardwareSchema } from './hardwareMcp';
import { showPadSchema } from './productionMcp';
import { UNKNOWN_LAYER, fail, layerById, ok } from './common';

/**
 * get_schema: the detailed contract of one area, loaded on demand so the
 * tool list itself stays short. Built from the same tables the panels use,
 * so it cannot drift from what the app accepts.
 */

const DOMAINS = ['layers', 'effects', 'signals', 'apparition', 'shaders', 'map-blocks', 'media', 'groups', 'audio-lab', 'ableton', 'vj', 'timeline', 'interactive', 'creative', 'hardware', 'show-pad'] as const;

function layersSchema() {
  return {
    types: CREATABLE_LAYER_TYPES,
    stackOrder: 'project order: index 0 is the TOP of the stack. reorder_layers takes every id, top first.',
    coordinates: 'Corners and mesh points are 0..1 across the output, x right, y UP (topLeft is { x: 0, y: 1 }). Values may overscan to -2..3.',
    update_layer: {
      name: 'string',
      visible: 'boolean', locked: 'boolean', flipH: 'boolean', flipV: 'boolean',
      opacity: '0..1',
      blendMode: BLEND_MODE_ORDER,
      contentFit: ['stretch', 'fill', 'crop'],
      cropRegion: '{ x, y, width, height } each 0..1, inside the picture; null clears',
      corners: '{ topLeft, topRight, bottomLeft, bottomRight } as { x, y }',
      warpMode: ['corners', 'mesh', 'none'],
      meshGrid: '{ rows 2..33, cols 2..33, points?: [row][col] of { x, y }, bezier? } (points left out = an even grid)',
      mask: '{ shapes: [[{x,y} ≥3], …] (union), inverted?, feather 0..1 } in layer UV 0..1; null removes',
      renderQuality: '0.25..1 (shader resolution), null = follow the global tier',
    },
    set_layer_source: {
      media: 'media layer; ref = list_media_library id, or an absolute video/image path',
      shader: 'media layer; ref = ISF file name or "library:<id>"; params = input values (range-checked)',
      gpu: 'gpu layer; ref = GPU shader id (list_media_library kind=gpu); params checked against its controls',
      specter: 'apparition layer; ref = Specter id (list_media_library kind=specter)',
      'map-blocks': 'map-blocks layer; ref = look or preset id; params = content settings (get_schema("map-blocks"))',
      threejs: 'media layer; ref = "library:<id>"', p5: 'media layer; ref = "library:<id>"',
      color: 'color layer; params { hue 0..360, saturation 0..100, lightness 0..100, alpha 0..1 }',
      params: 'change the current content\'s values (shader inputs, GPU/Apparition controls, Map Blocks, colour)',
    },
    looks: 'There is no 2D/3D mode: 3D looks are just content (Specters, Apparition Stage objects, GPU instruments) chosen like any other.',
    notWaveOne: 'Text, Lines, Light Painting, SVG, 3D model and splat content edits arrive with the creative tools; their layers can be created and placed now.',
  };
}

function effectsSchema(effectType?: string) {
  if (effectType) {
    const entry = EFFECT_CATALOG.find((e) => e.type === effectType);
    if (!entry) return null;
    return { type: entry.type, label: entry.label, category: entry.category, description: entry.description, params: EFFECT_PARAM_DEFS[entry.type] ?? [] };
  }
  return {
    note: 'Pass effectType for one effect\'s params with ranges. layerId "stage" in manage_layer_effects is the stage-wide chain.',
    effects: EFFECT_CATALOG.filter((e) => isNativeSelectableEffect(e.type)).map((e) => ({
      type: e.type, label: e.label, category: e.category,
      params: (EFFECT_PARAM_DEFS[e.type] ?? []).map((d) => `${d.param} ${d.min}..${d.max}`),
    })),
  };
}

function signalsSchema(layerId?: string) {
  const sources = {
    audio: AUDIO_SIGNALS.map((s) => `audio:${s}`),
    stem: STEM_SIGNALS.map((s) => `stem:${s}`),
    lfo: 'lfo:<sine|saw|square|tri>/<beats per cycle>, e.g. lfo:sine/4',
    pencil: PENCIL_SIGNALS.map((s) => `pencil:${s}`),
    live: Object.fromEntries(signalProviders().map((p) => [p.prefix, (p.list?.() ?? []).slice(0, 40).map((s) => s.id)])),
  };
  const base = {
    sources,
    modes: { list: SIGNAL_ROUTE_MODES, env: 'follow the signal across the range', trig: 'a hit fires a step', add: 'add to the stored value', mul: 'scale the stored value' },
    curves: SIGNAL_CURVES,
    amount: '-1..1 (negative inverts)',
    auto: 'bind_signal set_auto sweeps an effect param or shader input on its own clock: { min, max, speedHz, mode loop|pingpong, timing free|beat, cycleBeats }',
  };
  if (!layerId) {
    const p = get(project);
    return { ...base, stageTargets: stageParams(p).map((e) => ({ key: e.key, label: e.label, min: e.min, max: e.max })), note: 'Pass layerId for that layer\'s target keys.' };
  }
  const layer = layerById(layerId);
  if (!layer) return null;
  return { ...base, layerId, targets: layerParams(layer).map((e) => ({ key: e.key, label: e.label, group: e.group, min: e.min, max: e.max, kind: e.kind })) };
}

function apparitionSchema(family?: string) {
  const rules = [
    'A graph is { label, description?, nodes: [{ id, type, values }], wires: [{ from: "node.port", to: "node.pin" }] }. A bare node id as a wire end means its "out" port.',
    'Exactly one output node. Its pins take the meshes (meshA/meshB), materials (materialA/materialB), glass, lights, camera, smoke and more.',
    'A form node starts a mesh; deform nodes take "in" (geo) and give "out" (geo); chain them, then wire the end into output.meshA.',
    'Every number setting is also an input pin: wire a signal (audioBands.bass, lfo.out, expose.out …) into it to move it live. Colour settings take colorControl.out.',
    'Sound & Motion blocks (musicMotion, beatStems, audioLabLive, dancerSignal, liveInput, stepSwitch) drive ANY number setting of any block: kernels, Goo, particle fields, lights, camera, materials. Each has smooth, punch, threshold, beatLock and rangeMin/rangeMax. A wire may carry its own sweep: { from, to, range: [low, high] }.',
    'Settings that size buffers (count, seed) cannot follow a live signal. Per-point signals (strandCoords, fieldProbe) only drive kernel settings.',
    'customWgsl code sees the prelude: u.time, u.phase, u.audio (level, bass, mid, high), kick(), snare(), sig(i) (signal bus slot i), param(i), noise3(p), curl3(p), rot3(v, a), smin(a, b, k), hashU(n), PI, TAU.',
    'mediaForm shows one of the person\'s own models, splats or SVGs (source: the name or id of the project layer that holds it; nothing else is read) or a text: out.media draws it as itself, shape gives pieces for scatter and deformers, points feeds a particleField.',
    'Check audio reactivity before saving: get_preview_frame target studio with audio { kick: 1, bass: 0.8, compareQuiet: true }.',
    'expose, colorControl and midiCc become controls on the layer. Saving also picks the key settings as layer controls automatically.',
    'Colours are [r, g, b] with each 0..255. Settings outside their range are refused, with the node id.',
    'Units are metres; the sculpture sits around (0, 0.9, 0) within about 1.5 m. Keep strands x rows x sides under 300000 vertices.',
    'Flow: write_apparition_graph target studio → get_preview_frame target studio → patch → save_apparition_specter.',
    'Cinema Lighting, Exotic Materials & 3D Art Mediums (family "look"): areaLight (LTC softbox/strip/disc/tube into output.lights), physicalSky or lightingRig (DP presets into output.environment), materialLayer (glitter, diffraction, Marschner hair, living growth into output.materialA/B), hairFur (GPU shell fur into output.fur), artMedium (oil/ink/watercolor/cel/risograph/woodblock/stained-glass/claymation/cyanotype + painterly splats into output.artMedium), and opticalLens (halation, starburst, cat\'s-eye bokeh, SSSSS, HRC & NRC GI into output.opticalLens).',
    'A Stage layer holds up to 4 systems placed in one lit room: write_apparition_graph with stageInstances.',
  ];
  const families = Object.entries(FAMILY_LABELS).map(([id, label]) => ({ id, label }));
  const templates = GRAPH_TEMPLATES.map((t) => ({ id: t.id, label: t.label, description: t.description }));
  if (!family) {
    return {
      rules, families, templates,
      nodes: NODE_DEFS.map((d) => ({ type: d.type, family: d.family, label: d.label })),
      note: 'Pass family for every node of that family with its pins, outputs and settings.',
    };
  }
  const defs = NODE_DEFS.filter((d) => d.family === family);
  if (!defs.length) return null;
  return {
    rules, family,
    nodes: defs.map((d) => ({
      type: d.type, label: d.label, description: d.description,
      inputs: inputPins(d).map((p) => `${p.key}:${p.type}${p.multi ? '[]' : ''}`),
      outputs: d.outputs.map((p) => `${p.key}:${p.type}`),
      settings: d.params.map((p) => ({
        key: p.key, kind: p.kind, default: p.default,
        ...(p.min !== undefined ? { min: p.min } : {}), ...(p.max !== undefined ? { max: p.max } : {}),
        ...(p.options ? { options: p.options.map((o) => o.value) } : {}),
      })),
    })),
  };
}

const SHADERS = {
  isf: [
    'An ISF file: a JSON header in a comment, /*{ "DESCRIPTION": "…", "CATEGORIES": ["…"], "INPUTS": [ … ] }*/, then GLSL with void main().',
    'Inputs: { "NAME", "TYPE": float|bool|long|color|point2D|image, "DEFAULT", "MIN", "MAX" }. They arrive as uniforms with the same name.',
    'Built-ins: TIME, TIMEDELTA, RENDERSIZE, FRAMEINDEX, isf_FragNormCoord (0..1). Write gl_FragColor.',
    'Write GLSL ES 1.0 style. Avoid GLSL 4.5 keywords used as names (layout, sample, smooth, input, output, filter, active, common, partition) and Shadertoy\'s mainImage.',
    'The render core parses every shader itself; check_custom_code reports its verdict next to the GLSL compiler\'s, with line numbers in your code.',
    'Agents may not install strobing shaders: keep flashes under 3 per second.',
  ],
  threejs: [
    'A whole HTML page, or bare module code (it is wrapped, with THREE imported from "three").',
    'Size the renderer to the window and follow resize. Animate with requestAnimationFrame.',
    'Controls: window.shaderParams = { speed: 1, … } and window.shaderParamDefs = [{ name, label, type: number|boolean|color, min, max, default }], plain data only. Read window.shaderParams every frame.',
  ],
  p5: [
    'A whole HTML page with the p5 script tag (Ghost Arcade substitutes its own p5 1.11), or bare setup()/draw() code (it is wrapped).',
    'createCanvas(windowWidth, windowHeight) and windowResized(). Ghost Arcade adds glow, feedback and colour itself; spend the sketch on form, motion and memory.',
    'Controls: window.shaderParams and window.shaderParamDefs, as for three.js.',
  ],
  install: 'install_custom_code checks first and refuses failing code. Installed items appear in the media tray and list_media_library as "library:<id>".',
};

function mapBlocksSchema() {
  return {
    note: 'set_layer_source kind map-blocks: ref = a look (list_media_library kind=map-blocks) and/or params below. Numbers out of range are refused.',
    params: MAP_BLOCKS_PARAMS.map((p) => ({ key: p.key, label: p.label, min: p.min, max: p.max, ...(p.integer ? { integer: true } : {}) })),
    layout: MAP_BLOCKS_LAYOUTS.map((l) => l.value),
    behavior: MAP_BLOCKS_BEHAVIORS.map((b) => b.value),
    symmetry: MAP_BLOCKS_SYMMETRIES.map((s) => s.value),
    waveShape: MAP_BLOCKS_WAVE_SHAPES.map((w) => w.value),
  };
}

function groupsSchema() {
  const policy = get(mcpPolicy);
  return {
    groups: GROUP_IDS.map((g) => ({ id: g, on: policy.groups.includes(g), tools: TOOL_GROUPS[g] })),
    lockWhileLive: policy.lockWhileLive,
    liveNow: liveOutputActive(),
    structural: 'With the lock on and an output live, these are refused: create/delete/reorder layers, remapping (corners, mesh, mask, crop, fit), new content on a layer, adding/removing/reordering FX, signal routes, undo/redo, and putting Apparition systems or custom code on a layer. Opacity, values, clips and reading always work.',
  };
}

export async function getSchema(input: Record<string, unknown>): Promise<McpToolResult> {
  const domain = String(input.domain ?? '');
  switch (domain) {
    case 'layers': return ok(layersSchema());
    case 'effects': {
      const s = effectsSchema(typeof input.effectType === 'string' ? input.effectType : undefined);
      return s ? ok(s) : fail(`No effect "${input.effectType}".`);
    }
    case 'signals': {
      const s = signalsSchema(typeof input.layerId === 'string' ? input.layerId : undefined);
      return s ? ok(s) : fail(UNKNOWN_LAYER);
    }
    case 'apparition': {
      const s = apparitionSchema(typeof input.family === 'string' ? input.family : undefined);
      return s ? ok(s) : fail(`No family "${input.family}". Families: ${Object.keys(FAMILY_LABELS).join(', ')}.`);
    }
    case 'shaders': return ok(SHADERS);
    case 'map-blocks': return ok(mapBlocksSchema());
    case 'media': return ok({ kinds: ['video', 'image', 'shader', 'specter', 'map-blocks', 'threejs', 'p5', 'gpu'], note: 'list_media_library returns refs for set_layer_source.' });
    case 'groups': return ok(groupsSchema());
    case 'audio-lab': return audioLabSchema(typeof input.section === 'string' ? input.section : 'all');
    case 'ableton': return ok(abletonSchema());
    case 'vj': return ok(vjSchema());
    case 'timeline': return ok(timelineSchema());
    case 'interactive': return ok(interactiveSchema());
    case 'creative': return ok(creativeSchema());
    case 'hardware': return ok(hardwareSchema());
    case 'show-pad': return ok(showPadSchema());
    default: return fail(`domain must be one of ${DOMAINS.join(', ')}.`);
  }
}
