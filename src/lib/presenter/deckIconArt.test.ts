import { describe, expect, it } from 'vitest';
import { iconArt, iconArtSvg, resolveIconPaint, type IconColors } from './deckIconArt';
import { closedPiece, parsePath, parseTransform, shapeToPath, subpaths, transformPath, writePath } from './deckIconPath';

const COLORS: IconColors = { accent: '#ff5500', accent2: '#00c2a8', ink: '#ffffff', muted: '#888888', surface: '#101820' };
const CIRCLE_CHECK: [string, Record<string, string>][] = [['circle', { cx: '12', cy: '12', r: '10' }], ['path', { d: 'm9 12 2 2 4-4' }]];
const SOLID: [string, Record<string, string>][] = [['path', { d: 'M2 2h20v20H2zM8 8v8h8V8z', paint: 'fill', 'fill-rule': 'evenodd' }]];

describe('icon geometry', () => {
  it('reads path data in every form, and writes it back shorter', () => {
    const d = 'M8.5 5.5a.5.5 0 0 0-1 0v3.362l-1.429 2.38a.5.5 0 1 0 .858.515l1.5-2.5A.5.5 0 0 0 8.5 9zM2 2h3v3S6 7 8 8t2 2q1 1 2 0';
    const cmds = parsePath(d)!;
    expect(cmds).not.toBeNull();
    const rel = writePath(cmds, 3, true);
    expect(rel.length).toBeLessThan(writePath(cmds, 3).length);
    expect(writePath(parsePath(rel)!, 3)).toBe(writePath(cmds, 3));
    // Arc flags may run together, as packed SVGs write them.
    expect(writePath(parsePath('M0 0a1 1 0 011 1')!, 2)).toBe('M0 0A1 1 0 0 1 1 1');
    expect(parsePath('M0 0 L x')).toBeNull();
    expect(parsePath('javascript:alert(1)')).toBeNull();
  });

  it('brings a drawing onto the 24 grid, transforms and all', () => {
    const big = parsePath('M0 0H256V256Z')!;
    expect(writePath(transformPath(big, [24 / 256, 0, 0, 24 / 256, 0, 0]), 2)).toBe('M0 0H24V24Z');
    const m = parseTransform('rotate(90 12 12)')!;
    expect(writePath(transformPath(parsePath('M12 2L12 6')!, m), 2)).toBe('M22 12H18');
    expect(parseTransform('url(#x)')).toBeNull();
    expect(writePath(shapeToPath('rect', { x: '2', y: '3', width: '4', height: '5' })!, 2)).toBe('M2 3H6V8H2Z');
  });

  it('tells closed shapes from open lines', () => {
    const pieces = subpaths(parsePath('M3 3h18v18H3z M8 12h8 M4 4l2 2 -2 0 0 -2')!);
    expect(pieces.map(closedPiece)).toEqual([true, false, true]);
  });
});

describe('icon looks', () => {
  it('lines: strokes in the icon color; a solid drawing is filled', () => {
    const art = iconArt(CIRCLE_CHECK, 'line', { color: 'accent' });
    expect(art.parts.every((p) => p.stroke === 'accent' && !p.fill)).toBe(true);
    expect(iconArt(SOLID, 'line', { color: 'ink' }).parts[0]).toMatchObject({ fill: 'ink', fillRule: 'evenodd' });
  });

  it('flat filled: closed shapes filled, and a line inside one cut out in the color behind', () => {
    const art = iconArt(CIRCLE_CHECK, 'filled', { color: 'accent' });
    expect(art.parts[0]).toMatchObject({ tag: 'circle', fill: 'accent' });
    expect(art.parts[1]).toMatchObject({ stroke: 'surface' });
  });

  it('duotone: a second tone inside the shapes, under the lines', () => {
    const art = iconArt(CIRCLE_CHECK, 'duotone', { color: 'accent', color2: 'muted' });
    expect(art.parts[0]).toMatchObject({ tag: 'circle', fill: 'muted' });
    expect(art.parts[0].opacity).toBeLessThan(1);
    expect(art.parts.filter((p) => p.stroke === 'accent')).toHaveLength(2);
    // A solid drawing's second tone sits behind it, offset.
    expect(iconArt(SOLID, 'duotone', { color: 'accent' }).parts[0]).toMatchObject({ fill: 'accent2', dx: 1.1 });
  });

  it('3D: layers in darker shades of the color behind a lit face', () => {
    const art = iconArt(CIRCLE_CHECK, '3d', { color: 'accent' });
    const depth = art.parts.filter((p) => p.dx);
    expect(depth.length).toBeGreaterThan(6);
    expect(depth.every((p) => /^accent~-0\.\d+$/.test(String(p.fill ?? p.stroke)))).toBe(true);
    expect(art.parts.at(-2)).toMatchObject({ tag: 'circle', fill: 'accent', stroke: 'accent~0.28' });
    expect(Number(art.box.split(' ')[2])).toBeGreaterThan(24);
  });

  it('paints come from the theme, shaded toward black or white', () => {
    expect(resolveIconPaint('accent', COLORS)).toBe('#ff5500');
    expect(resolveIconPaint('#808080~-0.5', COLORS)).toBe('#404040');
    expect(resolveIconPaint('#000000~1', COLORS)).toBe('#ffffff');
    expect(resolveIconPaint('surface', COLORS)).toBe('#101820');
    expect(resolveIconPaint('url(#x)', COLORS)).toBe('none');
  });

  it('a whole picture: shapes and colors only', () => {
    const svg = iconArtSvg(iconArt(CIRCLE_CHECK, '3d', { color: 'accent' }), COLORS, 2);
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
    expect(svg).toContain('fill="#ff5500"');
    expect(svg).toContain('transform="translate(');
    expect(svg).not.toMatch(/<script|on\w+=|url\(/i);
  });
});
