/**
 * Export for iPad, pre-flight report (D7; spec 5): the "Before you export" list.
 *
 * Takes the exporter's plan (D1, with the geometry items D2 adds), any items main adds (missing
 * or unreadable media) and the project, adds what the capabilities file predicts (shaders per
 * tier, heavy and removed shaders, voices, effects and their settings, Looks, strokes, fills,
 * blend modes) and what compiling the package's own shaders shows, then merges, folds repeats
 * and groups everything into the dialog's categories in plain words.
 *
 * Pure apart from the optional shader compiler; the dialog calls it again whenever an option
 * changes (a new plan for a new target or Screen).
 */
import { IPAD_REPORT_CATEGORIES, IPAD_TIER_LIMITS, type IpadReportCategory, type IpadReportItem, type IpadShow, type IpadSurfaceState } from '../ipadShowSchema';
import capabilities from '../ipadCapabilities.json';
import { checkShaderSource, type ShaderCheck, type ShaderCompiler } from './preflightShaders';
import { blendName, categoryOf, iPadNowRuns, joinNames, pluralSentence, preflightText, templateOf } from './preflightText';
import type { ExportedProject, IpadExportPlan, IpadExportTier } from './types';

export { webgl1ShaderCompiler, type ShaderCompiler, type ShaderCheck } from './preflightShaders';
export { DESKTOP_REPORT_TEMPLATES } from './preflightText';

const SHADERS = capabilities.shaders;
const RUNNABLE = new Set<string>(SHADERS.runnable);
const HEAVY = new Set<string>(SHADERS.heavy);
const VOICES = new Set<string>(SHADERS.voices);
const EFFECTS = capabilities.effects as Record<string, { label: string; params: string[] }>;
const LOOKS = new Set<string>(capabilities.looks);
/** The plan's id for a hand-made edge-effect stack (the exporter's CUSTOM_LOOK_ID). */
const CUSTOM_LOOK = 'custom';
const STROKES = new Set<string>(capabilities.strokes);
const FILLS = new Set<string>(capabilities.fills);
const BLENDS = new Set<string>(capabilities.blendModes);

/** The one thing a line lets the user do on the desktop. */
export type PreflightAction = 'pre-render' | 'choose-screen';

export const PREFLIGHT_ACTION_LABELS: Readonly<Record<PreflightAction, string>> = {
  'pre-render': 'Pre-render it',
  'choose-screen': 'Choose another Screen',
};

/** A shader that gets a pre-rendered fallback video (D1 sets `fallback`, D4 renders it). */
export interface ShaderFallback {
  media: string;
  name: string;
  reason: 'heavy' | 'compile-failed' | 'uncertain';
  surfaces: string[];
}

export interface PreflightInput {
  /** The exporter's plan for the current options (show, report, media work list, stats). */
  plan?: Pick<IpadExportPlan, 'show' | 'report' | 'media'> & Partial<Pick<IpadExportPlan, 'stats'>> | null;
  /** Items from elsewhere: main's `media.missing` / `media.unreadable`, a geometry pass run apart. */
  items?: readonly IpadReportItem[];
  /** The project (`exportProject().project`), for what the plan does not carry: edge-effect stacks. */
  project?: ExportedProject['project'] | null;
  options?: {
    /** "Every iPad" ('all', default) or "M-series iPad Pro" ('high'). */
    tier?: IpadExportTier;
    /** Content the iPad can't run: pre-render (default) or leave out. Also decides shader fallbacks. */
    prerender?: 'video' | 'leave';
    /** Screens in the project: "Choose another Screen" only makes sense with more than one. */
    screens?: number;
  };
  /** Compiles the package's own shaders (`webgl1ShaderCompiler()` in the app). Omitted or null:
   *  they are not checked and get a fallback video, as an uncertain shader does. */
  compiler?: ShaderCompiler | null;
  /** The desktop's default settings of an effect (`getDefaultEffectParams`): settings the iPad
   *  lacks are reported only when they differ from these. Without it they are not reported. */
  effectDefaults?: (type: string) => Record<string, unknown> | undefined;
  /** The desktop's label of an effect type, for items that name one. */
  effectLabel?: (type: string) => string | undefined;
}

