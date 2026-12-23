import { isInk } from '../forge/inkIds';
import { inkParams } from '../forge/ink';
import type { AudioMotion } from '../audio/audioMotion';
/**
 * A bundle and a layer's control values as the Forge scene description the
 * render core draws: camera, lights, fog, optics, the glass core (a matter
 * producer, like Molting Mill's) and the `apparition` producer carrying the
 * kernels and their packed params.
 */
import { CLOTH_FINISHES, apparitionControls, apparitionFinish, clothFabricOf } from '../forge/apparitionLook';
import { mercurialParams, SPECIES_OPTIONS } from '../forge/mercurial';
import { plankton, thermocline } from '../forge/pelagic';
import type { ParamControl } from '$lib/renderer/gpuShaderTypes';
import type { LiveEmitterSet } from '$lib/control/liveEmitters';
import { liveMatterFields } from '../forge/forgeMatter';
import { GOO_GROUP_ORDER, gooSettings, gooStageControls } from './gooControls';
import { DANCER_BARS_OPTIONS, DANCER_OPTIONS, DANCER_TEMPO_OPTIONS } from '../dancer/dancerField';
import { SIGNAL_SLOTS, bindSignals, restSignals, type SigRef } from './signals';
import { svgCreative3dMask, textCreative3dMask } from '../forge/creative3d';
import { MODEL3D_DEFORM_ORDER, model3dDeformAxisIndex } from '../model3d/model3dDeforms';
import { BODY_OPTIONS } from '../dancer/bodies';
import { GOO_NUMBERS, PARAM_SLOTS, POUR_SETTINGS, pourGroup, type PourKey, type ApparitionBundle, type ApparitionManifest, type LightDecl, type MeshMaterial, type Ref } from './schema';

/** The mirror room's Reflections controls, defaulting to what the system authored. */
function roomControls(m?: ApparitionManifest): ParamControl[] {
  const o = m?.stage.optics ?? {};
  const room = { mirrorFloor: ['water', 'mirror'] };
  return [
    { kind: 'select', key: 'mirrorFloor', group: 'Reflections', label: 'Floor', default: o.mirrorFloor ?? 'water',
      options: [{ value: 'off', label: 'Off' }, { value: 'mirror', label: 'Flat mirror' }, { value: 'water', label: 'Water' }] },
    { kind: 'slider', key: 'mirrorLow', group: 'Reflections', label: 'Floor height', min: -5, max: 0, step: 0.01, default: o.mirrorLow ?? -0.65, showWhen: room },
    { kind: 'slider', key: 'mirrorWaves', group: 'Reflections', label: 'Ripple strength', min: 0, max: 2, step: 0.01, default: o.mirrorWaves ?? 0.85, showWhen: { mirrorFloor: ['water'] } },
    { kind: 'toggle', key: 'mirrorCeiling', group: 'Reflections', label: 'Ceiling mirror', default: o.mirrorCeiling ?? true },
    { kind: 'slider', key: 'mirrorHigh', group: 'Reflections', label: 'Ceiling height', min: 3.5, max: 12, step: 0.01, default: o.mirrorHigh ?? 4.35, showWhen: { mirrorCeiling: true } },
    // Repeats only happen between two mirrors.
    { kind: 'slider', key: 'mirrorOrders', group: 'Reflections', label: 'Reflections per side', min: 1, max: 4, step: 1, default: o.mirrorOrders ?? 2, showWhen: { ...room, mirrorCeiling: true } },
  ];
}
const FABRICS = ['felt', 'corduroy', 'leather', 'denim'];
/** Weave patterns the Weave size slider scales. */
const WEAVES = [...FABRICS, 'plain', 'satin'];
const ROOM_KEYS = roomControls().map((c) => c.key);

function hasMirrorRoom(m: ApparitionManifest) {
  return m.stage.optics?.mirrorRoom && !m.controls.some(c => ROOM_KEYS.includes(c.key));
}

/** Systems drawn only from meshes and stage surfaces: their empty background
 *  is known from depth, so it can take a colour or be cut out. */
function ownsBackground(m: ApparitionManifest) {
  const s = m.stage;
  return m.meshes.length > 0 && !m.glass && !s.goo && !s.matter && !s.field && !s.particles && !s.pelagic && !s.school
    && !m.controls.some(c => c.key === 'background' || c.key === 'backgroundColor');
}

const BACKGROUND_OPTIONS = [{ value: 'scene', label: 'Scene' }, { value: 'color', label: 'Colour' }, { value: 'none', label: 'None (see-through)' }];

