/**
 * Turns an opened desktop show into an iPad set, and lists what this iPad does differently (the
 * import report, spec section 5). Pure: the media URLs, the shader library and the device's limits
 * come in as arguments, so the tests run it without a device.
 *
 * The set holds the map (surfaces, their geometry and masks) and one clip per picture the show
 * uses. The show's presets, programs and cues stay in the show (ImportedShow), which the Show
 * workspace runs over the set.
 */
import {
  IPAD_TIER_LIMITS, missingFeatures, type IpadEffect, type IpadMedia, type IpadReportItem, type IpadShow, type IpadShowManifest, type IpadSurface, type IpadSurfaceState, type IpadTier,
} from '../../../../ipadShow/ipadShowSchema';
import { stateClip } from './showRunner';
import { allUses, useKey } from './showUses';
import type { MobileShader } from '../../../standaloneShaderList';
import type { BlendMode } from '../../blendModes';
import { cornerPoints, defaultShow, type Clip, type EffectChain, type Point, type Show, type Surface } from '../../model';
import { MOBILE_EFFECTS } from '../../../standaloneEffects';
import type { SurfaceMask } from '../../mapping/masks';
import { normalizeShowOutput } from '../../outputPass';

/** An effect type the iPad has (desktop and iPad effects share their names). */
const effectHere = (type: string) => MOBILE_EFFECTS.some((d) => d.type === type && !d.internal);

/** A show's effects as the iPad's chain (only the types it has), with ids. */
const chainOf = (effects: readonly IpadEffect[], prefix: string): EffectChain =>
  effects.filter((e) => effectHere(e.type)).map((e, n) => ({ id: `${prefix}-${n}`, type: e.type, enabled: e.enabled, params: { ...e.params }, ...(e.opacity !== undefined ? { opacity: e.opacity } : {}) }));

/** How far apart in its animation each further use of the same shader starts (seconds of shader time). */
export const USE_PHASE_STEP = 37;

/**
 * One clip per use (showUses.ts): the picture's clip with the use's own parameters, the effects the
 * iPad has, and, for a shader used more than once, its own point in the animation. Adds the clips to
 * `clips` and their keys to `clipOf`; returns how many effects were left out (types the iPad lacks).
 */
function useClips(uses: Map<string, IpadSurfaceState>, clips: Clip[], clipOf: Record<string, string>): number {
  let missing = 0;
  const count = new Map<string, number>();
  for (const [key, st] of uses) {
    const c = st.content;
    if (!c || !('media' in c)) continue;
    const base = clips.find((x) => x.id === clipOf[c.media]);
    const enabled = st.effects?.filter((e) => e.enabled) ?? [];
    const chain = chainOf(enabled, 'fx');
    missing += enabled.length - chain.length;
    if (!base) continue;
    const n = (count.get(base.id) ?? 0) + 1;
    count.set(base.id, n);
    const params = { ...(base.params ?? {}), ...(c.params ?? {}) };
    const id = `${base.id}@${n}`.slice(0, 120);
    clips.push({ ...base, id, ...(Object.keys(params).length ? { params } : {}), ...(chain.length ? { effects: chain } : {}), ...(base.kind === 'shader' && n > 1 ? { phase: (n - 1) * USE_PHASE_STEP } : {}) });
    clipOf[key] = id;
  }
  return missing;
}

export type ImportContext = {
  tier: IpadTier;
  /** Name of this iPad for the report ("This iPad"). */
  device?: string;
  /** The iPad's shader library and whether a shader of it runs here. */
  shaders: readonly MobileShader[];
  runnable: (shader: MobileShader) => boolean;
  /** Where the web layer loads a package file from (ghostcapture://show/<id>/<path> in the app). */
  mediaUrl: (path: string) => string;
  /** Surfaces a set may hold on this iPad. */
  maxSurfaces: number;
};