export interface PreflightLine {
  /** Stable key for the list. */
  id: string;
  /** The report code (report.json only, never on screen). */
  code: string;
  category: IpadReportCategory;
  /** The sentence, in the user's words. */
  text: string;
  /** What the line names; more than one when repeats were folded (the expandable list). */
  subjects: string[];
  action: PreflightAction | null;
  actionLabel: string | null;
  /** Show time span the line is about, seconds. */
  time?: [number, number];
  /** The report items behind the line (for the action's target: surfaces, media). */
  items: IpadReportItem[];
}

export interface PreflightGroup {
  category: IpadReportCategory;
  title: string;
  lines: PreflightLine[];
  /** Report items in the group (folded lines count each item). */
  count: number;
}

export interface PreflightModel {
  /** Non-empty groups in screen order. */
  groups: PreflightGroup[];
  counts: { items: number; lines: number; actions: number; byCategory: Record<IpadReportCategory, number> };
  /** "18 surfaces, 3 presets, the Show, the Timeline, their sections and the cue list run as on the desktop." */
  runsAsDesktop: string | null;
  /** The merged items, sorted, for report.json. */
  report: IpadReportItem[];
  /** Shaders that should carry a pre-rendered fallback video. */
  fallbacks: ShaderFallback[];
  /** What compiling each of the package's shaders showed, by media id. */
  shaders: Record<string, ShaderCheck>;
}

// ── Predictions ─────────────────────────────────────────────────────────

/** Every surface state in the show: presets and program segments. */
function allStates(show: IpadShow): IpadSurfaceState[] {
  return [...show.presets.flatMap((p) => p.states), ...show.programs.flatMap((p) => p.tracks.flatMap((t) => t.segments.map((g) => g.state)))];
}

/** What compiling and the capabilities file say about each shader in the show. */
export function checkPlanShaders(plan: Pick<IpadExportPlan, 'show' | 'media'>, compiler: ShaderCompiler | null | undefined): Record<string, ShaderCheck> {
  const text = new Map(plan.media.filter((w) => w.kind === 'shader' && w.text).map((w) => [w.id, w.text as string]));
  const out: Record<string, ShaderCheck> = {};
  for (const m of plan.show.media) {
    if (m.kind !== 'shader') continue;
    const path = m.libraryPath;
    if (path && RUNNABLE.has(path)) out[m.id] = { status: 'library' };
    else if (path && HEAVY.has(path)) out[m.id] = { status: 'heavy' };
    else {
      // Not in the iPad's library (own, edited, or removed there): the iPad compiles the source.
      const source = text.get(m.id);
      out[m.id] = source ? checkShaderSource(source, compiler ?? null) : { status: 'uncertain', reasons: ['no-source'] };
    }
  }
  return out;
}

interface Predicted { items: IpadReportItem[]; fallbacks: ShaderFallback[]; shaders: Record<string, ShaderCheck> }

