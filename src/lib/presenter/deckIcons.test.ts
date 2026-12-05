import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import { unzipSync, strFromU8 } from 'fflate';
import { cleanIconNodes, fillIconDrawings, findIcon, iconEntries, iconForLook, iconSvgFile, loadIconDrawings, loadIconIndex, loadIconSet, searchIcons } from './deckIcons';
import { normalizeDeck } from './deckNormalize';
import { buildDeckPage, deckForPage } from './deckPage';
import { deckPowerPoint } from './deckExport';

const ICONS = path.join('src', 'lib', 'presenter', 'icons');

describe('icons', () => {
  it('keeps only shapes, their attributes and numbers: nothing that could run', () => {
    const nodes = cleanIconNodes([
      ['path', { d: 'M4 12h16', onload: 'alert(1)' }],
      ['script', { d: 'M0 0' }],
      ['circle', { cx: 12, cy: '12', r: '4', style: 'fill:red' }],
      ['path', { d: 'javascript:alert(1)' }],
      ['rect', { x: '2', y: '"><script>', width: '4' }],
      'nonsense',
    ]);
    expect(nodes).toEqual([['path', { d: 'M4 12h16' }], ['circle', { cx: '12', cy: '12', r: '4' }], ['rect', { x: '2', width: '4' }]]);
    expect(iconSvgFile(nodes, '#ff0000')).toContain('stroke="#ff0000"');
    expect(iconSvgFile(nodes, 'red;x')).toContain('stroke="#ffffff"');
  });

  it('a filled shape says so, and how its holes are cut; nothing else gets through', () => {
    expect(cleanIconNodes([
      ['path', { d: 'M0 0h4v4z', paint: 'fill', 'fill-rule': 'evenodd' }],
      ['path', { d: 'M0 0h4', paint: 'url(#x)', 'fill-rule': 'evenodd' }],
      ['path', { d: 'M0 0h4', paint: 'fill', 'fill-rule': 'inherit;x' }],
    ])).toEqual([['path', { d: 'M0 0h4v4z', paint: 'fill', 'fill-rule': 'evenodd' }], ['path', { d: 'M0 0h4' }], ['path', { d: 'M0 0h4', paint: 'fill' }]]);
  });

  it('finds icons by name and by meaning', async () => {
    const set = await loadIconSet();
    expect(set.length).toBeGreaterThan(2000);
    expect(set.every((i) => i.set === 'lucide' && i.nodes?.length)).toBe(true);
    expect(searchIcons(set, 'rocket')[0].name).toBe('rocket');
    expect(searchIcons(set, 'money').some((i) => /dollar|banknote|coins|wallet|piggy/.test(i.name))).toBe(true);
    expect(searchIcons(set, '').slice(0, 5).every((i) => i.name)).toBe(true);
    expect(searchIcons(set, 'zzzznotathing')).toEqual([]);
  });

  it('a model names an icon and the app draws it; an unknown one is dropped', async () => {
    const raw = await fillIconDrawings({ slides: [{ elements: [
      { kind: 'icon', name: 'rocket', badge: 'circle', rect: { x: 0.1, y: 0.1, w: 0.1, h: 0.1 } },
      { kind: 'icon', name: 'Shield Check', rect: { x: 0.3, y: 0.1, w: 0.1, h: 0.1 } },
      { kind: 'icon', name: 'qqqq-no-such', rect: { x: 0.5, y: 0.1, w: 0.1, h: 0.1 } },
      { kind: 'icon', name: 'tabler:rocket', look: '3d', rect: { x: 0.7, y: 0.1, w: 0.1, h: 0.1 } },
    ] }] }, null);
    const { deck, problems } = normalizeDeck(raw);
    const icons = deck.slides[0].elements;
    expect(icons.map((e) => e.kind === 'icon' && e.name)).toEqual(['rocket', 'Shield Check', 'tabler:rocket']);
    expect(icons[0]).toMatchObject({ kind: 'icon', set: 'lucide', color: 'accent', badge: 'circle', strokeWidth: 2 });
    expect(icons[2]).toMatchObject({ kind: 'icon', set: 'tabler', look: '3d' });
    expect(problems.join(' ')).toMatch(/no drawing/);
    expect(buildDeckPage(deck)).toContain('icon-badge');
    const files = unzipSync(await deckPowerPoint(deck));
    expect(Object.keys(files).some((f) => /^ppt\/media\/.*\.svg$/.test(f))).toBe(true);
  });
});

