/** The SVG shapes that have an outline to measure. */
export const SVG_GEOM_TAGS = new Set(['path', 'polygon', 'polyline', 'rect', 'circle', 'ellipse', 'line']);

/** All a shape needs to be measured. */
const SHAPE_ATTRIBUTES = ['d', 'points', 'x', 'y', 'width', 'height', 'rx', 'ry', 'cx', 'cy', 'r', 'x1', 'y1', 'x2', 'y2', 'pathLength'];
const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * A new <svg> with the file's shapes, in order, and nothing else of it.
 *
 * An SVG file can hold scripts, event handlers and whole web pages. Parsed
 * with DOMParser they are inert; put into the page they would run with the
 * editor's rights. So the elements are made new, and only numbers and path
 * data are copied over.
 */
export function svgShapesOnly(source: Element, doc: Document): SVGSVGElement {
  const copy = (from: Element, to: Element, names: readonly string[]) => {
    for (const name of names) {
      const value = from.getAttribute(name);
      if (value !== null) to.setAttribute(name, value);
    }
  };
  const svg = doc.createElementNS(SVG_NS, 'svg') as SVGSVGElement;
  copy(source, svg, ['viewBox', 'width', 'height']);
  for (const shape of Array.from(source.querySelectorAll(Array.from(SVG_GEOM_TAGS).join(',')))) {
    const tag = shape.localName.toLowerCase();
    if (!SVG_GEOM_TAGS.has(tag)) continue;
    const fresh = doc.createElementNS(SVG_NS, tag);
    copy(shape, fresh, SHAPE_ATTRIBUTES);
    svg.appendChild(fresh);
  }
  return svg;
}
