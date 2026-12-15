/**
 * Export for iPad, pre-flight wording (spec 5.2, 5.3): the desktop's sentences for report codes
 * the shared templates do not have yet, each code's category, and the codes the iPad now runs.
 *
 * The shared schema's `IPAD_REPORT_TEMPLATES` always wins; the table here only fills gaps,
 * so once the iPad adds a code to the shared file both sides read the same words.
 */
import { IPAD_REPORT_TEMPLATES, ipadReportText, formatShowTime, type IpadReportCategory, type IpadReportItem } from '../ipadShowSchema';

/** Sentences for codes the shared templates lack. Plain words, `{subject}` first. */
export const DESKTOP_REPORT_TEMPLATES: Readonly<Record<string, string>> = {
  'mask.dropped': '{subject}: some of its masks are left out ({count}).',
  'output.surface-clamped': '{subject} reaches past the edge of the picture. The part outside is cut off.',
  'output.warp-simplified': '{subject}: the projector warp moves by up to {px} px.',
  'output.warp-unsolved': '{subject}: part of the projector warp can’t be matched ({count} points). Check it on the wall.',
  'deck.group-feed': '{subject} shows the VJ mix instead of its VJ group.',
  'deck.row-mapped': '{subject} shows VJ layer {deck} instead of layer {row}.',
  'geometry.shape-follow-approximated': '{subject}: its shape follows the picture less closely.',
  'shader.uncertain': '{subject} may not draw on every iPad.',
  'look.dropped': '{subject}: its edge effects are left out.',
};

/** Each known code's category, for items that arrive without a valid one. */
const CODE_CATEGORY: Readonly<Record<string, IpadReportCategory>> = {
  'content.live-input': 'wont-show',
  'shader.compile-failed': 'wont-show',
  'output.surface-outside': 'wont-show',
  'limit.pictures-at-once': 'limit',
  'limit.videos-at-once': 'limit',
  'limit.surfaces': 'limit',
  'shader.heavy': 'limit',
  'content.prerendered': 'prerendered',
  'shader.fallback': 'prerendered',
  'show.left-out': 'not-on-ipad',
  'feature.unknown': 'not-on-ipad',
  'media.missing': 'missing',
  'media.unreadable': 'missing',
};

/** Codes whose category is fixed whatever the emitter said (a surface outside the picture stays dark). */
const CATEGORY_OVERRIDE: Readonly<Record<string, IpadReportCategory>> = {
  'output.surface-outside': 'wont-show',
};

const CATEGORIES: readonly IpadReportCategory[] = ['wont-show', 'limit', 'looks-different', 'prerendered', 'not-on-ipad', 'missing'];

export function categoryOf(item: Pick<IpadReportItem, 'code' | 'category'>): IpadReportCategory {
  const forced = CATEGORY_OVERRIDE[item.code];
  if (forced) return forced;
  if (CATEGORIES.includes(item.category)) return item.category;
  return CODE_CATEGORY[item.code] ?? 'looks-different';
}

/**
 * What the iPad runs now (brief, "Schema status from the iPad branch"): output corners, grade,
 * edge blend and rotation, output effects it has, colour layers, a package's own shaders,
 * the soundtrack, per-surface crossfades and Live sections. An item about any of them is
 * stale wherever it came from, and is never shown.
 */
const NOW_RUNS_CODES: ReadonlySet<string> = new Set([
  'content.color',
  'output.corners', 'output.grade', 'output.edge-blend', 'output.rotation',
  'show.soundtrack', 'show.crossfade', 'section.live', 'shader.package-source',
]);
const NOW_RUNS_LEFT_OUT = /\b(soundtrack|music|crossfades?|live sections?|colou?r layers?|output (warp|corners|grade|edge blend|rotation)|edge blend|projector (grade|rotation))\b/i;

