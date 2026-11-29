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
  IPAD_TIER_LIMITS, missingFeatures, type IpadMedia, type IpadReportItem, type IpadShow, type IpadShowManifest, type IpadSurface, type IpadTier,
} from '../../../../ipadShow/ipadShowSchema';
import type { MobileShader } from '../../../standaloneShaderList';
import type { BlendMode } from '../../blendModes';
import { cornerPoints, defaultShow, type Clip, type Point, type Show, type Surface } from '../../model';
import type { SurfaceMask } from '../../mapping/masks';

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

/** Package media → a clip this iPad can play, or why not. */
function clipFor(m: IpadMedia, ctx: ImportContext, byPath: Map<string, MobileShader>): { clip: Clip } | { item: IpadReportItem } {
  const id = `show-${m.id}`.slice(0, 120);
  switch (m.kind) {
    case 'shader':
    case 'voice': {
      const own = m.libraryPath ? byPath.get(m.libraryPath) ?? byPath.get(`ISF/${m.libraryPath.split('/').pop()}`) : undefined;
      if (own && ctx.runnable(own)) return { clip: { id, name: m.name, kind: 'shader', shaderId: own.id, ...(m.kind === 'shader' && m.defaults ? { params: m.defaults } : {}) } };
      if (own) return { item: { code: 'shader.heavy', category: 'limit', subject: m.name, fix: 'pre-render' } };
      return { item: { code: 'shader.compile-failed', category: 'wont-show', subject: m.name, fix: 'pre-render' } };
    }
    case 'video':
      return { clip: { id, name: m.name, kind: 'video', src: ctx.mediaUrl(m.file), ...(m.thumb ? { thumbnail: ctx.mediaUrl(m.thumb) } : {}) } };
    case 'image':
      return { clip: { id, name: m.name, kind: 'image', src: ctx.mediaUrl(m.file), ...(m.thumb ? { thumbnail: ctx.mediaUrl(m.thumb) } : {}) } };
    case 'color':
      return { item: { code: 'content.color', category: 'wont-show', subject: m.name } };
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
    const clipId = st.content && 'media' in st.content ? clipOf[st.content.media] : undefined;
    surfaces[i] = { ...surfaces[i], enabled: st.visible && !!clipId, opacity: st.opacity, blend: st.blend as BlendMode, fit: st.fit, ...(clipId ? { clipId } : {}) };
  }

  // Pictures at once: the most different clips any preset asks for.
  const busiest = show.presets.map((p) => ({ p, n: new Set(p.states.map((s) => (s.content && 'media' in s.content ? clipOf[s.content.media] : undefined)).filter(Boolean)).size }))
    .sort((a, b) => b.n - a.n)[0];
  if (busiest && busiest.n > limits.pictures) own.push(item('limit.pictures-at-once', 'limit', busiest.p.name, { values: { count: busiest.n, max: limits.pictures, time: busiest.p.name } }));

  // Desktop features left out of the iPad's renderer for now.
  if (show.output.warp || show.output.grade || show.output.edgeBlend) own.push(item('show.left-out', 'not-on-ipad', 'Output warp and colour', { values: { count: 1 } }));
  if (show.output.effects?.length) own.push(item('show.left-out', 'not-on-ipad', 'Output effects', { values: { count: show.output.effects.length } }));

  const set: Show = {
    ...base,
    id: `show-${manifest.id}`.slice(0, 120),
    name: manifest.name,
    clips,
    surfaces,
    mapping: true,
    showId: manifest.id,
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