/** The stage controls every Apparition system gets after its own. */
export function stageControls(manifest: ApparitionManifest): ParamControl[] {
  const c = manifest.stage.camera ?? {};
  const group = 'Camera';
  const flight = manifest.stage.pelagic?.passage === 1 && !manifest.stage.camera;
  const lensDefault = (key: string, fallback: number) => {
    const val = manifest.stage.pelagic?.[key];
    return flight && typeof val === 'number' ? val : fallback;
  };
  const controls: ParamControl[] = [
    // Goo first: its look, shape, motion, background and centre object.
    ...gooStageControls(manifest.stage.goo, new Set(manifest.controls.map(c => c.key))),
    { kind: 'slider', group, key: 'orbit', label: 'Orbit', min: -3.14, max: 3.14, step: 0.01, default: c.orbit ?? 0.2 },
    { kind: 'slider', group, key: 'lens', label: 'Lens', min: 18, max: 120, step: 1, default: c.lens ?? (flight ? lensDefault('lens', 26) : 50) },
    { kind: 'slider', group, key: 'focus', label: 'Focus (m)', min: 0.5, max: flight ? 25 : 12, step: 0.01, default: c.focus ?? (typeof c.distance === 'number' ? c.distance : undefined) ?? (flight ? lensDefault('focus', 7.5) : 3.2) },
    { kind: 'slider', group, key: 'aperture', label: 'Aperture (f-stop)', min: 0.7, max: 16, step: 0.1, default: c.fStop ?? (flight ? lensDefault('iris', 2.4) : 4) },
    { kind: 'slider', group, key: 'cameraRoll', label: 'Camera roll (°)', min: -360, max: 360, step: 0.1, default: lensDefault('cameraRoll', 0) },
    { kind: 'slider', group: 'Lighting', key: 'haze', label: 'Haze', min: 0, max: 0.15, step: 0.001, default: manifest.stage.fog?.density ?? 0.01 },
    { kind: 'slider', group, key: 'bloom', label: 'Bloom', min: 0, max: 0.6, step: 0.01, default: manifest.stage.optics?.bloom ?? 0.03 },
    { kind: 'slider', group, key: 'exposure', label: 'Exposure', min: 0.1, max: 3, step: 0.01, default: manifest.stage.optics?.exposure ?? 1 },
  ];
  if (hasMirrorRoom(manifest)) controls.push(...roomControls(manifest));
  const menu = apparitionControls.find(c => c.key === 'finish');
  // Every mesh's surface: as designed, or any engine finish at an amount.
  if (menu?.kind === 'select') manifest.meshes.forEach((_, i) => {
    const key = 'meshFinish' + i;
    if (manifest.controls.some(c => c.key === key)) return;
    const which = manifest.meshes.length > 1 ? ' ' + String.fromCharCode(65 + i) : '';
    const patterned = menu.options.map(o => String(o.value)).filter(v => v !== 'polished');
    controls.push({ ...menu, key, label: 'Finish' + which, default: 'authored',
      options: [{ value: 'authored', label: 'As designed' }, { value: 'mirror', label: 'Mirror' }, ...menu.options] });
    const authored = manifest.meshes[i].material.finish;
    const fabric = typeof authored === 'string' ? authored : authored?.microPattern;
    const authoredCloth = typeof authored === 'string' ? !!clothFabricOf(authored) : Number(authored?.cloth ?? 0) > 0;
    const weaves = [...FABRICS, ...CLOTH_FINISHES.filter(f => f !== 'cloth-velvet')];
    const showFabrics = (fabric && FABRICS.includes(fabric)) || authoredCloth ? ['authored', ...weaves] : weaves;
    if (!manifest.controls.some(c => c.key === 'meshWeave' + i)) controls.push({
      kind: 'slider', group: menu.group, key: 'meshWeave' + i, label: 'Weave size' + which,
      min: 0.25, max: 4, step: 0.01, default: 1, showWhen: { [key]: showFabrics },
    });
    // The cloth model's adjustments, over the chosen fabric (1 = as made).
    const showCloth = { [key]: authoredCloth ? ['authored', ...CLOTH_FINISHES] : CLOTH_FINISHES };
    const clothSliders: Array<[string, string, number, number]> = [
      ['meshSheen', 'Sheen', 0, 2], ['meshSheenSoftness', 'Sheen softness', 0.25, 2],
      ['meshLightThrough', 'Light through', 0, 3], ['meshFuzz', 'Fuzz', 0, 2],
    ];
    for (const [base, label, min, max] of clothSliders) {
      if (!manifest.controls.some(c => c.key === base + i)) controls.push({
        kind: 'slider', group: menu.group, key: base + i, label: label + which, min, max, step: 0.01, default: 1, showWhen: showCloth,
      });
    }
    if (!manifest.controls.some(c => c.key === 'meshSheenColor' + i)) controls.push({
      kind: 'color', group: menu.group, key: 'meshSheenColor' + i, label: 'Sheen color' + which, default: [255, 255, 255], showWhen: showCloth,
    });
    if (!manifest.controls.some(c => c.key === 'meshFinishAmount' + i)) controls.push({
      kind: 'slider', group: menu.group, key: 'meshFinishAmount' + i, label: 'Finish amount' + which, min: 0, max: 1, step: 0.01,
      default: typeof manifest.meshes[i].material.finishAmount === 'number' ? manifest.meshes[i].material.finishAmount as number : 0.65,
      showWhen: { [key]: patterned },
    });
  });
  if (ownsBackground(manifest)) {
    const o = manifest.stage.optics;
    controls.push({ kind: 'select', group: 'Background', key: 'background', label: 'Background', default: o?.background ?? 'scene', options: BACKGROUND_OPTIONS });
    controls.push({ kind: 'color', group: 'Background', key: 'backgroundColor', label: 'Colour', default: o?.backgroundColor ?? [12, 14, 20], showWhen: { background: 'color' } });
  }
  // A particle field's background: a colour under it, faded to nothing to
  // let the layers below show through (glow fades by its brightness).
  const fieldBg = fieldBackground(manifest);
  if (fieldBg) {
    controls.push(
      { kind: 'color', group: 'Background', key: 'background', label: 'Colour', default: fieldBg.color },
      { kind: 'slider', group: 'Background', key: 'backgroundFill', label: 'Fill', min: 0, max: 1, step: 0.01, default: fieldBg.fill },
    );
  }
  // A particle field born from a picture: which layer's frame.
  const start = (manifest.stage.field as { start?: { shape?: string } } | undefined)?.start;
  if (start?.shape === 'picture') {
    controls.push({ kind: 'layer', group: 'Particles', key: 'fieldPicture', label: 'Picture layer', layerTypes: PICTURE_LAYER_TYPES, none: 'None', default: '' } as ParamControl);
  }
  // A particle field a dancer drives: which loop, its tempo and where it stands.
  controls.push(...dancerControls(manifest));
  const m = manifest.stage.matter;
  if (m?.flow) {
    // These are scene uniforms, so they cost no kernel slots. Respect pinned controls.
    const free = (key: string) => !manifest.controls.some(c => c.key === 'flow_' + key);
    if (free('style')) controls.push({
      kind: 'select', group: 'Emitter', key: 'flow_style', label: 'Liquid finish', default: m.style ?? 'ink',
      options: [
        { value: 'ink', label: 'Gloss' }, { value: 'mercury', label: 'Mirror mercury' },
        { value: 'water', label: 'Water' }, { value: 'lava', label: 'Lava' }, { value: 'chocolate', label: 'Glaze' },
      ],
    });
    if (free('pad') && free('nozzleX') && free('nozzleZ') && typeof m.flow.nozzleX !== 'string' && typeof m.flow.nozzleZ !== 'string') {
      controls.push({ kind: 'pad', group: 'Emitter', key: 'flow_pad', label: 'Emitter from above', x: 'flow_nozzleX', y: 'flow_nozzleZ', min: -0.8, max: 0.8 });
    }
    for (const [key, label, min, max, def] of POUR_SETTINGS) {
      if (key === 'bFlow' || key === 'cFlow') {
        const prefix = key === 'bFlow' ? 'b' : 'c';
        const x = prefix === 'b' ? 'bX' : 'cX';
        const z = prefix === 'b' ? 'bZ' : 'cZ';
        if (free(prefix+'Pad') && free(x) && free(z) && typeof m.flow[x] !== 'string' && typeof m.flow[z] !== 'string') {
          controls.push({ kind: 'pad', group: pourGroup(key), key: 'flow_'+prefix+'Pad', label: 'Position from above', x: 'flow_'+x, y: 'flow_'+z, min: -0.8, max: 0.8 });
        }
      }
      const v = m.flow[key] ?? def;
      if (typeof v === 'number' && free(key)) controls.push({
        kind: 'slider', group: pourGroup(key),
        key: 'flow_' + key, label, min, max, default: v, step: key.endsWith('Radius') ? 0.0005 : 0.01,
      });
    }
    for (const [key, label, min, max] of [['pour', 'Master pour', 0, 3], ['viscosity', 'Viscosity', 0.1, 6]] as const) {
      const v = m[key] ?? 1;
      if (typeof v === 'number' && free(key)) controls.push({ kind: 'slider', group: 'Emitter', key: 'flow_' + key, label, min, max, default: v, step: 0.01 });
    }
    for (const [key, label] of [['stageCollision', 'Stage collisions'], ['liquidSurface', 'Volume surface: wet trails, foam, spray']] as const) {
      if (free(key)) controls.push({ kind: 'toggle', group: 'Emitter', key: 'flow_' + key, label, default: m[key] !== false });
    }
  }
  return flight ? controls.filter(c => c.key !== 'orbit') : controls;
}

/** The Dancer node's settings on the layer (world placement, metres), defaulting to the node's. */
function dancerControls(manifest: ApparitionManifest): ParamControl[] {
  const d = (manifest.stage.field as { dancer?: Record<string, unknown> } | undefined)?.dancer;
  if (!d) return [];
  const group = 'Dancer';
  const opts = (pairs: Array<[string, string]>) => pairs.map(([value, label]) => ({ value, label }));
  const n = (v: unknown, fb: number) => (Number.isFinite(Number(v)) ? Number(v) : fb);
  return [
    { kind: 'select', group, key: 'dancer', label: 'Dancer', default: String(d.dancer ?? DANCER_OPTIONS[0][0]), options: opts(DANCER_OPTIONS) },
    { kind: 'select', group, key: 'dancerBody', label: 'Body', default: typeof d.body === 'string' ? d.body : 'auto', options: opts(BODY_OPTIONS) },
    { kind: 'select', group, key: 'dancerTempo', label: 'Tempo', default: d.tempo === 'free' ? 'free' : 'beat', options: opts(DANCER_TEMPO_OPTIONS) },
    { kind: 'select', group, key: 'dancerBars', label: 'Loop length', default: String(n(d.bars, 0)), options: opts(DANCER_BARS_OPTIONS), showWhen: { dancerTempo: 'beat' } },
    { kind: 'slider', group, key: 'dancerSpeed', label: 'Speed', min: 0.1, max: 3, step: 0.01, default: n(d.speed, 1), showWhen: { dancerTempo: 'free' } },
    { kind: 'slider', group, key: 'dancerSize', label: 'Height (m)', min: 0.3, max: 8, step: 0.01, default: n(d.size, 1.75) },
    { kind: 'slider', group, key: 'dancerX', label: 'Position X (m)', min: -4, max: 4, step: 0.01, default: n(d.x, 0) },
    { kind: 'slider', group, key: 'dancerY', label: 'Floor (m)', min: -2, max: 4, step: 0.01, default: n(d.y, 0) },
    { kind: 'slider', group, key: 'dancerFacing', label: 'Facing (°)', min: -180, max: 180, step: 1, default: n(d.facing, 0) },
    { kind: 'toggle', group, key: 'dancerMirror', label: 'Mirror', default: d.mirror === true },
  ];
}

/** The field's dancer as the layer set it (dancer/dancerField.ts reads it each frame). */
function layerDancer(d: Record<string, unknown>, value: (key: string) => unknown, values: Record<string, unknown>): Record<string, unknown> {
  const pick = (key: string, fb: unknown) => value(key) ?? fb;
  const dancer = pick('dancer', d.dancer);
  return {
    ...d,
    dancer,
    ...(dancer === 'imported' && values.dancerMotion ? { motion: values.dancerMotion } : {}),
    body: pick('dancerBody', d.body),
    tempo: pick('dancerTempo', d.tempo),
    bars: Number(pick('dancerBars', d.bars)),
    speed: pick('dancerSpeed', d.speed),
    size: pick('dancerSize', d.size),
    x: pick('dancerX', d.x),
    y: pick('dancerY', d.y),
    facing: pick('dancerFacing', d.facing),
    mirror: pick('dancerMirror', d.mirror),
    place: 'world',
  };
}