export function iPadNowRuns(item: Pick<IpadReportItem, 'code' | 'subject'>): boolean {
  if (NOW_RUNS_CODES.has(item.code)) return true;
  return item.code === 'show.left-out' && NOW_RUNS_LEFT_OUT.test(item.subject);
}

/** True when the shared file or this module has a sentence for the code. */
export function hasTemplate(code: string): boolean {
  return code in IPAD_REPORT_TEMPLATES || code in DESKTOP_REPORT_TEMPLATES;
}

/** The template a code reads with. */
export function templateOf(code: string): string {
  return IPAD_REPORT_TEMPLATES[code] ?? DESKTOP_REPORT_TEMPLATES[code] ?? '{subject}';
}

const BLEND_NAMES: Readonly<Record<string, string>> = {
  softlight: 'Soft Light', hardlight: 'Hard Light', 'color-dodge': 'Colour Dodge', 'color-burn': 'Colour Burn',
  'linear-light': 'Linear Light', 'vivid-light': 'Vivid Light', 'pin-light': 'Pin Light', 'hard-mix': 'Hard Mix', color: 'Colour',
};

/** 'color-dodge' → 'Colour Dodge'. */
export function blendName(mode: string): string {
  return BLEND_NAMES[mode] ?? mode.split(/[-_\s]+/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

/** 'datamoshLite' → 'Datamosh Lite': an effect type id is never shown as is. */
export function wordsFromId(id: string): string {
  if (!/^[a-z][A-Za-z0-9]*$/.test(id)) return id;
  const words = id.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** "Booth", "Booth and Floor", "Booth, Floor and Ring", "Booth, Floor and 3 more". */
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} more`;
}

/** A sentence about several things at once: "Logo and Floor sit outside the picture." */
export function pluralSentence(text: string, subject: string): string {
  if (!text.startsWith(subject)) return text;
  let rest = text.slice(subject.length);
  if (rest.startsWith(':')) return subject + rest.replace(/\bits\b/g, 'their');
  rest = rest.replace(/^ (\w+)/, (whole, verb: string) => {
    if (verb === 'is') return ' are';
    if (verb === 'has') return ' have';
    if (/(ch|sh|ss|x)es$/.test(verb)) return ` ${verb.slice(0, -2)}`;
    if (/[^s]s$/.test(verb)) return ` ${verb.slice(0, -1)}`;
    return whole;
  });
  return subject + rest.replace(/\bIts\b/g, 'Their').replace(/\bits\b/g, 'their');
}

export interface TextContext {
  /** Surface id → the user's name for it. */
  surfaceName?: (id: string) => string | undefined;
  /** Effect type → its label (the desktop's effect list); falls back to words from the id. */
  effectLabel?: (type: string) => string | undefined;
}

/**
 * The on-screen sentence for an item: shared template first, then the desktop's; surface ids
 * and effect ids turned into the user's names; times as m:ss.
 */
export function preflightText(item: Pick<IpadReportItem, 'code' | 'subject' | 'values' | 'where'>, ctx: TextContext = {}): string {
  const values: Record<string, string | number> = { ...(item.values ?? {}) };
  if (typeof values.effect === 'string') values.effect = ctx.effectLabel?.(values.effect) ?? wordsFromId(values.effect);
  const where = item.where ? { ...item.where } : undefined;
  if (where?.surface) where.surface = ctx.surfaceName?.(where.surface) ?? where.surface;
  const shown = { code: item.code, subject: item.subject, values, ...(where ? { where } : {}) };
  if (item.code in IPAD_REPORT_TEMPLATES) return ipadReportText(shown);
  const all: Record<string, string | number> = { ...values, subject: item.subject };
  if (where?.time && all.time === undefined) all.time = formatShowTime(where.time[0]);
  if (where?.surface && all.surface === undefined) all.surface = where.surface;
  return templateOf(item.code).replace(/\{([a-z]+)\}/gi, (whole, key: string) => (all[key] !== undefined ? String(all[key]) : whole));
}