/** What the Show workspace needs besides the set. */
export type ImportedShow = {
  id: string;
  name: string;
  manifest: IpadShowManifest;
  show: IpadShow;
  /** Package media id → clip id in the set (absent: it does not play here). */
  clipOf: Record<string, string>;
  /** Package surface id → index in the set. */
  surfaceAt: Record<string, number>;
  /** The desktop's pre-flight items, then this iPad's own. */
  report: IpadReportItem[];
  imported: string;
};

export type ImportSummary = { surfaces: number; presets: number; cues: number; media: number; programs: string[]; sections: number; seconds: number };

/**
 * A colour layer as a 2 × 2 PNG data URL, so it plays as an image clip (WebKit will not decode a
 * BMP). The projector shows black as no light, so alpha is folded into the colour.
 */
export function colorImage(rgba: readonly number[]): string {
  const a = Math.max(0, Math.min(1, rgba[3] ?? 1));
  const [r, g, b] = [0, 1, 2].map((i) => Math.round(Math.max(0, Math.min(1, rgba[i] ?? 0)) * a * 255));
  const raw = Uint8Array.from([0, r, g, b, r, g, b, 0, r, g, b, r, g, b]); // two rows, filter 0
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (d: Uint8Array) => { let c = 0xffffffff; for (const x of d) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const chunk = (type: string, data: number[]) => {
    const body = Uint8Array.from([...type].map((ch) => ch.charCodeAt(0)).concat(data));
    return [...u32(data.length), ...body, ...u32(crc(body))];
  };
  let s1 = 1, s2 = 0;
  for (const x of raw) { s1 = (s1 + x) % 65521; s2 = (s2 + s1) % 65521; }
  // zlib header, one stored deflate block, Adler-32.
  const zlib = [0x78, 0x01, 1, raw.length, 0, ~raw.length & 255, 255, ...raw, ...u32(((s2 << 16) | s1) >>> 0)];
  const png = [137, 80, 78, 71, 13, 10, 26, 10, ...chunk('IHDR', [...u32(2), ...u32(2), 8, 2, 0, 0, 0]), ...chunk('IDAT', zlib), ...chunk('IEND', [])];
  return `data:image/png;base64,${btoa(String.fromCharCode(...png))}`;
}

/** Package media → a clip this iPad can play, or why not. */
function clipFor(m: IpadMedia, ctx: ImportContext, byPath: Map<string, MobileShader>): { clip: Clip } | { item: IpadReportItem } {
  const id = `show-${m.id}`.slice(0, 120);
  switch (m.kind) {
    case 'shader':
    case 'voice': {
      const own = m.libraryPath ? byPath.get(m.libraryPath) ?? byPath.get(`ISF/${m.libraryPath.split('/').pop()}`) : undefined;
      if (own && ctx.runnable(own)) return { clip: { id, name: m.name, kind: 'shader', shaderId: own.id, ...(m.kind === 'shader' && m.defaults ? { params: m.defaults } : {}) } };
      if (own) return { item: { code: 'shader.heavy', category: 'limit', subject: m.name, fix: 'pre-render' } };
      // The show's own shader: its pre-rendered video when the export carried one (it plays the same on
      // every iPad), else compiled from the package's file when it plays.
      if (m.kind !== 'shader' || fallbackOf(m)) return { item: { code: 'shader.compile-failed', category: 'wont-show', subject: m.name, fix: 'pre-render' } };
      return { clip: { id, name: m.name, kind: 'shader', src: ctx.mediaUrl(m.file), ...(m.defaults ? { params: m.defaults } : {}) } };
    }
    case 'video':
      return { clip: { id, name: m.name, kind: 'video', src: ctx.mediaUrl(m.file), ...(m.alpha === 'stacked' ? { alpha: 'stacked' as const } : {}), ...(m.thumb ? { thumbnail: ctx.mediaUrl(m.thumb) } : {}) } };
    case 'image':
      return { clip: { id, name: m.name, kind: 'image', src: ctx.mediaUrl(m.file), ...(m.thumb ? { thumbnail: ctx.mediaUrl(m.thumb) } : {}) } };
    case 'color':
      return { clip: { id, name: m.name, kind: 'image', src: colorImage(m.rgba) } };
    case 'camera':
      return { item: { code: 'content.camera', category: 'looks-different', subject: m.name } };
  }
}

/** The fallback video of a shader that does not run, when the export carried one. */
const fallbackOf = (m: IpadMedia) => (m.kind === 'shader' || m.kind === 'voice' ? m.fallback : undefined);

function surfaceFrom(s: IpadSurface, index: number): Surface {
  const base: Surface = { id: `show-${s.id}`.slice(0, 120), name: s.name, source: 'mix', enabled: true, locked: !!s.locked, fit: 'stretch', feather: s.feather ?? 0, mode: 'corners', points: [] };
  if (s.kind === 'mesh' && s.grid && s.points) {
    Object.assign(base, { mode: 'mesh', points: s.points.map((p) => ({ ...p })), grid: { ...s.grid } });
    if (s.bezier) base.bezier = true;
    if (s.tangents) base.tangents = s.tangents.map((t) => (t ? { ...t } : null));
  } else {
    const [tl, tr, br, bl] = s.corners!;
    base.points = cornerPoints(tl, tr, br, bl);
    if (s.kind === 'shape' && s.outline) base.shape = { points: s.outline.map((p) => ({ ...p })) };
  }
  const masks: SurfaceMask[] = (s.masks ?? []).filter((m) => m.kind !== 'image').map((m) => ({
    id: m.id, name: m.name, kind: m.kind, enabled: true, op: m.op, invert: m.invert, feather: m.feather,
    points: (m.points ?? []).map((p) => ({ ...p })), ...(m.ellipse ? { ellipse: { ...m.ellipse } } : {}),
  }));
  if (masks.length) base.masks = masks;
  if (s.group) base.group = s.group;
  void index;
  return base;
}

/** The show's output correction as the set keeps it, or undefined when it changes nothing. */
const outputOf = (show: IpadShow) => normalizeShowOutput({ rotation: show.output.rotation, corners: show.output.warp?.corners, grade: show.output.grade, edgeBlend: show.output.edgeBlend });

/** Item record for this iPad: the same vocabulary as the desktop's report. */
const item = (code: string, category: IpadReportItem['category'], subject: string, extra: Partial<IpadReportItem> = {}): IpadReportItem => ({ code, category, subject, ...extra });

export function importShow(opened: { manifest: IpadShowManifest; show: IpadShow; report: IpadReportItem[] }, ctx: ImportContext, now = new Date()): { set: Show; imported: ImportedShow; summary: ImportSummary } {
  const { manifest, show } = opened;
  const limits = IPAD_TIER_LIMITS[ctx.tier];
  const own: IpadReportItem[] = [];
  const byPath = new Map(ctx.shaders.map((s) => [s.path, s]));

  for (const f of missingFeatures(manifest)) own.push(item('feature.unknown', 'not-on-ipad', f));

  // Media → clips. A shader that does not run here plays its pre-rendered video when it has one.
  const clipOf: Record<string, string> = {};
  const clips: Clip[] = [];
  const mediaById = new Map(show.media.map((m) => [m.id, m]));
  for (const m of show.media) {
    const made = clipFor(m, ctx, byPath);
    if ('clip' in made) { clips.push(made.clip); clipOf[m.id] = made.clip.id; continue; }
    const fb = fallbackOf(m) ? mediaById.get(fallbackOf(m)!) : undefined;
    if (fb && fb.kind === 'video') {
      const video = clipFor(fb, ctx, byPath);
      if ('clip' in video) {
        if (!clips.some((c) => c.id === video.clip.id)) clips.push(video.clip);
        clipOf[m.id] = video.clip.id;
        own.push(item('shader.fallback', 'prerendered', m.name));
        continue;
      }
    }
    own.push(made.item);
  }

  // Every use of a picture (a surface in a preset or a segment) is its own clip: its own media time,
  // parameters, effects and motion.
  const effectsMissing = useClips(allUses(show.presets, show.programs), clips, clipOf);

  // Surfaces, bottom first, up to what this iPad holds.
  const maxSurfaces = Math.min(ctx.maxSurfaces, limits.surfaces);
  const kept = show.surfaces.slice(0, maxSurfaces);
  if (show.surfaces.length > kept.length) own.push(item('limit.surfaces', 'limit', 'Surfaces', { values: { count: show.surfaces.length, max: kept.length } }));
  for (const s of kept) {
    if (s.masks?.some((m) => m.kind === 'image')) own.push(item('mask.image-dropped', 'looks-different', s.name));
    if (s.warpError && s.warpError > 0.5) own.push(item('geometry.mesh-simplified', 'looks-different', s.name, { values: { px: Math.round(s.warpError * 10) / 10 } }));
  }
  const surfaceAt: Record<string, number> = {};
  kept.forEach((s, i) => (surfaceAt[s.id] = i));

  // The first preset (or the program at 0) is what the set shows before anything runs.
  const base = defaultShow(false);
  const surfaces = kept.map(surfaceFrom);
  const first = show.programs[0]?.presetsAt[0]?.preset ?? show.presets[0]?.id;
  const preset = show.presets.find((p) => p.id === first);
  for (const st of preset?.states ?? []) {
    const i = surfaceAt[st.surface];
    if (i === undefined) continue;
    const clipId = stateClip(clipOf, st, useKey(st));
    surfaces[i] = { ...surfaces[i], enabled: st.visible && !!clipId, opacity: st.opacity, blend: st.blend as BlendMode, fit: st.fit, ...(clipId ? { clipId } : {}) };
  }

  // Pictures at once: the most different clips any preset asks for.
  const busiest = show.presets.map((p) => ({ p, n: new Set(p.states.map((s) => stateClip(clipOf, s)).filter(Boolean)).size }))
    .sort((a, b) => b.n - a.n)[0];
  if (busiest && busiest.n > limits.pictures) own.push(item('limit.pictures-at-once', 'limit', busiest.p.name, { values: { count: busiest.n, max: limits.pictures, time: busiest.p.name } }));

  // Desktop features left out of the iPad's renderer for now.
  // The output's turn, corners, grade and edge blend run on the iPad (outputPass.ts); a mesh warp
  // inside the corners does not (the schema keeps only the corners).
  // Output effects the iPad has (the same names as the desktop's) run over the whole output.
  const outputEffects: EffectChain = chainOf(show.output.effects ?? [], 'out');
  const outputMissing = (show.output.effects?.length ?? 0) - outputEffects.length;
  if (outputMissing > 0) own.push(item('show.left-out', 'not-on-ipad', 'Output effects', { values: { count: outputMissing } }));
  // Effects on a picture run on its clip; those the iPad does not have are reported.
  if (effectsMissing) own.push(item('show.left-out', 'not-on-ipad', 'Effects on a picture', { values: { count: effectsMissing } }));

  const set: Show = {
    ...base,
    id: `show-${manifest.id}`.slice(0, 120),
    name: manifest.name,
    clips,
    surfaces,
    mapping: true,
    showId: manifest.id,
    ...(outputOf(show) ? { output: outputOf(show) } : {}),
    ...(outputEffects.length ? { outputEffects } : {}),
    // The tempo chip and the audio-reactive visuals start at the show's tempo.
    ...(show.programs[0]?.tempo ? { bpm: Math.round(show.programs[0].tempo.segments[0].bpm) } : {}),
  };
  const program = show.programs[0];
  const imported: ImportedShow = {
    id: manifest.id, name: manifest.name, manifest, show, clipOf, surfaceAt,
    report: [...opened.report, ...own], imported: now.toISOString(),
  };
  return {
    set, imported,
    summary: {
      surfaces: kept.length, presets: show.presets.length, cues: show.cues?.length ?? 0, media: show.media.length,
      programs: show.programs.map((p) => p.label), sections: program?.sections.length ?? 0, seconds: program?.duration ?? 0,
    },
  };
}

/** Clip points for a package surface's corners (tests). */
export const quadPoints = (c: [Point, Point, Point, Point]) => cornerPoints(c[0], c[1], c[2], c[3]);
