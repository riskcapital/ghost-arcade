import { describe, expect, it } from 'vitest';
import {
  allRings, boundsOf, groupRings, parseSvgTree, readSvgVectors, signedArea, withoutBackgroundItems,
} from './svgVectorIR';

const svg = (body: string, attrs = 'viewBox="0 0 100 100"') => `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${body}</svg>`;
const box = (src: string) => boundsOf(allRings(readSvgVectors(src)))!;
const near = (a: number, b: number, eps = 0.05) => Math.abs(a - b) <= eps;

describe('parseSvgTree', () => {
  it('skips comments, CDATA, doctype and processing instructions, and decodes entities', () => {
    const root = parseSvgTree(`<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY a "b">]><!-- <path d="M0 0"/> -->
      <svg><style><![CDATA[ .a { fill: red } ]]></style><g id="x&amp;y" data-v='a>b'/></svg>`);
    const svgNode = root.children.find((c) => c.name === 'svg')!;
    expect(svgNode.children.map((c) => c.name)).toEqual(['style', 'g']);
    expect(svgNode.children[0].text).toContain('.a { fill: red }');
    expect(svgNode.children[1].attrs.id).toBe('x&y');
    expect(svgNode.children[1].attrs['data-v']).toBe('a>b');
  });

  it('reads namespaced element names by their local name', () => {
    const root = parseSvgTree('<svg:svg><svg:path d="M0 0"/></svg:svg>');
    expect(root.children[0].name).toBe('svg');
    expect(root.children[0].children[0].name).toBe('path');
  });
});

describe('readSvgVectors: geometry', () => {
  it('draws an elliptical arc as a curve, not a straight line', () => {
    // Half circle from (10,50) to (90,50), radius 40, bulging upward.
    const doc = readSvgVectors(svg('<path d="M10 50 A40 40 0 0 1 90 50 Z"/>'));
    const b = box(svg('<path d="M10 50 A40 40 0 0 1 90 50 Z"/>'));
    expect(doc.items).toHaveLength(1);
    expect(near(b.minY, 10, 0.5)).toBe(true);
  });

  it('applies nested group transforms', () => {
    const b = box(svg('<g transform="translate(10 20)"><g transform="scale(2)"><rect width="10" height="5"/></g></g>'));
    expect(b).toEqual({ minX: 10, minY: 20, maxX: 30, maxY: 30 });
  });

  it('reads CSS lengths and percentages of the viewport', () => {
    const b = box(svg('<rect x="10%" y="1in" width="50px" height="25%"/>', 'viewBox="0 0 200 400"'));
    expect(b.minX).toBeCloseTo(20);
    expect(b.minY).toBeCloseTo(96);
    expect(b.maxX).toBeCloseTo(70);
    expect(b.maxY).toBeCloseTo(196);
  });

  it('keeps rounded rect corners', () => {
    const doc = readSvgVectors(svg('<rect width="40" height="40" rx="10"/>'));
    expect(doc.items[0].shapes[0].outer.length).toBeGreaterThan(8);
  });

  it('draws <use> of a <symbol> with x/y and the symbol viewBox, and skips <defs>', () => {
    const src = svg(`<defs><symbol id="s" viewBox="0 0 10 10"><rect width="10" height="10"/></symbol>
      <rect id="hidden" width="99" height="99"/></defs><use href="#s" x="50" y="20" width="20" height="20"/>`);
    const doc = readSvgVectors(src);
    expect(doc.items).toHaveLength(1);
    expect(box(src)).toEqual({ minX: 50, minY: 20, maxX: 70, maxY: 40 });
  });

  it('follows xlink:href and survives a <use> cycle', () => {
    const src = svg('<g id="a"><use xlink:href="#a"/><circle cx="5" cy="5" r="5"/></g>');
    expect(readSvgVectors(src).items.length).toBeGreaterThanOrEqual(1);
  });

  it('maps a nested <svg> viewport', () => {
    const b = box(svg('<svg x="10" y="10" width="20" height="20" viewBox="0 0 2 2"><rect width="2" height="2"/></svg>'));
    expect(b).toEqual({ minX: 10, minY: 10, maxX: 30, maxY: 30 });
  });

  it('returns an empty document for junk', () => {
    expect(readSvgVectors('not svg').items).toEqual([]);
    expect(readSvgVectors('').items).toEqual([]);
  });
});