describe('the icon catalog', () => {
  it('ships every set with its license beside it, and no brand logos', async () => {
    const index = await loadIconIndex();
    expect(index.sets.length).toBeGreaterThanOrEqual(20);
    expect(new Set(index.sets.map((s) => s.family))).toEqual(new Set(['lucide', 'tabler', 'phosphor', 'heroicons', 'iconoir', 'bootstrap', 'material', 'carbon', 'fluent', 'ionicons', 'octicons', 'radix']));
    for (const s of index.sets) {
      expect(['MIT', 'ISC', 'Apache-2.0']).toContain(s.license);
      const license = fs.readFileSync(path.join(ICONS, `${s.family}.LICENSE.txt`), 'utf8');
      expect(license).toMatch(s.license === 'Apache-2.0' ? /Apache License\s+Version 2\.0/ : s.license === 'ISC' ? /ISC License/ : /MIT License/);
      expect(fs.existsSync(path.join(ICONS, `${s.id}.json`))).toBe(true);
      expect(s.names.some((n) => /(^|-)(github|google|facebook|twitter|instagram|youtube|logo)(-|$)/.test(n))).toBe(false);
    }
    expect(iconEntries(index).length).toBeGreaterThan(30000);
  });

  it('each set\'s drawings carry its license and draw every name it lists', async () => {
    const index = await loadIconIndex();
    for (const id of ['tabler-filled', 'radix', 'heroicons']) {
      const info = index.sets.find((s) => s.id === id)!;
      const data = JSON.parse(fs.readFileSync(path.join(ICONS, `${id}.json`), 'utf8'));
      expect(data.license).toMatch(/license/i);
      const drawings = await loadIconDrawings(id);
      expect(drawings.size).toBe(info.names.length);
      // Every drawing passes the same check a deck's icons do, unchanged.
      for (const nodes of drawings.values()) expect(cleanIconNodes(nodes)).toEqual(nodes);
      if (info.drawn === 'fill') expect([...drawings.values()][0][0][1].paint).toBe('fill');
    }
  });

  it('searches every set at once, one name\'s drawings together, or one set alone', async () => {
    const index = await loadIconIndex();
    const all = iconEntries(index);
    const rockets = searchIcons(all, 'rocket', 40);
    expect(rockets[0].name).toBe('rocket');
    const firstSets = rockets.filter((r) => r.name === 'rocket').map((r) => r.set);
    expect(firstSets.length).toBeGreaterThan(5);
    expect(firstSets[0]).toBe('lucide');
    // Another set's words find it too: Phosphor calls a rocket a "spaceship".
    expect(searchIcons(all, 'spaceship', { sets: ['lucide'] }).some((r) => r.name === 'rocket')).toBe(true);
    expect(searchIcons(all, 'chart', { sets: ['carbon'] }).every((r) => r.set === 'carbon')).toBe(true);
    expect(searchIcons(all, '', { sets: ['radix'], limit: 10 }).every((r) => r.set === 'radix')).toBe(true);
  });

  it("Filled takes a set's own filled drawing where it has one, and the outline back", async () => {
    const index = await loadIconIndex();
    const at = (set: string, name: string) => iconEntries(index).find((e) => e.set === set && e.name === name)!;
    expect(iconForLook(index, at('phosphor', 'rocket'), 'filled')).toMatchObject({ set: 'phosphor-fill', name: 'rocket' });
    expect(iconForLook(index, at('phosphor-fill', 'rocket'), 'duotone')).toMatchObject({ set: 'phosphor', name: 'rocket' });
    expect(iconForLook(index, at('bootstrap', 'trophy'), 'filled')).toMatchObject({ set: 'bootstrap', name: 'trophy-fill' });
    expect(iconForLook(index, at('lucide', 'rocket'), 'filled')).toMatchObject({ set: 'lucide', name: 'rocket' });
  });

  it('finds an icon by plain name, by set and name, and by an older Lucide name', async () => {
    expect((await findIcon('rocket'))?.set).toBe('lucide');
    expect(await findIcon('phosphor:rocket')).toMatchObject({ set: 'phosphor', name: 'rocket' });
    const old = await findIcon('building-2');
    expect(old?.nodes?.length).toBeGreaterThan(0);
    expect(await findIcon('zzzz-nothing-like-it')).toBeNull();
  });
});

describe('icon looks on the slide and in PowerPoint', () => {
  const deckWith = (extra: Record<string, unknown>) => normalizeDeck({
    name: 'Looks',
    theme: { background: '#101820', ink: '#ffffff', inkMuted: '#aab0b8', accent: '#ff5500', accent2: '#00c2a8' },
    slides: [{ elements: [{ kind: 'icon', name: 'circle-check', nodes: [['circle', { cx: '12', cy: '12', r: '10' }], ['path', { d: 'm9 12 2 2 4-4' }]], rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, ...extra }] }],
  }).deck;

  it('reads a look, a second tone and a soft tile; anything else is lines', () => {
    const d = deckWith({ look: 'duotone', color2: 'accent', badge: 'soft' });
    expect(d.slides[0].elements[0]).toMatchObject({ look: 'duotone', color2: 'accent', badge: 'soft' });
    expect(deckWith({ look: 'neon' }).slides[0].elements[0]).not.toHaveProperty('look');
    expect(deckWith({ entrance: 'draw' }).slides[0].elements[0].entrance).toBe('draw');
  });

  it('the page gets each icon drawn in its look, and draws it in when asked', () => {
    const d = deckWith({ look: '3d', entrance: 'draw' });
    const el = deckForPage(d).slides[0].elements[0] as unknown as { art: { box: string; parts: { dx?: number; fill?: string }[] } };
    expect(el.art.parts.some((p) => p.dx && p.fill?.startsWith('accent~-'))).toBe(true);
    const page = buildDeckPage(d);
    expect(page).toContain('function drawIcon');
    expect(page).toContain('"look":"3d"');
  });

  it('exports the look as a picture in the deck\'s colors', async () => {
    const files = unzipSync(await deckPowerPoint(deckWith({ look: 'duotone', badge: 'circle', badgeColor: 'ink' })));
    const svg = Object.entries(files).filter(([f]) => /^ppt\/media\/.*\.svg$/.test(f)).map(([, b]) => strFromU8(b)).join('');
    expect(svg).toContain('#00c2a8'); // the second tone
    expect(svg).toContain('#ff5500');
    expect(svg).not.toMatch(/<script|on\w+=/i);
  });
});