function predictShaders(plan: Pick<IpadExportPlan, 'show' | 'media'>, input: PreflightInput, name: (id: string) => string): Predicted {
  const tier = input.options?.tier ?? 'all';
  const prerender = (input.options?.prerender ?? 'video') === 'video';
  const usedBy = new Map(plan.media.map((w) => [w.id, w.usedBy ?? []]));
  const shaders = checkPlanShaders(plan, input.compiler);
  const items: IpadReportItem[] = [];
  const fallbacks: ShaderFallback[] = [];
  for (const m of plan.show.media) {
    const surfaces = usedBy.get(m.id) ?? [];
    const where = surfaces.length ? { where: { surface: surfaces[0] } } : {};
    if (m.kind === 'voice') {
      // The iPad's own voices; one it doesn't have can't be drawn.
      if (!VOICES.has(m.libraryPath)) items.push({ code: 'shader.compile-failed', category: 'wont-show', subject: m.name, ...where, fix: 'pre-render' });
      continue;
    }
    if (m.kind !== 'shader') continue;
    const check = shaders[m.id];
    const fallback = (reason: ShaderFallback['reason']) => {
      fallbacks.push({ media: m.id, name: m.name, reason, surfaces: surfaces.map(name) });
      items.push({ code: 'shader.fallback', category: 'prerendered', subject: m.name, ...where });
    };
    switch (check?.status) {
      case 'heavy':
        if (tier === 'high') break;
        if (prerender) fallback('heavy');
        else items.push({ code: 'shader.heavy', category: 'limit', subject: m.name, ...where, fix: 'pre-render' });
        break;
      case 'failed':
        if (prerender) fallback('compile-failed');
        else items.push({ code: 'shader.compile-failed', category: 'wont-show', subject: m.name, ...where, values: { message: check.message ?? '' }, fix: 'pre-render' });
        break;
      case 'uncertain':
        if (prerender) fallback('uncertain');
        else items.push({ code: 'shader.uncertain', category: 'looks-different', subject: m.name, ...where, values: { reason: (check.reasons ?? []).join(',') }, fix: 'pre-render' });
        break;
      default:
        break;
    }
  }
  return { items, fallbacks, shaders };
}

const sameValue = (a: unknown, b: unknown) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-6 : JSON.stringify(a) === JSON.stringify(b));

function predictStates(show: IpadShow, input: PreflightInput, name: (id: string) => string): IpadReportItem[] {
  const items: IpadReportItem[] = [];
  const effectCheck = (subject: string, effects: IpadSurfaceState['effects'], surface?: string) => {
    for (const e of effects ?? []) {
      const where = surface ? { where: { surface } } : {};
      const cap = EFFECTS[e.type];
      if (!cap) { items.push({ code: 'effect.missing', category: 'looks-different', subject, ...where, values: { effect: e.type } }); continue; }
      if (e.blend && !BLENDS.has(e.blend)) items.push({ code: 'blend.approximated', category: 'looks-different', subject, ...where, values: { from: blendName(e.blend), to: 'Normal' } });
      const defaults = input.effectDefaults?.(e.type);
      if (!defaults) continue;
      const known = new Set(cap.params);
      const lost = Object.entries(e.params ?? {}).filter(([k, v]) => !known.has(k) && k in defaults && !sameValue(v, defaults[k]));
      if (lost.length) items.push({ code: 'effect.params-dropped', category: 'looks-different', subject, ...where, values: { effect: e.type } });
    }
  };
  for (const s of allStates(show)) {
    const subject = name(s.surface);
    if (s.blend && !BLENDS.has(s.blend)) items.push({ code: 'blend.approximated', category: 'looks-different', subject, values: { from: blendName(s.blend), to: 'Normal' } });
    effectCheck(subject, s.effects, s.surface);
    if (s.look && s.look.id !== CUSTOM_LOOK && !LOOKS.has(s.look.id)) items.push({ code: 'look.dropped', category: 'looks-different', subject });
  }
  effectCheck('The projector output', show.output.effects);
  return items;
}

interface EdgeStack { enabled?: boolean; effects?: Array<{ enabled?: boolean; stroke?: { type?: string }; fill?: { type?: string } }>; look?: { id?: string } }
interface LayerLike { id?: string; name?: string; surfaceId?: string; edgeEffects?: EdgeStack | null }

/** The editor's layers, then every preset's. */
function projectLayers(project: PreflightInput['project']): LayerLike[] {
  if (!project) return [];
  const layers: LayerLike[] = [...(Array.isArray(project.layers) ? project.layers : [])] as LayerLike[];
  for (const c of (project.vjMode?.compositions ?? []) as Array<{ layers?: unknown[] }>) if (Array.isArray(c?.layers)) layers.push(...(c.layers as LayerLike[]));
  return layers.filter((l) => l && typeof l === 'object');
}

