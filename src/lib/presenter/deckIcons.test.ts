import { describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import { cleanIconNodes, fillIconDrawings, iconSvgFile, loadIconSet, searchIcons } from './deckIcons';
import { normalizeDeck } from './deckNormalize';
import { buildDeckPage } from './deckPage';
import { deckPowerPoint } from './deckExport';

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

  it('finds icons by name and by meaning', async () => {
    const set = await loadIconSet();
    expect(set.length).toBeGreaterThan(1000);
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
    ] }] }, null);
    const { deck, problems } = normalizeDeck(raw);
    const icons = deck.slides[0].elements;
    expect(icons.map((e) => e.kind === 'icon' && e.name)).toEqual(['rocket', 'Shield Check']);
    expect(icons[0]).toMatchObject({ kind: 'icon', color: 'accent', badge: 'circle', strokeWidth: 2 });
    expect(problems.join(' ')).toMatch(/no drawing/);
    expect(buildDeckPage(deck)).toContain('icon-badge');
    const files = unzipSync(await deckPowerPoint(deck));
    expect(Object.keys(files).some((f) => /^ppt\/media\/.*\.svg$/.test(f))).toBe(true);
  });
});