describe('readSvgVectors: compound paths', () => {
  it('keeps an O as an outer ring with one hole (non-zero, opposite winding)', () => {
    const d = 'M0 0 H100 V100 H0 Z M25 25 V75 H75 V25 Z';
    const [item] = readSvgVectors(svg(`<path d="${d}"/>`)).items;
    expect(item.shapes).toHaveLength(1);
    expect(item.shapes[0].holes).toHaveLength(1);
  });

  it('same winding under non-zero fills the inner ring, under even-odd cuts it', () => {
    const d = 'M0 0 H100 V100 H0 Z M25 25 H75 V75 H25 Z';
    const nonzero = readSvgVectors(svg(`<path d="${d}"/>`)).items[0];
    expect(nonzero.shapes.every((s) => s.holes.length === 0)).toBe(true);
    const evenodd = readSvgVectors(svg(`<path fill-rule="evenodd" d="${d}"/>`)).items[0];
    expect(evenodd.shapes).toHaveLength(1);
    expect(evenodd.shapes[0].holes).toHaveLength(1);
  });

  it('fills an island inside a hole again', () => {
    const rings = [
      [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }],
      [{ x: 20, y: 20 }, { x: 80, y: 20 }, { x: 80, y: 80 }, { x: 20, y: 80 }],
      [{ x: 40, y: 40 }, { x: 60, y: 40 }, { x: 60, y: 60 }, { x: 40, y: 60 }],
    ];
    const shapes = groupRings(rings, 'evenodd');
    expect(shapes).toHaveLength(2);
    expect(shapes[0].holes).toHaveLength(1);
    expect(shapes[1].holes).toHaveLength(0);
  });

  it('keeps separate letters as separate shapes', () => {
    const d = 'M0 0 H10 V10 H0 Z M20 0 H30 V10 H20 Z';
    expect(readSvgVectors(svg(`<path d="${d}"/>`)).items[0].shapes).toHaveLength(2);
  });
});

describe('readSvgVectors: styles', () => {
  it('cascades stylesheet, inline style and attributes in the right order', () => {
    const src = svg(`<style>path { fill: red } .b { fill: green } #c { fill: blue } g > .d { fill: orange !important }</style>
      <path class="b" d="M0 0 H1 V1 Z"/>
      <path id="c" class="b" d="M0 0 H1 V1 Z"/>
      <path fill="purple" d="M0 0 H1 V1 Z"/>
      <path style="fill: teal" id="c" d="M0 0 H1 V1 Z"/>
      <g><path class="d" style="fill: pink" d="M0 0 H1 V1 Z"/></g>`);
    expect(readSvgVectors(src).items.map((i) => i.fill)).toEqual(['green', 'blue', 'red', 'teal', 'orange']);
  });

  it('inherits fill from groups and skips fill="none" without a stroke', () => {
    const src = svg('<g fill="#123456"><rect width="5" height="5"/><rect fill="none" width="5" height="5"/></g>');
    const doc = readSvgVectors(src);
    expect(doc.items).toHaveLength(1);
    expect(doc.items[0].fill).toBe('#123456');
  });

  it('draws stroke-only outlines as strokes', () => {
    const doc = readSvgVectors(svg('<polyline fill="none" stroke="black" stroke-width="2" points="0,0 10,10 20,0"/>'));
    expect(doc.items[0].shapes).toEqual([]);
    expect(doc.items[0].strokes[0].closed).toBe(false);
    expect(doc.items[0].strokeWidth).toBe(2);
  });

  it('hides display:none subtrees and visibility:hidden elements', () => {
    const src = svg(`<style>.off { display: none }</style><g class="off"><rect width="5" height="5"/></g>
      <rect visibility="hidden" width="5" height="5"/><rect width="1" height="1"/>`);
    expect(readSvgVectors(src).items).toHaveLength(1);
  });

  it('multiplies opacity down the tree', () => {
    const doc = readSvgVectors(svg('<g opacity="0.5"><rect opacity="0.5" width="5" height="5"/></g>'));
    expect(doc.items[0].opacity).toBeCloseTo(0.25);
  });

  it('ignores rules inside @media blocks it cannot evaluate, and selectors it cannot read', () => {
    const src = svg(`<style>@media print { rect { fill: red } } rect[x] { fill: blue } rect { fill: lime }</style><rect width="1" height="1"/>`);
    expect(readSvgVectors(src).items[0].fill).toBe('lime');
  });
});

describe('withoutBackgroundItems', () => {
  it('drops a full-bleed backing rect but keeps a lone rect', () => {
    const plate = svg('<rect width="100" height="100" fill="#000"/><circle cx="50" cy="50" r="20"/>');
    const kept = withoutBackgroundItems(readSvgVectors(plate));
    expect(kept.items).toHaveLength(1);
    expect(kept.items[0].element).toBe('circle');
    const lone = svg('<rect width="100" height="100"/>');
    expect(withoutBackgroundItems(readSvgVectors(lone)).items).toHaveLength(1);
  });

  it('keeps a full-size circle', () => {
    const src = svg('<circle cx="50" cy="50" r="50"/><rect x="40" y="40" width="5" height="5"/>');
    expect(withoutBackgroundItems(readSvgVectors(src)).items).toHaveLength(2);
  });
});

describe('signedArea', () => {
  it('is positive for clockwise rings in y-down space', () => {
    expect(signedArea([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }])).toBe(100);
  });
});