/** Gallery Looks: the iPad plays the Look by id; strokes or fills in it that the iPad doesn't draw
 *  are `look.part-dropped`. Hand-made stacks (and unknown Look ids) travel as the plan's
 *  `custom` look, and the exporter reports what of them is left out itself. */
function predictEdgeEffects(project: NonNullable<PreflightInput['project']>): IpadReportItem[] {
  const items: IpadReportItem[] = [];
  for (const layer of projectLayers(project)) {
    const ee = layer.edgeEffects;
    if (!ee || ee.enabled === false) continue;
    const on = (ee.effects ?? []).filter((e) => e && e.enabled !== false);
    if (!on.length) continue;
    const subject = layer.name || 'Layer';
    if (!ee.look?.id || !LOOKS.has(ee.look.id)) continue;
    if (on.some((e) => (e.stroke?.type && !STROKES.has(e.stroke.type)) || (e.fill?.type && !FILLS.has(e.fill.type)))) {
      items.push({ code: 'look.part-dropped', category: 'looks-different', subject });
    }
  }
  return items;
}

// ── Merging and grouping ────────────────────────────────────────────────

const ORDER = IPAD_REPORT_CATEGORIES.map((c) => c.id);

/** Codes listed one line each: show control left out (spec 5.2, counts one line each) and
 *  pre-rendered videos (each has its own length and its own "Pre-render it" settings). */
const NO_FOLD: ReadonlySet<string> = new Set(['show.left-out', 'content.prerendered']);

