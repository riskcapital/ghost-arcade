/**
 * Plan first, then build. Before AI writes a deck it proposes a plan: the
 * story in a sentence, the slides (layout, title, points, what to show), and
 * up to three questions whose answers would make it better. The presenter
 * edits the plan, answers what they like, and only then is the deck built,
 * from exactly that plan.
 */
import { completeWithAI } from '../api/ai-client';
import type { DeckAiOptions } from './deckAi';
import type { DeckLayoutId } from './deckTypes';

export interface DeckPlanSlide {
  layout: DeckLayoutId;
  title: string;
  /** What the slide says, briefly. */
  points: string[];
  /** What it shows besides words: a number, a chart, a picture, a quote. */
  visual: string;
}

export interface DeckPlan {
  /** The story of the talk in a sentence. */
  story: string;
  slides: DeckPlanSlide[];
  /** What the AI would like to know (at most three). */
  questions: string[];
}

export interface PlanAnswer { question: string; answer: string }

const LAYOUTS: readonly DeckLayoutId[] = ['title', 'section', 'statement', 'bullets', 'agenda', 'split', 'image-left', 'image-full', 'kpi', 'kpi-row', 'chart', 'chart-insight', 'quote', 'walk-in', 'closing', 'blank'];
const MAX_SLIDES = 40;

const PLAN_SYSTEM = `You plan business presentations for Stage Presenter, a presentation tool used on stages and big screens.
Plan before anything is designed: the story first, then one idea per slide.
Reply with JSON only, no prose and no code fences:
{ "story": one sentence, "questions": up to 3 short questions whose answers would most improve the deck (none if the brief is clear), "slides": [ { "layout": one of ${LAYOUTS.map((l) => `"${l}"`).join(', ')}, "title": short, "points": up to 4 short phrases, "visual": what it shows besides words, e.g. "big number: 1.2M users", "column chart of revenue by year", "photo of the team", or "" } ] }.
Use "title" first and "closing" last; "section" to open each part; "kpi" or "kpi-row" for numbers, "chart" or "chart-insight" for data, "quote" for a customer's words. Prefer fewer, stronger slides.`;

export function planPrompt(brief: string, answers: PlanAnswer[] = [], current: DeckPlan | null = null): string {
  const parts = [`Brief: ${brief.trim()}`];
  const answered = answers.filter((a) => a.answer.trim());
  if (answered.length) parts.push(`Answers to your questions:\n${answered.map((a) => `- ${a.question} ${a.answer.trim()}`).join('\n')}`);
  if (current) parts.push(`The plan so far, as the presenter edited it (keep their changes):\n${JSON.stringify({ story: current.story, slides: current.slides })}`);
  parts.push(current || answered.length ? 'Give the revised plan. Ask again only what is still unclear.' : 'Give the plan.');
  return parts.join('\n\n');
}

function text(v: unknown, max: number): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

/** A plan from a model's reply, cleaned: known layouts, sane lengths. */
export function parsePlan(reply: string): DeckPlan {
  const body = String(reply ?? '').trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(body);
  const candidate = fenced ? fenced[1] : body;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('The reply had no plan in it.');
  const raw = JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
  const slides = (Array.isArray(raw.slides) ? raw.slides : []).slice(0, MAX_SLIDES).flatMap((s): DeckPlanSlide[] => {
    if (!s || typeof s !== 'object') return [];
    const o = s as Record<string, unknown>;
    const title = text(o.title, 140);
    if (!title) return [];
    return [{
      layout: LAYOUTS.includes(o.layout as DeckLayoutId) ? (o.layout as DeckLayoutId) : 'bullets',
      title,
      points: (Array.isArray(o.points) ? o.points : []).map((p) => text(p, 160)).filter(Boolean).slice(0, 6),
      visual: text(o.visual, 200),
    }];
  });
  if (!slides.length) throw new Error('The plan had no slides.');
  return {
    story: text(raw.story, 400),
    slides,
    questions: (Array.isArray(raw.questions) ? raw.questions : []).map((q) => text(q, 200)).filter(Boolean).slice(0, 3),
  };
}

export type DeckPlanResult = { ok: true; plan: DeckPlan } | { ok: false; error: string };

export async function planDeckWithAi(brief: string, options: DeckAiOptions, answers: PlanAnswer[] = [], current: DeckPlan | null = null): Promise<DeckPlanResult> {
  if (!brief.trim()) return { ok: false, error: 'Say what the presentation is about.' };
  try {
    const reply = await completeWithAI({ ...options, system: PLAN_SYSTEM, prompt: planPrompt(brief, answers, current), maxTokens: 4000 });
    return { ok: true, plan: parsePlan(reply.text) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** The brief that builds the deck: the presenter's plan, exactly, plus what they said. */
export function planBrief(brief: string, plan: DeckPlan, answers: PlanAnswer[] = []): string {
  const answered = answers.filter((a) => a.answer.trim());
  const slides = plan.slides.map((s, i) => {
    const lines = [`${i + 1}. [${s.layout}] ${s.title}`];
    for (const p of s.points) lines.push(`   - ${p}`);
    if (s.visual) lines.push(`   Show: ${s.visual}`);
    return lines.join('\n');
  }).join('\n');
  return [
    brief.trim(),
    answered.length ? `What the presenter told us:\n${answered.map((a) => `- ${a.question} ${a.answer.trim()}`).join('\n')}` : '',
    plan.story ? `The story: ${plan.story}` : '',
    `Build exactly these ${plan.slides.length} slides, in this order, with these layouts and titles (the presenter approved this plan). Write speaker notes for each.\n${slides}`,
  ].filter(Boolean).join('\n\n');
}
