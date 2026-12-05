import { describe, expect, it } from 'vitest';
import { parsePlan, planBrief, planPrompt } from './deckPlan';

const reply = '```json\n' + JSON.stringify({
  story: 'We doubled revenue by listening to customers.',
  questions: ['Who is the audience?', 'How long is the talk?', 'Any numbers to show?', 'A fourth one'],
  slides: [
    { layout: 'title', title: 'Q4 results', points: [] },
    { layout: 'kpi', title: 'Revenue', points: ['$14.2M', '+28%'], visual: 'big number: $14.2M' },
    { layout: 'nonsense', title: 'What we learned', points: ['Faster', 'Simpler'] },
    { layout: 'bullets', title: '' },
    { layout: 'closing', title: 'Thank you' },
  ],
}) + '\n```';

describe('plan first', () => {
  it('reads a plan from a reply, cleaned', () => {
    const plan = parsePlan(reply);
    expect(plan.story).toMatch(/doubled/);
    expect(plan.questions).toHaveLength(3);
    expect(plan.slides.map((s) => s.layout)).toEqual(['title', 'kpi', 'bullets', 'closing']);
    expect(plan.slides[1].visual).toBe('big number: $14.2M');
    expect(() => parsePlan('no plan here')).toThrow();
    expect(() => parsePlan('{"slides":[]}')).toThrow();
  });

  it('revising carries the answers and the presenter’s edits', () => {
    const plan = parsePlan(reply);
    plan.slides[0].title = 'Our best year';
    const prompt = planPrompt('Q4 results for the board', [{ question: 'Who is the audience?', answer: 'The board' }, { question: 'How long?', answer: ' ' }], plan);
    expect(prompt).toContain('The board');
    expect(prompt).not.toContain('How long?');
    expect(prompt).toContain('Our best year');
    expect(prompt).toMatch(/revised plan/);
  });

  it('builds from exactly the approved plan', () => {
    const plan = parsePlan(reply);
    const brief = planBrief('Q4 results', plan, [{ question: 'Who is the audience?', answer: 'The board' }]);
    expect(brief).toContain('Build exactly these 4 slides');
    expect(brief).toContain('2. [kpi] Revenue');
    expect(brief).toContain('Show: big number: $14.2M');
    expect(brief).toContain('The board');
  });
});