/** A particle field's background, as its hub set it (sRGB colour, fill 0..1). */
function fieldBackground(manifest: ApparitionManifest): { color: [number, number, number]; fill: number } | null {
  const f = manifest.stage.field as { background?: { color?: unknown; fill?: unknown } } | undefined;
  if (!f) return null;
  const c = Array.isArray(f.background?.color) ? f.background!.color as number[] : [4, 4, 6];
  const fill = Number(f.background?.fill);
  return { color: [0, 1, 2].map((i) => Math.max(0, Math.min(255, Number(c[i]) || 0))) as [number, number, number], fill: Number.isFinite(fill) ? Math.max(0, Math.min(1, fill)) : 1 };
}

/** Layers whose frame a particle field can be born from. */
const PICTURE_LAYER_TYPES = ['media', 'gpu', 'text', 'svg', 'color', 'lines', 'splat', 'model3d', 'screen', 'pixel-fx', 'apparition', 'arcade', 'map-blocks', 'interactive', 'lightpainting', 'adv-lightpaint'];

export function allControls(manifest: ApparitionManifest): ParamControl[] {
  if (manifest.stage.inkPlate) return [...manifest.controls];
  const all = [...manifest.controls, ...stageControls(manifest)];
  if (!manifest.stage.goo) return all;
  // The Goo's sections mix kernel and scene controls: menus first, then colors, then sliders.
  // (Display order only: kernel slots are packed from manifest.controls.)
  const rank = (c: ParamControl) => (c.group?.startsWith('Goo') || c.group === 'Balls' || c.group === 'Background' || c.group === 'Center object')
    ? c.kind === 'select' ? 0 : c.kind === 'color' ? 1 : 2 : 0;
  const firstOfGroup = new Map<string, number>();
  all.forEach((c, i) => { if (!firstOfGroup.has(c.group ?? '')) firstOfGroup.set(c.group ?? '', i); });
  // The Goo's sections in their own order, where the first of them falls.
  const gooAt = Math.min(...GOO_GROUP_ORDER.map((g) => firstOfGroup.get(g) ?? Infinity));
  GOO_GROUP_ORDER.forEach((g, k) => { if (firstOfGroup.has(g)) firstOfGroup.set(g, gooAt + k / 100); });
  return all.map((c, i) => ({ c, i }))
    .sort((a, b) => firstOfGroup.get(a.c.group ?? '')! - firstOfGroup.get(b.c.group ?? '')! || rank(a.c) - rank(b.c) || a.i - b.i)
    .map(({ c }) => c);
}

const srgbToLinear = (c: number) => Math.pow(Math.min(255, Math.max(0, c)) / 255, 2.2);

/** One control's value, clamped and typed: numbers, booleans, select values, linear colors. */
function controlValue(control: ParamControl, raw: unknown): number | boolean | string | number[] {
  switch (control.kind) {
    case 'slider': {
      const n = Number(raw ?? control.default);
      return Number.isFinite(n) ? Math.min(control.max, Math.max(control.min, n)) : control.default;
    }
    case 'toggle':
      return raw === undefined ? control.default : raw === true || raw === 1 || raw === 'true';
    case 'select':
      return control.options.some((o) => o.value === raw) ? String(raw) : control.default;
    case 'color': {
      const src = Array.isArray(raw) && raw.length >= 3 ? raw : control.default;
      return [0, 1, 2].map((i) => srgbToLinear(Number.isFinite(Number(src[i])) ? Number(src[i]) : control.default[i]));
    }
    default:
      return Number(raw) || 0;
  }
}

/** Where a media form's source lives: a project layer, looked up by its name or id (the app sets this). */
export interface ResolvedMedia {
  id: string;
  sourceId?: string;
  diagonal?: number;
  path?: string;
  svg?: unknown;
}
let resolveMedia: ((source: string, kind: string) => ResolvedMedia | null) | null = null;
export function setMediaResolver(fn: typeof resolveMedia) {
  resolveMedia = fn;
}

/** The 16 vec4 kernel slots: slider/toggle/select in x, colors in xyz. */
export function packParams(manifest: ApparitionManifest, values: Record<string, unknown>): Array<number | number[]> {
  const out: Array<number | number[]> = [];
  for (const control of manifest.controls.slice(0, PARAM_SLOTS)) {
    const v = controlValue(control, values[control.key]);
    if (control.kind === 'select') out.push(Math.max(0, control.options.findIndex((o) => o.value === v)));
    else if (control.kind === 'color') out.push(v as number[]);
    else out.push(typeof v === 'boolean' ? (v ? 1 : 0) : Number(v));
  }
  return out;
}