function sortKey(a: IpadReportItem, b: IpadReportItem): number {
  return ORDER.indexOf(a.category) - ORDER.indexOf(b.category) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0)
    || ((a.where?.time?.[0] ?? 0) - (b.where?.time?.[0] ?? 0)) || (a.subject < b.subject ? -1 : a.subject > b.subject ? 1 : 0);
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stable((value as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(value);
}

/**
 * Everyone's items as one list: categories checked, stale items about what the iPad now runs
 * dropped, limit items checked against the target tier, exact repeats removed.
 */
export function mergeReportItems(lists: ReadonlyArray<readonly IpadReportItem[]>, tier: IpadExportTier = 'all'): IpadReportItem[] {
  const limits = IPAD_TIER_LIMITS[tier === 'high' ? 'high' : 'balanced'];
  const seen = new Set<string>();
  const out: IpadReportItem[] = [];
  for (const list of lists) for (const raw of list) {
    if (!raw || typeof raw.code !== 'string' || iPadNowRuns(raw)) continue;
    let item: IpadReportItem = { ...raw, category: categoryOf(raw), subject: typeof raw.subject === 'string' && raw.subject ? raw.subject : 'Something' };
    if (item.code.startsWith('limit.')) {
      // A plan made for the other target: keep only what is over this target's limit.
      const max = item.code === 'limit.surfaces' ? limits.surfaces : item.code === 'limit.videos-at-once' ? limits.videos : limits.pictures;
      const count = Number(item.values?.count);
      if (Number.isFinite(count) && count <= max) continue;
      item = { ...item, values: { ...(item.values ?? {}), max } };
      if (tier === 'high' && item.fix === 'target-high') { const { fix: _fix, ...rest } = item; item = rest; }
    }
    const key = stable({ code: item.code, subject: item.subject, where: item.where ?? null, values: item.values ?? null });
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out.sort(sortKey);
}

function actionOf(item: IpadReportItem, screens: number): PreflightAction | null {
  if (item.fix === 'pre-render') return 'pre-render';
  if (item.fix === 'choose-screen' || item.code === 'output.surface-outside' || item.code === 'output.surface-clamped') return screens > 1 ? 'choose-screen' : null;
  return null;
}

/** "18 surfaces, 3 presets, the Show, the Timeline, their sections and the cue list run as on the desktop." */
function runsLine(show: IpadShow): string | null {
  const parts: string[] = [];
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  if (show.surfaces.length) parts.push(n(show.surfaces.length, 'surface', 'surfaces'));
  if (show.presets.length) parts.push(n(show.presets.length, 'preset', 'presets'));
  for (const p of show.programs) parts.push(`the ${p.label}`);
  if (show.programs.some((p) => p.sections.length)) parts.push(show.programs.length > 1 ? 'their sections' : 'its sections');
  if (show.cues?.length) parts.push('the cue list');
  if (!parts.length) return null;
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
  const one = parts.length === 1 && (/^1 /.test(parts[0]) || /^the \w+$/.test(parts[0]));
  return `${list.charAt(0).toUpperCase()}${list.slice(1)} run${one ? 's' : ''} as on the desktop.`;
}

/** The "Before you export" model. */
export function buildPreflight(input: PreflightInput): PreflightModel {
  const plan = input.plan ?? null;
  const tier = input.options?.tier ?? 'all';
  const screens = input.options?.screens ?? 1;
  const surfaceNames = new Map<string, string>();
  for (const l of projectLayers(input.project)) {
    const id = l.surfaceId || l.id;
    if (id && l.name && !surfaceNames.has(id)) surfaceNames.set(id, l.name);
  }
  for (const s of plan?.show.surfaces ?? []) surfaceNames.set(s.id, s.name);
  const name = (id: string) => surfaceNames.get(id) ?? id;

  const predicted: Predicted = plan ? predictShaders(plan, input, name) : { items: [], fallbacks: [], shaders: {} };
  const lists: IpadReportItem[][] = [plan?.report ?? [], [...(input.items ?? [])], predicted.items];
  if (plan) lists.push(predictStates(plan.show, input, name));
  if (input.project) lists.push(predictEdgeEffects(input.project));
  const report = mergeReportItems(lists, tier);

  // Fold repeats: same code, values, place and action → one line naming every subject.
  const textCtx = { surfaceName: (id: string) => surfaceNames.get(id), effectLabel: input.effectLabel };
  const lines = new Map<string, PreflightLine>();
  for (const item of report) {
    const action = actionOf(item, screens);
    const template = templateOf(item.code);
    const surfaceKey = template.includes('{surface}') ? name(item.where?.surface ?? '') : '';
    const fold = !NO_FOLD.has(item.code);
    const key = stable({ i: fold ? null : item.subject, c: item.code, k: item.category, v: item.values ?? null, s: surfaceKey, t: item.where?.time ?? null, p: item.where?.preset ?? null, a: action });
    const line = lines.get(key);
    if (line) {
      line.items.push(item);
      if (!line.subjects.includes(item.subject)) line.subjects.push(item.subject);
      continue;
    }
    lines.set(key, {
      id: key, code: item.code, category: item.category, text: '', subjects: [item.subject], action,
      actionLabel: action ? PREFLIGHT_ACTION_LABELS[action] : null, ...(item.where?.time ? { time: item.where.time } : {}), items: [item],
    });
  }
  for (const line of lines.values()) {
    const first = line.items[0];
    const subject = joinNames(line.subjects);
    const text = preflightText({ ...first, subject }, textCtx);
    line.text = line.subjects.length > 1 ? pluralSentence(text, subject) : text;
  }

  const groups: PreflightGroup[] = [];
  const byCategory = Object.fromEntries(ORDER.map((c) => [c, 0])) as Record<IpadReportCategory, number>;
  for (const cat of IPAD_REPORT_CATEGORIES) {
    const catLines = [...lines.values()].filter((l) => l.category === cat.id);
    if (!catLines.length) continue;
    const count = catLines.reduce((n, l) => n + l.items.length, 0);
    byCategory[cat.id] = count;
    groups.push({ category: cat.id, title: cat.title, lines: catLines, count });
  }
  const all = groups.flatMap((g) => g.lines);
  return {
    groups,
    counts: { items: report.length, lines: all.length, actions: all.filter((l) => l.action).length, byCategory },
    runsAsDesktop: plan ? runsLine(plan.show) : null,
    report,
    fallbacks: predicted.fallbacks,
    shaders: predicted.shaders,
  };
}

