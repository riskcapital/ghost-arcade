/**
 * Complete decks to start from: a theme, a background and slides written for
 * a purpose, ready to have their words changed.
 */
import { createSlide } from './deckLayouts';
import { DECK_THEMES, DECK_VERSION, type DeckChartElement, type DeckLayoutId, type DeckSlide, type DeckTransition, type PresentationDeck } from './deckTypes';

export interface DeckTemplate {
  id: string;
  name: string;
  description: string;
  themeId: string;
  slides: () => DeckSlide[];
}

/** A layout with its text elements' words replaced in order (null keeps one). */
function slide(layout: DeckLayoutId, texts: (string | null)[] = [], notes = '', edit?: (s: DeckSlide) => void): DeckSlide {
  const s = createSlide(layout);
  let i = 0;
  for (const el of s.elements) {
    if (el.kind !== 'text') continue;
    const t = texts[i++];
    if (t != null) el.text = t;
  }
  s.notes = notes;
  edit?.(s);
  return s;
}

function chartOf(s: DeckSlide): DeckChartElement | undefined {
  return s.elements.find((e): e is DeckChartElement => e.kind === 'chart');
}

export const DECK_TEMPLATES: readonly DeckTemplate[] = [
  {
    id: 'keynote',
    name: 'Keynote',
    description: 'A big-room talk: glowing dark stage, word-by-word titles.',
    themeId: 'midnight',
    slides: () => [
      slide('title', ['Annual keynote · 2027', 'The next chapter', 'Your name, your role'], 'Welcome everyone. Pause for the room.'),
      slide('statement', ['We set out to make the hard part effortless.']),
      slide('agenda', ['Agenda', 'Today', 'Where we are\nWhat we built\nWhat it means for you\nWhat comes next']),
      slide('image-left', ['Chapter one', 'Built for the moment', 'Every detail tuned for how people actually work.']),
      slide('kpi', ['Customers this year'], '', (s) => { const k = s.elements.find((e) => e.kind === 'kpi'); if (k && k.kind === 'kpi') Object.assign(k, { value: 1.2, decimals: 1, prefix: '', suffix: 'M', label: 'Teams using it every week', delta: '+3x on last year' }); }),
      slide('chart-insight', ['Growth', 'Momentum is building', 'Weekly active teams grew every single month.'], '', (s) => { const c = chartOf(s); if (c) Object.assign(c, { labels: ['Jan', 'Mar', 'May', 'Jul', 'Sep', 'Nov'], series: [{ name: 'Active teams (k)', values: [220, 310, 450, 610, 860, 1200] }], prefix: '', suffix: 'k', decimals: 0 }); }),
      slide('quote', ['“It feels like the tool finally gets out of the way.”', 'A customer, in their words']),
      slide('section', ['Thank you', 'Questions?']),
    ],
  },
  {
    id: 'launch',
    name: 'Product launch',
    description: 'Neon horizon, punchy reveals, big numbers.',
    themeId: 'neon',
    slides: () => [
      slide('title', ['Introducing', 'Product name', 'Available today']),
      slide('statement', ['Faster. Brighter. Yours.']),
      slide('image-full', ['Designed to be seen', 'Shown here on a 12 m LED wall']),
      slide('kpi-row', ['By the numbers'], '', (s) => {
        const ks = s.elements.filter((e) => e.kind === 'kpi');
        const set = [{ value: 2, suffix: 'x', label: 'Brighter' }, { value: 40, suffix: '%', label: 'Lighter' }, { value: 18, suffix: 'h', label: 'Battery' }];
        ks.forEach((k, i) => Object.assign(k, set[i]));
      }),
      slide('chart', ['Pre-orders in the first week'], '', (s) => { const c = chartOf(s); if (c) Object.assign(c, { labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], series: [{ name: 'Pre-orders (k)', values: [12, 19, 24, 31, 46, 58, 71] }], prefix: '', suffix: 'k', decimals: 0, highlight: 6 }); }),
      slide('quote', ['“The best one yet.”', 'Early reviewer']),
      slide('section', ['Get yours', 'example.com']),
    ],
  },
  {
    id: 'investor',
    name: 'Investor update',
    description: 'Calm, serious and clear: gold on deep navy.',
    themeId: 'executive',
    slides: () => [
      slide('title', ['Investor update · Q4', 'Company name', 'Prepared for the board']),
      slide('agenda', ['Agenda', 'Summary', 'Highlights\nFinancials\nPipeline\nAsks']),
      slide('kpi-row', ['Quarter at a glance'], '', (s) => {
        const ks = s.elements.filter((e) => e.kind === 'kpi');
        const set = [{ value: 4.8, decimals: 1, prefix: '$', suffix: 'M', label: 'ARR' }, { value: 132, suffix: '%', label: 'Net revenue retention' }, { value: 21, suffix: ' mo', label: 'Runway' }];
        ks.forEach((k, i) => Object.assign(k, set[i]));
      }),
      slide('chart-insight', ['Financials', 'Revenue up every quarter', 'Gross margin held at 78% while we scaled.']),
      slide('bullets', ['What we need', 'Two senior engineering hires\nIntroductions to retail partners\nGuidance on the European launch']),
      slide('section', ['Thank you', 'Discussion']),
    ],
  },
  {
    id: 'qbr',
    name: 'Business review',
    description: 'Bright and tidy for meeting rooms and screens.',
    themeId: 'studio',
    slides: () => [
      slide('title', ['Quarterly business review', 'Q4 results', 'Team name']),
      slide('kpi-row', ['Headline numbers']),
      slide('chart', ['Revenue by region'], '', (s) => { const c = chartOf(s); if (c) Object.assign(c, { chartType: 'bar', labels: ['North America', 'Europe', 'Asia Pacific', 'Latin America', 'Middle East'], series: [{ name: 'Revenue', values: [6.4, 4.1, 3.2, 1.1, 0.7] }], highlight: 0 }); }),
      slide('chart-insight', ['Trend', 'Steady growth through the year', 'Every month beat the same month last year.'], '', (s) => { const c = chartOf(s); if (c) Object.assign(c, { chartType: 'line', labels: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], series: [{ name: 'This year', values: [9, 10, 10.6, 11, 11.8, 12, 12.7, 13.1, 13.4, 13.9, 14, 14.2] }, { name: 'Last year', values: [7, 7.4, 7.9, 8.2, 8.4, 8.9, 9.1, 9.4, 9.6, 10.1, 10.4, 11] }] }); }),
      slide('bullets', ['Next quarter', 'Launch in two new markets\nCut onboarding time in half\nHire the support team']),
    ],
  },
  {
    id: 'pitch',
    name: 'Creative pitch',
    description: 'Warm silk background, editorial pacing.',
    themeId: 'ember',
    slides: () => [
      slide('title', ['For client name', 'The idea', 'Studio name']),
      slide('statement', ['What if the room itself told the story?']),
      slide('image-left', ['The concept', 'Light as the narrator', 'Projection, sound and motion working as one piece.']),
      slide('split', ['How it works', 'Guests arrive into darkness. The space wakes up around them.', 'Each room answers to sound and movement, so no two visits match.']),
      slide('quote', ['“People will talk about this for years.”', 'What we want them to say']),
      slide('section', ['Next steps', 'Let’s build it']),
    ],
  },
  {
    id: 'talk',
    name: 'Conference talk',
    description: 'Aurora background, clear sections, room for stories.',
    themeId: 'aurora',
    slides: () => [
      slide('title', ['Conference name · Track', 'Talk title', 'Speaker name']),
      slide('section', ['Part one', 'The problem']),
      slide('bullets', ['What we kept seeing', 'Teams drowning in tools\nWork that never ships\nNobody owning the outcome']),
      slide('image-full', ['A day in the life', 'Photo from the field study']),
      slide('statement', ['Less, but better.']),
      slide('quote', ['“Simplicity is the ultimate sophistication.”', 'Often attributed to Leonardo da Vinci']),
      slide('section', ['Thanks', '@yourhandle']),
    ],
  },
  {
    id: 'data',
    name: 'Data story',
    description: 'Terminal green on black, charts first.',
    themeId: 'terminal',
    slides: () => [
      slide('title', ['Report · 2027', 'What the data says', 'Analytics team']),
      slide('chart', ['Where the time goes'], '', (s) => { const c = chartOf(s); if (c) Object.assign(c, { chartType: 'donut', labels: ['Building', 'Meetings', 'Reviews', 'Support'], series: [{ name: 'Hours a week', values: [18, 11, 6, 5] }], prefix: '', suffix: 'h', decimals: 0, highlight: 1 }); }),
      slide('chart-insight', ['Trend', 'Response time halved', 'Median first response fell from 9 to 4 hours.'], '', (s) => { const c = chartOf(s); if (c) Object.assign(c, { chartType: 'area', labels: ['W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7', 'W8'], series: [{ name: 'Hours', values: [9, 8.4, 7.9, 6.8, 6, 5.1, 4.6, 4] }], prefix: '', suffix: 'h', decimals: 1 }); }),
      slide('chart', ['Goals reached'], '', (s) => { const c = chartOf(s); if (c) Object.assign(c, { chartType: 'progress', labels: ['Uptime', 'Satisfaction', 'Adoption', 'Coverage'], series: [{ name: 'Progress', values: [99.9, 92, 74, 61] }], prefix: '', suffix: '%', decimals: 0, highlight: -1 }); }),
      slide('statement', ['Measure what matters.']),
    ],
  },
  {
    id: 'stage',
    name: 'Over the stage',
    description: 'See-through slides over your live visuals and mapping.',
    themeId: 'stage',
    slides: () => [
      slide('title', ['Live', 'Event name', 'Tonight']),
      slide('statement', ['Welcome to the show.']),
      slide('kpi', ['Tonight']),
      slide('quote', ['“Music is the space between the notes.”', 'Claude Debussy']),
    ],
  },
  {
    id: 'boardroom',
    name: 'Boardroom',
    description: 'Paper and ink: quiet, printable, serious.',
    themeId: 'paper',
    slides: () => [
      slide('title', ['Board meeting', 'Strategy for 2027', 'Leadership team']),
      slide('agenda', ['Agenda', 'Today', 'Context\nOptions\nRecommendation\nDecision']),
      slide('split', ['Two paths', 'Grow the core: lower risk, steady returns.', 'Enter new markets: higher risk, larger prize.']),
      slide('chart', ['Projected revenue'], '', (s) => { const c = chartOf(s); if (c) Object.assign(c, { labels: ['2025', '2026', '2027', '2028'], series: [{ name: 'Core', values: [10, 11.5, 13, 14.2] }, { name: 'New markets', values: [0, 1.2, 3.6, 7.5] }], stacked: true, highlight: -1 }); }),
      slide('bullets', ['Recommendation', 'Fund both, weighted 70/30\nReview at mid-year\nKill criteria agreed up front']),
    ],
  },
];

export function deckFromTemplate(template: DeckTemplate, aspect = { width: 1920, height: 1080 }): PresentationDeck {
  const theme = DECK_THEMES.find((t) => t.id === template.themeId) ?? DECK_THEMES[0];
  return {
    version: DECK_VERSION,
    name: template.name,
    aspect: { ...aspect },
    theme: structuredClone(theme),
    slides: template.slides().map((s) => (TEMPLATE_TRANSITIONS[s.layout] ? { ...s, transition: TEMPLATE_TRANSITIONS[s.layout] } : s)),
  };
}

/** Templates arrive with transitions that suit each kind of slide. */
const TEMPLATE_TRANSITIONS: Partial<Record<DeckSlide['layout'], DeckTransition>> = {
  section: 'light-sweep',
  statement: 'dissolve',
  'image-full': 'zoom',
  quote: 'dissolve',
  kpi: 'zoom',
  closing: 'light-sweep',
};