/** `live`: fingers on the Touch Stage, read by kernels as u.conduct (x, y, 0, pressure). */
export function apparitionParams(bundle: ApparitionBundle, values?: Record<string, unknown> | null, live?: LiveEmitterSet | null, motion?: AudioMotion | null, signals?: ArrayLike<number> | null): { forge: Record<string, unknown> } {
  // The signal bus: every `{ $sig }` binding takes this frame's value (or the slot's rest value).
  const slots = bundle.manifest.signals;
  const sigValues = slots?.length ? (signals ?? restSignals(slots)) : null;
  const manifest = sigValues ? bindSignals(bundle.manifest, sigValues) : bundle.manifest;
  const p = values ?? {};
  const controls = allControls(manifest);
  const value = (key: string) => {
    const control = controls.find((c) => c.key === key);
    return control ? controlValue(control, p[key]) : undefined;
  };
  // A field's value: a literal, or `$key` for a control's.
  function resolve<T>(v: Ref<T> | undefined, fallback: T): T {
    if (typeof v === 'string' && v.startsWith('$')) {
      const r = value(v.slice(1));
      return (r === undefined ? fallback : r) as T;
    }
    return v === undefined ? fallback : (v as T);
  }
  const num = (v: Ref<number> | SigRef | undefined, fallback: number) => {
    const r = Number(resolve<unknown>(v, fallback));
    return Number.isFinite(r) ? r : fallback;
  };
  const n = (key: string, fallback: number) => {
    const r = Number(value(key));
    return Number.isFinite(r) ? r : fallback;
  };

  // Resolve exposed hair controls after applying the signal bus. The
  // native solver needs this frame's values even when the mesh is unchanged.
  const coat = manifest.stage.fur;
  const fur = coat && Object.fromEntries(Object.entries(coat).map(([key, v]) =>
    [key, typeof v === 'string' && v.startsWith('$') ? value(v.slice(1)) : v]));
  const cam = manifest.stage.camera ?? {};
  const target = (cam.target ?? [0, 0.85, 0]).map((x, i) => num(x, [0, 0.85, 0][i])) as [number, number, number];
  const orbit = n('orbit', cam.orbit ?? 0.2);
  const distance = num(cam.distance, 3.3);
  const height = num(cam.height, 0.25);
  const camMotion = { orbit: num(cam.orbitSpeed, 0), dolly: num(cam.dolly, 0), drift: num(cam.drift, 0) };
  const hasCamMotion = Boolean(camMotion.orbit || camMotion.dolly || camMotion.drift);
  const camera = {
    roll: n('cameraRoll', cam.roll ?? 0),
    position: [target[0] + distance * Math.sin(orbit), target[1] + height, target[2] + distance * Math.cos(orbit)],
    target,
    focalLength: n('lens', cam.lens ?? 50),
    ...(cam.sensorWidth !== undefined ? { sensorWidth: cam.sensorWidth } : {}),
    focusDistance: n('focus', cam.focus ?? distance),
    fStop: n('aperture', cam.fStop ?? 4),
    ...(hasCamMotion ? { motion: { orbit: camMotion.orbit, dolly: camMotion.dolly, period: cam.dollyPeriod ?? 24, drift: camMotion.drift } } : {}),
  };
  const spot = (l: LightDecl) => {
    const angle = l.angle ?? 0.47;
    return {
      position: l.position,
      target: l.target ?? target,
      color: l.color ?? [1, 1, 1],
      intensity: Math.max(0, num(l.intensity, 1000)),
      angle,
      innerAngle: angle * 0.47,
      softness: l.softness ?? 1.4,
      shadow: l.shadow ?? true,
      ...(l.gobo && l.gobo > 0 ? { gobo: l.gobo, goboScale: l.goboScale ?? 2.4 } : {}),
      ...(l.kelvin !== undefined ? { kelvin: l.kelvin } : {}),
      ...(l.gel ? { gel: l.gel } : {}),
      ...(l.iesProfile ? { iesProfile: l.iesProfile } : {}),
      ...(l.frost !== undefined ? { frost: l.frost } : {}),
      ...(l.iris !== undefined ? { iris: l.iris } : {}),
      ...(l.barnDoors ? { barnDoors: l.barnDoors } : {}),
      ...(l.procGobo ? { procGobo: l.procGobo } : {}),
      ...(l.goboSpeed !== undefined ? { goboSpeed: l.goboSpeed } : {}),
      ...(l.goboBlur !== undefined ? { goboBlur: l.goboBlur } : {}),
      ...(l.goboAmount !== undefined ? { goboAmount: l.goboAmount } : {}),
    };
  };
  const lights = (manifest.stage.lights?.length ? manifest.stage.lights : [
    { position: [-2, 3.9, 1.4] as [number, number, number], color: [1, 0.94, 0.83] as [number, number, number], intensity: 1100 },
    { position: [1.8, 2.6, -2.3] as [number, number, number], color: [0.64, 0.81, 1] as [number, number, number], intensity: 1500 },
  ]).map(spot);

  const linearToSrgb255 = (rgb: unknown): [number, number, number] => {
    if (!Array.isArray(rgb) || rgb.length < 3) return [255, 255, 255];
    return [0, 1, 2].map((i) => Math.round(Math.pow(Math.min(1, Math.max(0, Number(rgb[i]) || 0)), 1 / 2.2) * 255)) as [number, number, number];
  };
  // Picture effects, with this frame's signals for custom fx code.
  function postOf() {
    const postDecl = manifest.stage.post;
    return postDecl ? {
      passes: postDecl.passes.map((pass) => ({
        kind: pass.kind, params: pass.params.map((v) => num(v as Ref<number>, 0)), mix: num(pass.mix as Ref<number> | undefined, 1), ...(pass.code ? { code: pass.code } : {}),
      })),
      ...(postDecl.picture ? { picture: postDecl.picture } : {}),
      ...(sigValues ? { signals: Array.from({ length: Math.min(SIGNAL_SLOTS, slots!.length) }, (_, i) => Math.round(Number(sigValues[i]) * 1e5) / 1e5) } : {}),
    } : undefined;
  }
  const plate = manifest.stage.inkPlate;
  let inkBackdropPlate: Record<string, unknown> | undefined;
  if (plate && typeof plate.sceneId === 'string' && isInk(plate.sceneId)) {
    const settings = Object.fromEntries(Object.entries(plate).map(([key, v]) => {
      const x = resolve<unknown>(v, 0);
      return [key, Array.isArray(x) ? linearToSrgb255(x) : x];
    }));
    const ink = inkParams(plate.sceneId, settings, plate.music ? motion ?? null : null);
    const has3dBranches = Boolean(
      manifest.meshes.length > 0 ||
      manifest.glass ||
      manifest.stage.lenses?.length ||
      manifest.stage.matter ||
      manifest.stage.field ||
      manifest.stage.particles ||
      manifest.stage.goo ||
      manifest.stage.pelagic ||
      manifest.stage.school ||
      manifest.stage.cloth?.length ||
      manifest.stage.surfaces?.length ||
      manifest.stage.media?.length,
    );
    if (!has3dBranches) {
      // Standalone Ink World: keep exact existing fast path + 2D Post FX.
      const post = postOf();
      return post ? { forge: { ...ink.forge, post } } : ink;
    }
    inkBackdropPlate = ink.forge.inkPlate as Record<string, unknown>;
  }
  // The finish object passes through; a preset name (older bundles) is converted here.
  const finishOf = (mat?: MeshMaterial): Record<string, unknown> => {
    if (mat?.finish && typeof mat.finish === 'object') return { ...mat.finish };
    if (!mat?.finish || mat.finish === 'polished') return {};
    const coating = mat.coatingColor ? linearToSrgb255(resolve<unknown>(mat.coatingColor, [1, 1, 1])) : [255, 255, 255];
    return apparitionFinish({
      finish: mat.finish,
      finishAmount: num(mat.finishAmount, 0.65),
      coatingColor: coating,
      lightReach: num(mat.lightReach, 0.5),
    }) ?? {};
  };

  const producers: Record<string, unknown>[] = [];
  // Goo's background: a sweep or nothing leaves the floor out; nothing cuts the layer out.
  const goo = manifest.stage.goo ? gooSettings(manifest.stage.goo, { resolve, layer: (key) => value(key) }) : undefined;
  const floorShown = !goo || goo.background === 'stage';
  const g = manifest.glass;
  const matter = manifest.stage.matter;
  if (g && resolve<unknown>(g.enabled, true) !== false) {
    const core = String(resolve<unknown>(g.core, 'lattice'));
    producers.push({
      kind: 'matter', preset: 'gyroid-glass', backdrop: g.backdrop ?? 'black',
      millGrid: g.detail === 'live' ? 96 : g.detail === 'full' ? 144 : 128,
      millCore: core === 'still' ? 0 : core === 'blobs' ? 2 : core === 'fold' ? 3 : 1,
      rotation: num(g.rotation, 0.4), evolution: num(g.evolution, 0.6), morphSpeed: num(manifest.motion.speed, 1),
      ior: num(g.ior, 1.49), dispersion: num(g.dispersion, 0.016), frost: num(g.frost, 0.035),
    });
  }
  if (matter && (!producers.length || matter.flow)) {
    const flow = matter.flow;
    const read = (key: string, v: Ref<number> | undefined, def: number) =>
      typeof v === 'string' || !flow || manifest.controls.some(c => c.key === 'flow_' + key)
        ? num(v, def) : n('flow_' + key, v ?? def);
    const pour = read('pour', matter.pour, 1);
    const f = Object.fromEntries(POUR_SETTINGS.map(([key, , , , def]) =>
      [key, read(key, flow?.[key], def)])) as Record<PourKey, number>;
    const tint = matter.tint ? resolve<unknown>(matter.tint, [1, 1, 1]) : undefined;
    const liquidColour = matter.liquidColour ? resolve<unknown>(matter.liquidColour, [0.95, 0.72, 0.25]) : undefined;
    producers.unshift({
      kind: 'matter',
      preset: matter.preset,
      ...(matter.material ? { material: matter.material } : {}),
      ...(matter.style ? { style: matter.style } : {}),
      viscosity: read('viscosity', matter.viscosity, 1), pour,
      ...(flow ? {
        style: value('flow_style') ?? matter.style ?? 'ink',
        primaryFlow: f.primaryFlow, wetness: f.wetness, drySeconds: f.drySeconds, foam: f.foam, spray: f.spray, drips: f.drips,
        auxiliaries: [
          { flow: f.bFlow, radius: f.bRadius, nozzle: [f.bX, f.bY, f.bZ], jet: [f.bJetX, f.bJetY, f.bJetZ] },
          { flow: f.cFlow, radius: f.cRadius, nozzle: [f.cX, f.cY, f.cZ], jet: [f.cJetX, f.cJetY, f.cJetZ] },
        ],
        nozzle: [f.nozzleX, f.nozzleY, f.nozzleZ], jet: [f.jetX, f.jetY, f.jetZ],
        gravity: [f.gravityX, f.gravityY, f.gravityZ], jetRadius: f.jetRadius, sheet: f.sheet,
        simSpeed: f.simSpeed, adhesion: f.adhesion, cohesion: f.cohesion, swirl: f.swirl,
        turbulence: f.turbulence, impulse: f.impulse,
        stageCollision: value('flow_stageCollision') ?? matter.stageCollision ?? true,
        liquidSurface: value('flow_liquidSurface') ?? matter.liquidSurface ?? false,
        ...liveMatterFields(live, pour),
      } : {}),
      morphSpeed: num(matter.morphSpeed, num(manifest.motion.speed, 1)),
      ...(matter.ior !== undefined ? { ior: num(matter.ior, 1.5) } : {}),
      ...(matter.dispersion !== undefined ? { dispersion: num(matter.dispersion, 0.02) } : {}),
      ...(matter.frost !== undefined ? { frost: num(matter.frost, 0.02) } : {}),
      ...(matter.size !== undefined ? { size: num(matter.size, 1) } : {}),
      ...(matter.deform !== undefined ? { deform: num(matter.deform, 0) } : {}),
      ...(matter.goo !== undefined ? { goo: num(matter.goo, 1) } : {}),
      ...(matter.twist !== undefined ? { twist: num(matter.twist, 1) } : {}),
      ...(matter.clarity !== undefined ? { clarity: num(matter.clarity, 0) } : {}),
      ...(tint ? { tint, tintAmount: num(matter.tintAmount, 0.45) } : {}),
      ...(liquidColour ? { liquidColour } : {}),
      ...(matter.backdrop && matter.backdrop !== 'room' ? { backdrop: matter.backdrop } : {}),
      ...(matter.floor !== undefined ? { floor: matter.floor } : {}),
    });
  }
  if (manifest.stage.lenses?.length) {
    const lensMatrix = (pos: [number, number, number], turnDeg: number, pitchDeg: number, rollDeg: number, sc: number): number[] => {
      const r = (d: number) => (d * Math.PI) / 180;
      const [sy, cy] = [Math.sin(r(turnDeg)), Math.cos(r(turnDeg))];
      const [sx, cx] = [Math.sin(r(pitchDeg)), Math.cos(r(pitchDeg))];
      const [sz, cz] = [Math.sin(r(rollDeg)), Math.cos(r(rollDeg))];
      // R = R_y(turn) * R_x(pitch) * R_z(roll), column-major 4x4 with uniform scale and translation.
      const m00 = cy * cz + sy * sx * sz;
      const m10 = cx * sz;
      const m20 = -sy * cz + cy * sx * sz;
      const m01 = -cy * sz + sy * sx * cz;
      const m11 = cx * cz;
      const m21 = sy * sz + cy * sx * cz;
      const m02 = sy * cx;
      const m12 = -sx;
      const m22 = cy * cx;
      return [
        m00 * sc, m10 * sc, m20 * sc, 0,
        m01 * sc, m11 * sc, m21 * sc, 0,
        m02 * sc, m12 * sc, m22 * sc, 0,
        pos[0], pos[1], pos[2], 1,
      ];
    };
    manifest.stage.lenses.slice(0, 7).forEach((lens, idx) => {
      const pos: [number, number, number] = lens.position
        ? [num(lens.position[0], 0), num(lens.position[1], 0), num(lens.position[2], 0)]
        : [0, 0, 0];
      const turn = num(lens.turn, 0);
      const pitch = num(lens.pitch, 0);
      const roll = num(lens.roll, 0);
      const scale = Math.max(0.15, Math.min(4, num(lens.scale, 1)));
      const tint = lens.tint ? resolve<unknown>(lens.tint, [1, 1, 1]) : undefined;
      producers.push({
        kind: 'matter',
        preset: 'gyroid-glass',
        stageCore: `${manifest.id}#lens-${idx}`,
        crownRadius: num(lens.radius, 0.56),
        lensStyle: lens.style ?? 'biconvex',
        lensThickness: num(lens.thickness, 1.0),
        lensWarp: num(lens.warp, 0.0),
        lensWarpFreq: num(lens.warpFreq, 2.2),
        lensWarpSpeed: num(lens.warpSpeed, 0.55),
        lensErode: num(lens.erode, 0.0),
        lensSpin: num(lens.spin, 0.0),
        twist: num(lens.twist, 1.2),
        goo: num(lens.goo, 1.0),
        drift: num(lens.drift, 1.0),
        ior: num(lens.ior, 1.54),
        dispersion: num(lens.dispersion, 0.032),
        frost: num(lens.frost, 0.02),
        ...(tint ? { tint, tintAmount: num(lens.tintAmount, 0.16) } : {}),
        backdrop: lens.backdrop ?? 'black',
        morphSpeed: num(manifest.motion.speed, 1),
        place: {
          position: pos,
          rotationY: turn,
          scale,
          matrix: lensMatrix(pos, turn, pitch, roll, scale),
        },
      });
    });
  }
  if (manifest.meshes.length) producers.push({
    kind: 'apparition',
    id: manifest.id,
    mesh: bundle.mesh,
    field: bundle.field,
    meshes: manifest.meshes.map((m, i) => {
      const key = 'meshFinish' + i;
      const finish = manifest.controls.some(c => c.key === key) ? undefined : value(key);
      const amount = value('meshFinishAmount' + i);
      const surface: Record<string, unknown> = finish === 'mirror'
        ? { metallic: 1, roughness: 0.025, albedo: [0.95, 0.97, 1] }
        : finishOf(typeof finish === 'string' && finish !== 'authored'
          ? { ...m.material, finish, ...(typeof amount === 'number' ? { finishAmount: amount } : {}) } : m.material);
      if (WEAVES.includes(String(surface.microPattern))) {
        surface.microScale = Number(surface.microScale ?? 16) / Math.max(0.25, n('meshWeave' + i, 1));
      }
      if (Number(surface.cloth) > 0) {
        const unit = (v: number) => Math.min(1, Math.max(0, v));
        surface.cloth = Math.min(1, Math.max(0.001, Number(surface.cloth) * n('meshSheen' + i, 1)));
        surface.sheenRoughness = Math.min(1, Math.max(0.07, Number(surface.sheenRoughness ?? 0.6) * n('meshSheenSoftness' + i, 1)));
        surface.translucency = unit(Number(surface.translucency ?? 0) * n('meshLightThrough' + i, 1));
        surface.fuzz = unit(Number(surface.fuzz ?? 0) * n('meshFuzz' + i, 1));
        // White leaves the fibres a lighter tone of the base color.
        const tint = value('meshSheenColor' + i);
        if (Array.isArray(tint) && tint.some((c) => Number(c) < 0.99)) surface.sheenColor = tint.map((c) => Math.min(1, Math.max(0, Number(c))));
      }
      let count = m.maxStrips;
      if (typeof m.count === 'number') count = m.count;
      else if (typeof m.count === 'string') {
        const v = value(m.count);
        count = typeof v === 'boolean' ? (v ? m.maxStrips : 0) : Math.round(Number(v) || 0);
      }
      return {
        kind: m.kind, strips: m.maxStrips, steps: m.steps, lanes: m.lanes,
        count: Math.min(m.maxStrips, Math.max(0, count)),
        shadow: m.castsShadow,
        ...(m.span ? { span: m.span } : {}),
        material: {
          albedo: resolve<unknown>(m.material.albedo, [0.7, 0.72, 0.75]),
          metallic: num(m.material.metallic, 1), roughness: num(m.material.roughness, 0.12),
          clearcoat: num(m.material.clearcoat, 0.25), glow: num(m.material.glow, 4),
          ...surface,
        },
      };
    }),
    params: packParams(manifest, p),
    ...(sigValues ? { signals: Array.from({ length: Math.min(SIGNAL_SLOTS, slots!.length) }, (_, i) => Math.round(Number(sigValues[i]) * 1e5) / 1e5) } : {}),
    conduct: {
      forces: (live?.emitters ?? []).slice(0, 4).map((e) => ({ position: [e.x, e.y, 0], strength: Math.min(40, Math.max(0.001, e.force)) })),
      shake: live?.shake ?? 0,
    },
    motion: {
      speed: num(manifest.motion.speed, 1), pressure: num(manifest.motion.pressure, 0), fracture: num(manifest.motion.fracture, 0),
      memory: num(manifest.motion.memory, 0.5), regrowth: num(manifest.motion.regrowth, 0.5),
    },
  });
  for (const sf of manifest.stage.surfaces ?? []) {
    if (!floorShown && sf.shape === 'plane') continue;
    if (resolve<unknown>(sf.enabled, true) === false) continue;
    const mat = sf.material;
    const glow = mat ? num(mat.glow, 0) : 0;
    producers.push({
      kind: 'primitive',
      shape: sf.shape,
      position: sf.position,
      scale: sf.scale ?? [1, 1, 1],
      ...(sf.rotation ? { rotationX: sf.rotation[0], rotationY: sf.rotation[1], rotationZ: sf.rotation[2] } : {}),
      ...(sf.spin !== undefined ? { spin: num(sf.spin, 0) } : {}),
      shadow: sf.shadow ?? true,
      ...(mat ? {
        material: {
          albedo: resolve<unknown>(mat.albedo, [0.05, 0.052, 0.06]),
          metallic: num(mat.metallic, 0),
          roughness: num(mat.roughness, 0.14),
          clearcoat: num(mat.clearcoat, 0.6),
          ...(glow > 0 ? { emissive: [glow, glow, glow] } : {}),
          ...finishOf(mat),
        },
      } : {}),
    });
  }
  if (manifest.stage.field) {
    // Every `$key` anywhere in the description becomes its control's value.
    const deep = (v: unknown): unknown => {
      if (typeof v === 'string' && v.startsWith('$')) return resolve<unknown>(v, 0);
      if (Array.isArray(v)) return v.map(deep);
      if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)]));
      return v;
    };
    const picture = typeof values?.fieldPicture === 'string' && values.fieldPicture ? `layer-frame:${values.fieldPicture}` : undefined;
    const field = deep(manifest.stage.field) as Record<string, unknown>;
    if (field.dancer && typeof field.dancer === 'object') field.dancer = layerDancer(field.dancer as Record<string, unknown>, value, p);
    producers.push({ ...field, kind: 'particleField', ...(picture ? { pictureSource: picture } : {}) });
  }
  if (manifest.stage.particles) {
    const pt = manifest.stage.particles;
    producers.push({
      kind: 'particles',
      count: Math.round(Math.min(4_000_000, Math.max(0, num(pt.count, 180_000)))),
      center: pt.center ?? [0, 1.4, 0],
      extent: pt.extent ?? [3.5, 2.4, 3.5],
      size: num(pt.size, 0.005),
      color: resolve<unknown>(pt.color, [0.75, 0.82, 0.95]),
      flow: num(pt.flow, 0.25),
      conduct: {
        forces: (live?.emitters ?? []).slice(0, 4).map((e) => ({ position: [e.x, e.y, 0], strength: Math.min(40, Math.max(0.001, e.force)) })),
        shake: live?.shake ?? 0,
      },
    });
  }

  if (manifest.stage.goo && goo) {
    const g = manifest.stage.goo;
    // It splashes onto the stage: its spheres are colliders, a plane is the floor.
    const surfaces = manifest.stage.surfaces ?? [];
    const colliders = surfaces.filter((sf) => sf.shape === 'sphere').slice(0, 3)
      .map((sf) => [sf.position[0], sf.position[1], sf.position[2], 0.5 * (sf.scale?.[0] ?? 1)]);
    const plane = surfaces.find((sf) => sf.shape === 'plane');
    const gn = (key: string, fallback: number) => num(g[key] as Ref<number> | undefined, fallback);
    const center = g.center ?? [0, 1.2, 0];
    const { background, centreHeight, gravity, ...settings } = goo;
    producers.push({
      kind: 'goo',
      // Authored numbers the layer does not show (seed, picture).
      ...Object.fromEntries(GOO_NUMBERS.filter((k) => !(k in settings) && k !== 'gravity' && k !== 'centreHeight' && g[k] !== undefined).map((k) => [k, gn(k, 0)])),
      ...settings,
      gravity: [0, Number(gravity ?? 0), 0],
      center,
      // The sweep is drawn only on a sweep; elsewhere it still lights reflections a little.
      backdrop: background === 'sweep' ? Math.max(0.05, Number(settings.backdrop ?? 1)) : 0,
      centrePos: [center[0], center[1] + Number(centreHeight ?? 0), center[2]],
      colliders,
      ...(g.floor !== false && background === 'stage' ? { floor: plane ? plane.position[1] : 0 } : {}),
    });
  }

  // Media forms: the person's own models, splats, SVGs and text, by the core's own producers.
  for (const m of manifest.stage.media ?? []) {
    const found = m.kind === 'text' ? null : resolveMedia?.(m.source, m.kind) ?? null;
    const scale = num(m.scale, 1);
    const turn = num(m.turn, 0);
    const position = m.position.map((v) => num(v, 0));
    if (m.kind === 'model' && found?.sourceId) {
      const diag = Math.max(1e-3, found.diagonal ?? 4 * Math.sqrt(3));
      const k = (2 / diag) * scale;
      const deformIdx = m.modelDeform && m.modelDeform !== 'none'
        ? Math.max(0, MODEL3D_DEFORM_ORDER.indexOf(m.modelDeform as (typeof MODEL3D_DEFORM_ORDER)[number]))
        : 0;
      const deform = deformIdx > 0
        ? [
            deformIdx,
            Math.max(0, Math.min(4, num(m.modelDeformIntensity, 0.5))),
            Math.max(0, num(m.modelDeformSpeed, 1.0)),
            Math.max(0.1, num(m.modelDeformScale, 2.0)),
            Math.max(0, Math.min(6, num(m.modelDeformSpread, 1.0))),
            2 / diag,
            model3dDeformAxisIndex(m.modelDeform as (typeof MODEL3D_DEFORM_ORDER)[number], (m.modelDeformAxis ?? 'all') as 'all' | 'x' | 'y' | 'z'),
          ]
        : undefined;
      const MODEL_LOOK_ORDER = [
        'source', 'standard', 'wireframe', 'glass', 'chrome', 'hologram', 'lava', 'ice',
        'neon', 'xray', 'toon', 'matcap', 'fresnel', 'dissolve', 'glitch', 'normal', 'depth',
      ];
      const lookMode = Math.max(0, MODEL_LOOK_ORDER.indexOf(m.modelLook ?? 'source'));
      const baseCol = resolve<[number, number, number]>(m.modelColor, [0.78, 0.8, 0.84]);
      const rimCol = resolve<[number, number, number]>(m.modelRimColor, [0.1, 0.62, 1.0]);
      const auxCol = resolve<[number, number, number]>(m.modelAuxColor, [1.0, 0.22, 0.02]);
      const glowAmt = num(m.modelGlow, 0);
      const roughVal = m.modelRoughness !== undefined ? num(m.modelRoughness, 0.45) : undefined;
      const metalVal = m.modelMetallic !== undefined ? num(m.modelMetallic, 0) : undefined;
      const finishPatch =
        m.modelFinish && m.modelFinish !== 'own' && m.modelFinish !== 'polished'
          ? (apparitionFinish({ finish: m.modelFinish, finishAmount: 0.85 }) ?? {})
          : {};
      const modelMat =
        lookMode > 0 || (m.modelFinish && m.modelFinish !== 'own') || glowAmt > 0 || (metalVal ?? 0) > 0 || roughVal !== undefined
          ? {
              albedo: baseCol,
              roughness: roughVal ?? (m.modelFinish === 'chrome' ? 0.04 : 0.45),
              metallic: m.modelFinish === 'chrome' || m.modelFinish === 'brushed' ? 1 : (lookMode === 0 && !m.modelFinish ? 0 : (metalVal ?? 0)),
              ...(glowAmt > 0 ? { emissive: baseCol.map((c) => c * glowAmt) } : {}),
              clearcoat: m.modelFinish === 'porcelain' || m.modelFinish === 'iridescent' ? 0.85 : 0,
              ...finishPatch,
            }
          : undefined;
      const look = lookMode > 0
        ? {
            mode: lookMode,
            p: [num(m.modelParamA, 1.5), num(m.modelParamB, 1.0), 0, 0],
            rim: [...rimCol, num(m.modelGlitch, 0)],
            aux: [...auxCol, 0],
          }
        : undefined;
      const pitchVal = num(m.pitch, 0);
      const rollVal = num(m.roll, 0);
      producers.push({
        kind: 'model',
        sourceId: found.sourceId,
        position,
        scale: [k, k, k],
        rotationY: turn,
        ...(pitchVal ? { rotationX: pitchVal } : {}),
        ...(rollVal ? { rotationZ: rollVal } : {}),
        spin: num(m.spin, 0),
        shadow: true,
        ...(deform ? { deform } : {}),
        ...(look ? { look } : {}),
        ...(modelMat ? { material: modelMat } : {}),
      });
    } else if (m.kind === 'splat' && found?.path) {
      // Within budget: a system's splat shows at most 600,000 points.
      producers.push({
        kind: 'splat',
        id: `studio-media:${found.id}`,
        path: found.path,
        maxSplats: 600_000,
        position,
        scale: [scale, scale, scale],
        rotationY: turn,
        spin: num(m.spin, 0),
        fit: 'box',
        ...(m.splatFx && m.splatFx !== 'none' ? {
          fx: m.splatFx,
          fxDrive: m.splatFxDrive ?? 'lfo',
          fxAmount: num(m.splatFxAmount, 0.65),
          fxRate: num(m.splatFxRate, 0.45),
          fxShape: num(m.splatFxShape, 0),
        } : {}),
        ...(m.splatStyle ? { style: m.splatStyle } : {}),
        ...(m.splatPointScale !== undefined ? { pointScale: num(m.splatPointScale, 1) } : {}),
        ...(m.splatFlow !== undefined ? { flow: num(m.splatFlow, 0) } : {}),
        ...(m.splatCurl !== undefined ? { curl: num(m.splatCurl, 0.004) } : {}),
        ...(m.splatCurlScale !== undefined ? { curlScale: num(m.splatCurlScale, 2.5) } : {}),
        ...(m.splatShardSize !== undefined ? { shardSize: num(m.splatShardSize, 0.07) } : {}),
        ...(m.splatShardSpin !== undefined ? { shardSpin: num(m.splatShardSpin, 2.4) } : {}),
        ...(m.splatRelight !== undefined ? { relight: num(m.splatRelight, 1) } : {}),
        ...(m.splatRoughness !== undefined ? { roughness: num(m.splatRoughness, 0.45) } : {}),
        ...(m.splatSpecular !== undefined ? { specular: num(m.splatSpecular, 0.5) } : {}),
        ...(m.splatBakedGain !== undefined ? { bakedGain: num(m.splatBakedGain, 1) } : {}),
        ...(m.splatSubsurface !== undefined ? { subsurface: num(m.splatSubsurface, 0.25) } : {}),
        ...(m.splatCoreAlpha !== undefined ? { coreAlpha: num(m.splatCoreAlpha, 0.5) } : {}),
      });
    } else if (m.kind === 'text' || (m.kind === 'svg' && found?.svg)) {
      const mask = m.kind === 'text'
        ? textCreative3dMask({ text: m.text ?? '', fontFamily: m.font ?? 'Inter', fontWeight: m.weight ?? 700, fontSize: 160, alignment: 'center' } as Parameters<typeof textCreative3dMask>[0])
        : svgCreative3dMask(found!.svg as Parameters<typeof svgCreative3dMask>[0]);
      if (mask) {
        const d = num(m.depth, 0.06);
        producers.push({
          kind: 'creative',
          mode: 'extrude',
          material: m.material ?? 'chrome',
          ...(m.bevelMaterial ? { bevelMaterial: m.bevelMaterial } : {}),
          ...(m.sideMaterial ? { sideMaterial: m.sideMaterial } : {}),
          depth: d,
          bevel: d * num(m.bevel, 0.2),
          color: resolve<[number, number, number]>(m.color, [1, 0.42, 0.2]),
          tint: true,
          glow: num(m.glow, 1),
          music: num(m.music, 0.35),
          mask,
        });
      }
    }
  }

  // Practical lamps: the bulb you see, glowing in the light's color.
  for (const l of manifest.stage.lights ?? []) {
    if (!l.lamp) continue;
    const c = l.color ?? [1, 1, 1];
    const r = l.lamp.radius;
    producers.push({
      kind: 'primitive', shape: 'sphere', position: l.position, scale: [r, r, r], shadow: false,
      material: { albedo: [0.02, 0.02, 0.02], roughness: 0.4, metallic: 0, emissive: c.map((x) => x * l.lamp!.glow) },
    });
  }

  // Engine services the bundle declared (capabilities): the shared fluid's
  // smoke, stirred by Conduct fingers, and cloth sheets.
  let worldScene: Record<string, unknown> | undefined;
  const { pelagic, school, plankton: swarm, thermocline: spores } = manifest.stage;
  // Use the Specter's own scene builder so Studio, saved layers and Random
  // share the same flight, optics, atmosphere and producer limits.
  if (pelagic?.passage === 1) {
    const settings = Object.fromEntries(Object.entries(pelagic).map(([k, v]) => [k, num(v, 0)]));
    const { forge } = mercurialParams({
      ...settings, ...manifest.stage.worldLook, world: settings.space > 0.5 ? 'space' : 'ocean', garden: settings.plants > 0,
      flightMode: ['spline', 'free', 'recall'][settings.flightMode] ?? 'spline',
      species: SPECIES_OPTIONS[Math.round(settings.species)]?.value ?? 'ribbonfish',
      rays: num(school?.rays, 0), wakeStrength: num(school?.wakeStrength, 1.1),
      grains: num(swarm?.grains, 0), current: num(swarm?.flow, 0.24), grainSize: num(swarm?.size, 0.006),
      nodes: num(swarm?.nodes, 0), reach: num(swarm?.reach, 1.7), lineWidth: num(swarm?.lineWidth, 1),
      spores: num(spores?.gain, 0), curl: num(spores?.curl, 0.24),
      lens: camera.focalLength, iris: camera.fStop, focus: camera.focusDistance, cameraRoll: camera.roll,
      fog: n('haze', 0.004), exposure: n('exposure', 1.05),
    });
    if (manifest.stage.camera) {
      forge.camera = { ...forge.camera, ...camera };
      forge.producers[0].stageCamera = true;
    }
    if (manifest.stage.lights?.length) forge.lights = lights;
    forge.optics.bloom = n('bloom', 0.095);
    producers.push(...forge.producers);
    worldScene = forge;
  } else if (pelagic || school) {
    producers.push({
      kind: 'mercurial', stageCamera: true, loopPeriod: 0,
      travelSpeed: num(pelagic?.travelSpeed, 0), crystals: num(pelagic?.crystals, 0),
      fusion: num(pelagic?.fusion, 0.89), glassShare: num(pelagic?.glassShare, 0.23),
      mercuryWidth: num(pelagic?.mercuryWidth, 1), mercuryLength: num(pelagic?.mercuryLength, 1),
      mercuryDepth: num(pelagic?.mercuryDepth, 1), mercuryTrail: num(pelagic?.mercuryTrail, 0.7),
      mercuryBreakup: num(pelagic?.mercuryBreakup, 0.35),
      water: num(pelagic?.water, 0), space: num(pelagic?.space, 0) > 0.5,
      hue: num(pelagic?.hue, 0) / 360, spectrum: num(pelagic?.spectrum, 0.78),
      electric: num(pelagic?.electric, 1.24), shadow: num(pelagic?.shadow, 0.82),
      turbulence: num(pelagic?.turbulence, 0.68), noiseScale: num(pelagic?.noiseScale, 1),
      audioDrive: num(pelagic?.audioDrive, 1.55), bassForce: num(pelagic?.bassForce, 1),
      impact: num(pelagic?.impact, 1), spark: num(pelagic?.spark, 1), release: num(pelagic?.release, 0.65),
      nodes: swarm ? num(swarm.nodes, 0) : 0, reach: num(swarm?.reach, 1.7), lineWidth: num(swarm?.lineWidth, 1),
      mirrors: pelagic ? num(pelagic.mirrors, 32) : 0, medusae: pelagic ? num(pelagic.medusae, 24) : 0,
      rays: school ? num(school.rays, 96) : 0, wakeStrength: num(school?.wakeStrength, 1.1),
      scale: num(pelagic?.scale, 1), lifeSpeed: num(pelagic?.lifeSpeed, 1),
      scaleVariety: num(pelagic?.scaleVariety, 0.65), headVariety: num(pelagic?.headVariety, 1),
      tendrilFlow: num(pelagic?.tendrilFlow, 1), plants: Math.round(num(pelagic?.plants, 0)),
      plantHeight: num(pelagic?.plantHeight, 1), plantGlow: num(pelagic?.plantGlow, 1.2),
      filament: num(pelagic?.filament, 1), thickness: num(pelagic?.thickness, 1),
      seed: Math.round(num(pelagic?.seed, 407)), anemoneGlow: num(pelagic?.anemoneGlow, 1.1),
    });
  }
  if (!worldScene && swarm) producers.push(plankton(Math.min(1000000, num(swarm.grains, 160000)), num(swarm.flow, 0.24), num(swarm.size, 0.006)));
  if (!worldScene && spores && num(spores.gain, 0.85) > 0) producers.push(thermocline(num(spores.gain, 0.85), num(spores.curl, 0.24)));
  const caps = manifest.capabilities ?? [];
  const mist = manifest.stage.smoke;
  const fluid = caps.includes('fluid') ? {
    ...(mist?.smokeSpeed !== undefined ? {
      speed: num(mist.smokeSpeed, 1), wind: num(mist.smokeWind, 0.08),
      turbulence: num(mist.smokeTurbulence, 0.67), wrap: num(mist.smokeWrap, 0.88),
      life: num(mist.smokeLife, 2.8), width: num(mist.smokeWidth, 0.58),
      source: [num(mist.smokeX, 0), num(mist.smokeY, 0.19), num(mist.smokeZ, 0.08)],
      tint: resolve(mist.smokeTint, [1, 1, 1]),
    } : {}),
    density: num(manifest.stage.smoke?.density, 0.75), swirl: num(manifest.stage.smoke?.swirl, 1.15), lift: num(manifest.stage.smoke?.lift, 0.48),
    ...(live?.emitters.length ? { impulses: live.emitters.slice(0, 4).map((e) => ({
      position: [target[0] + e.x * 1.2, target[1] + e.y * 1.2, target[2]], radius: 0.35,
      velocity: [e.vx * 2, e.vy * 2, 0], smoke: 0.2 * Math.min(1, e.force),
    })) } : {}),
  } : undefined;
  if (caps.includes('cloth')) {
    for (const c of manifest.stage.cloth ?? []) {
      const mat = c.material;
      producers.push({
        kind: 'cloth', position: c.position, size: c.size ?? [2, 2], cols: c.cols ?? 48, rows: c.rows ?? 48, pin: c.pin ?? 'top',
        ...(c.lay === 'flat' ? { lay: 'flat' } : {}),
        wind: c.wind ?? [0, 0, 0], stretch: num(c.stretch, 0.05), bend: num(c.bend, 0.6),
        ...(c.spheres?.length ? { spheres: c.spheres } : {}),
        ...(mat ? {
          material: {
            ...(mat.albedo !== undefined ? { albedo: resolve<unknown>(mat.albedo, [0.65, 0.16, 0.22]) } : {}),
            ...(mat.roughness !== undefined ? { roughness: num(mat.roughness, 0.55) } : {}),
            ...(mat.metallic !== undefined ? { metallic: num(mat.metallic, 0) } : {}),
            ...(mat.sss !== undefined ? { sss: num(mat.sss, 0.35) } : {}),
            ...(mat.finish && mat.finish !== 'polished' ? apparitionFinish({ finish: mat.finish, finishAmount: num(mat.finishAmount, 0.65) }) ?? {} : {}),
          },
        } : {}),
      });
    }
  }

  const opt = manifest.stage.optics;
  const post = postOf();
  const areaLightsOut = manifest.stage.areaLights?.length
    ? manifest.stage.areaLights.map((al) => ({
        ...al,
        ...(al.width !== undefined ? { width: num(al.width, 2) } : {}),
        ...(al.height !== undefined ? { height: num(al.height, 1.4) } : {}),
        ...(al.radius !== undefined ? { radius: num(al.radius, 0.5) } : {}),
        ...(al.kelvin !== undefined ? { kelvin: num(al.kelvin, 5600) } : {}),
        ...(al.intensity !== undefined ? { intensity: num(al.intensity, 18) } : {}),
        ...(al.visible !== undefined ? { visible: num(al.visible, 0) } : {}),
        ...(al.roll !== undefined ? { roll: num(al.roll, 0) } : {}),
      }))
    : undefined;
  const sharedOpticsOverrides: Record<string, unknown> = {
    ...(hasMirrorRoom(manifest) ? Object.fromEntries(ROOM_KEYS.map(k => [k, value(k)])) : {}),
    ...(opt?.taa !== undefined ? { taa: opt.taa } : {}),
    ...(opt?.ssr !== undefined ? { ssr: Math.min(1, Math.max(0, num(opt.ssr, 0))) } : {}),
    ...(opt?.shutter !== undefined ? { shutter: opt.shutter } : {}),
    ...(opt?.maxCoc !== undefined ? { maxCoc: opt.maxCoc } : {}),
    ...(opt?.cinematic !== undefined ? { cinematic: opt.cinematic } : {}),
    ...(opt?.grain !== undefined ? { grain: opt.grain } : {}),
    ...(opt?.tone !== undefined ? { tone: opt.tone } : {}),
    ...(opt?.caustics !== undefined ? { caustics: opt.caustics } : {}),
    ...(opt?.causticStrength !== undefined ? { causticStrength: opt.causticStrength } : {}),
    ...(opt?.halation !== undefined ? { halation: num(opt.halation, 0) } : {}),
    ...(opt?.starburst !== undefined ? { starburst: num(opt.starburst, 0) } : {}),
    ...(opt?.catsEye !== undefined ? { catsEye: num(opt.catsEye, 0) } : {}),
    ...(opt?.denoise !== undefined ? { denoise: Math.min(1, Math.max(0, num(opt.denoise, 0))) } : {}),
    ...(opt?.sssss !== undefined ? { sssss: typeof opt.sssss === 'object' && opt.sssss && !('$sig' in opt.sssss) ? opt.sssss : num(opt.sssss as Ref<number>, 0) } : {}),
    ...(opt?.hrc ? { hrc: opt.hrc } : {}),
    ...(opt?.nrc ? { nrc: opt.nrc } : {}),
    ...(opt?.medium ? { medium: opt.medium } : {}),
  };

  const skydomeDecl = manifest.stage.skydome;
  const skydome = skydomeDecl
    ? {
        mode: skydomeDecl.mode,
        intensity: num(skydomeDecl.intensity, 1.0),
        speed: num(skydomeDecl.speed, 1.0),
        rotation: num(skydomeDecl.rotation, 0),
        scale: num(skydomeDecl.scale, 1.0),
        ...(skydomeDecl.colorA !== undefined ? { colorA: resolve<unknown>(skydomeDecl.colorA, [0.1, 0.85, 0.65]) } : {}),
        ...(skydomeDecl.colorB !== undefined ? { colorB: resolve<unknown>(skydomeDecl.colorB, [0.28, 0.22, 0.95]) } : {}),
        ...(skydomeDecl.colorC !== undefined ? { colorC: resolve<unknown>(skydomeDecl.colorC, [0.02, 0.04, 0.1]) } : {}),
      }
    : undefined;

  if (worldScene) {
    const mist = manifest.stage.fog?.mist;
    const fog = mist ? { ...(worldScene.fog as Record<string, unknown> | undefined), mist } : worldScene.fog;
    const mergedOptics = {
      ...((worldScene.optics as Record<string, unknown> | undefined) ?? {}),
      ...(opt?.streak !== undefined ? { streak: opt.streak } : {}),
      ...(opt?.dispersion !== undefined ? { dispersion: opt.dispersion } : {}),
      ...(opt?.vignette !== undefined ? { vignette: opt.vignette } : {}),
      ...sharedOpticsOverrides,
    };
    return {
      forge: {
        ...worldScene,
        ...(inkBackdropPlate ? { inkPlate: inkBackdropPlate } : {}),
        ...(skydome ? { skydome } : {}),
        ...(post ? { post } : {}),
        ...(areaLightsOut ? { areaLights: areaLightsOut } : {}),
        ...(fur ? { fur } : {}),
        ...(manifest.stage.painterlySplats ? { painterlySplats: manifest.stage.painterlySplats } : {}),
        ...(fog !== undefined ? { fog } : {}),
        ...(fluid ? { smoke: fluid } : {}),
        optics: mergedOptics,
        producers,
      },
    };
  }
  // The empty background: the scene's own, a flat colour (in HDR, so it
  // reads as picked after exposure), or cut out so the layers below show.
  const backgroundOptics = () => {
    if (!ownsBackground(manifest)) return {};
    const mode = value('background');
    if (mode === 'none') return { cutout: true };
    if (mode !== 'color') return {};
    const exposure = Math.max(0.1, n('exposure', 1));
    return { background: (value('backgroundColor') as number[]).map((c) => c / exposure) };
  };
  const env = manifest.stage.environment;
  // A particle field with no Sky & Optics node plays on a black stage:
  // the particles are the only bright thing in frame.
  const darkStage = !!manifest.stage.field && !env;
  const hasAmbient = darkStage || !!(env?.ambientSky || env?.ambientGround || env?.ambientStrips !== undefined);
  return { forge: {
    ...(inkBackdropPlate ? { inkPlate: inkBackdropPlate } : {}),
    ...(skydome ? { skydome } : {}),
    ...(post ? { post } : {}),
    camera,
    environment: env
      ? env.kind === 'physical-sky'
        ? {
            kind: 'physical-sky',
            sunElevationDeg: num(env.sunElevationDeg, 16),
            sunAzimuthDeg: num(env.sunAzimuthDeg, 35),
            turbidity: num(env.turbidity, 2.2),
            ozone: num(env.ozone, 1.0),
            groundAlbedo: num(env.groundAlbedo, 0.12),
            eclipse: num(env.eclipse, 0),
            cloudCover: num(env.cloudCover, 0.2),
            intensity: num(env.intensity, 1),
            ...(env.skyTint ? { skyTint: env.skyTint } : {}),
          }
        : { kind: env.kind ?? 'studio', sun: [env.azimuth ?? 1.12, env.elevation ?? 0.35, env.sunIntensity ?? 40, env.strips ?? 6] }
      : { kind: 'studio', sun: [1.12, 0.35, 40, darkStage ? 1 : 6] },
    ...(hasAmbient ? {
      ambient: {
        ...(env?.ambientSky ? { sky: env.ambientSky } : {}),
        ...(env?.ambientGround ? { ground: env.ambientGround } : {}),
        ...(env?.ambientStrips !== undefined ? { strips: env.ambientStrips } : {}),
        ...(darkStage ? { sky: [0.002, 0.0021, 0.0026], ground: [0.0005, 0.0005, 0.0005], strips: 0.5 } : {}),
      },
    } : {}),
    lights,
    ...(areaLightsOut ? { areaLights: areaLightsOut } : {}),
    ...(fur ? { fur } : {}),
    ...(manifest.stage.painterlySplats ? { painterlySplats: manifest.stage.painterlySplats } : {}),
    ...(fluid ? { smoke: fluid } : {}),
    fog: (() => {
      const f = manifest.stage.fog;
      return {
        density: n('haze', 0.01) * 0.022 * num(f?.scale, 1), noise: 1, far: Math.min(200, Math.max(4, num(f?.far, 7))), ambient: f?.ambient ?? 0.001, heightFalloff: f?.falloff ?? 0.1,
        ...(f?.albedo ? { albedo: f.albedo } : {}), ...(f?.mist ? { mist: f.mist } : {}),
      };
    })(),
    optics: {
      maxCoc: 13,
      ...(fieldBackground(manifest) ? {
        background: {
          fill: n('backgroundFill', fieldBackground(manifest)!.fill),
          color: ((value('background') as number[] | undefined) ?? [0, 0, 0]).map((c) => Math.pow(Math.max(0, Number(c) || 0), 1 / 2.2)),
          glow: 2.5,
        },
      } : {}),
      bloom: n('bloom', 0.03),
      exposure: n('exposure', 1),
      streak: opt?.streak ?? 0.002,
      dispersion: opt?.dispersion ?? 0.001,
      vignette: opt?.vignette ?? 0.32,
      ...backgroundOptics(),
      ...sharedOpticsOverrides,
      ...(goo?.background === 'transparent' ? { cutout: true } : {}),
    },
    producers,
  } };
}
