// Builds Stage Presenter's icon catalog (src/lib/presenter/icons/) from the
// open-source icon sets' npm packages, each with its license beside it.
//
//   npm pack lucide-static @tabler/icons @phosphor-icons/core heroicons iconoir \
//     bootstrap-icons @material-symbols/svg-400 @carbon/icons @fluentui/svg-icons \
//     ionicons @primer/octicons @radix-ui/react-icons      (into some folder)
//   node --experimental-strip-types scripts/build-deck-icons.mjs <that folder>
//
// Every drawing is brought onto one 24 by 24 grid as plain shapes and path
// data (no styles, no classes, no transforms). Brand logos are left out:
// they are trademarks, whatever the set's license says. The packages are
// read as data only; none of their code runs.
import fs from 'fs';
import { execSync } from 'child_process';
import path from 'path';
import { readTgz } from './deck-icons-tar.mjs';
import { multiply, parseTransform, shapeToPath, transformPath, writePath } from '../src/lib/presenter/deckIconPath.ts';

const SRC = process.argv[2];
if (!SRC) { console.error('Usage: node --experimental-strip-types scripts/build-deck-icons.mjs <folder of .tgz files>'); process.exit(1); }
const OUT = path.join('src', 'lib', 'presenter', 'icons');
fs.mkdirSync(OUT, { recursive: true });

const tgz = (prefix) => {
  const f = fs.readdirSync(SRC).find((n) => n.startsWith(prefix) && n.endsWith('.tgz'));
  if (!f) throw new Error(`No ${prefix}*.tgz in ${SRC}`);
  return { file: path.join(SRC, f), version: f.slice(prefix.length).replace(/\.tgz$/, '') };
};
const text = (b) => b.toString('utf8');

// Trademarks: any name with one of these words in it is left out.
const BRANDS = new Set(`adobe airbnb alipay amazon android angular apple appstore behance bing bitbucket bluesky bootstrap chrome chromium
  codepen codesandbox copilot deviantart discord disney docker dribbble dropbox ebay facebook figma firefox flickr framer gatsby gitlab
  github gmail google googleplay hulu instagram javascript jira kickstarter kotlin laravel linkedin linux mastercard mastodon messenger
  microsoft netflix nextjs nintendo notion npm nuxt openai opencollective opera patreon paypal pinterest playstation pocket python quora
  react reddit safari shopify sketch skype snapchat sourceforge spotify stackoverflow strava stripe substack svelte tailwind telegram
  threads tiktok tinder trello tumblr twitch twitter typescript uber ubuntu unsplash vercel vimeo visa vk vue wechat whatsapp wikipedia
  windows wordpress xbox yahoo yelp youtube zoom ibm watson lockup octoface mark-github logo xing teams office excel powerpoint onedrive
  outlook sharepoint skydrive bootstrap-reboot bandcamp medium meta x-twitter`.split(/\s+/).filter(Boolean));
// 'zoom' and 'pocket' are also plain words; the sets name the brands as zoom-logo, pocket-logo, which go anyway.
BRANDS.delete('zoom'); BRANDS.delete('pocket'); BRANDS.delete('medium'); BRANDS.delete('meta');
const isBrand = (name) => name.split(/[-_\s]+/).some((w) => BRANDS.has(w)) || /(^|-)mark-github|x-twitter|stack-overflow|google-play|apple-music/.test(name);

// The name without its style ending, so "rocket-fill" is searched as "rocket".
const STYLE_END = /(?:[-_](?:fill|filled|outline|outlined|solid|regular|bold|light|thin|duotone|sharp))+$/;
const baseName = (n) => n.replace(STYLE_END, '') || n;

// ── A small SVG reader: shapes with their inherited paint and transforms ──
const SHAPES = new Set(['path', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'rect']);
const SKIP = new Set(['defs', 'clipPath', 'mask', 'title', 'desc', 'style', 'metadata', 'linearGradient', 'radialGradient', 'symbol']);
function attrsOf(s) {
  const a = {};
  for (const m of s.matchAll(/([a-zA-Z:_-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) a[m[1]] = m[3] ?? m[4];
  // style="fill:none;stroke-width:2" reads as attributes too
  if (a.style) for (const part of a.style.split(';')) { const [k, v] = part.split(':').map((x) => x && x.trim()); if (k && v) a[k] = v; }
  return a;
}
/** [{tag, attrs, fill, stroke, strokeWidth, fillRule, matrix}] for every visible shape. */
function readSvg(svg, extraRoot = {}) {
  const out = [];
  const rootM = /<svg\b([^>]*)>/.exec(svg);
  if (!rootM) return { box: null, shapes: out };
  const root = { ...attrsOf(rootM[1]), ...extraRoot };
  const vb = (root.viewBox || `0 0 ${root.width || 24} ${root.height || 24}`).split(/[\s,]+/).map(Number);
  const stack = [{ fill: root.fill ?? 'currentColor', stroke: root.stroke ?? 'none', sw: root['stroke-width'] ?? '1', rule: root['fill-rule'] ?? 'nonzero', m: [1, 0, 0, 1, 0, 0], skip: false }];
  const body = svg.slice(rootM.index + rootM[0].length);
  for (const t of body.matchAll(/<(\/?)([a-zA-Z]+)\b([^>]*?)(\/?)>/g)) {
    const [, close, tag, rawAttrs, selfClose] = t;
    if (tag === 'svg') continue;
    if (close) { if (stack.length > 1) stack.pop(); continue; }
    const top = stack[stack.length - 1];
    const a = attrsOf(rawAttrs);
    const tm = a.transform ? parseTransform(a.transform) : [1, 0, 0, 1, 0, 0];
    const ctx = {
      fill: a.fill ?? top.fill, stroke: a.stroke ?? top.stroke, sw: a['stroke-width'] ?? top.sw, rule: a['fill-rule'] ?? top.rule,
      m: tm ? multiply(top.m, tm) : null, skip: top.skip || SKIP.has(tag) || !tm || a.opacity === '0' || a.display === 'none',
    };
    if (SHAPES.has(tag) && !ctx.skip && ctx.m) {
      const transparent = /transparent/i.test(a['data-name'] || '') || /transparent/i.test(a.id || '');
      if (!transparent) out.push({ tag, attrs: a, ...ctx });
    }
    if (!selfClose && !SHAPES.has(tag)) stack.push(ctx);
    else if (!selfClose && SHAPES.has(tag)) stack.push(ctx);
  }
  return { box: vb, shapes: out };
}

const GEOM = { path: ['d'], circle: ['cx', 'cy', 'r'], ellipse: ['cx', 'cy', 'rx', 'ry'], line: ['x1', 'y1', 'x2', 'y2'], polyline: ['points'], polygon: ['points'], rect: ['x', 'y', 'width', 'height', 'rx', 'ry'] };
const r2 = (v) => String(Number(Number(v).toFixed(2)));

/** One drawing on the 24 grid, as icon nodes. `drawn` says how the set paints by default. */
function toNodes(svgText, drawn, extraRoot) {
  const { box, shapes } = readSvg(svgText, extraRoot);
  if (!box || box.length !== 4 || !(box[2] > 0)) return null;
  const k = 24 / Math.max(box[2], box[3]);
  const fit = [k, 0, 0, k, -box[0] * k + (24 - box[2] * k) / 2, -box[1] * k + (24 - box[3] * k) / 2];
  const nodes = [];
  let strokeWidth = null;
  for (const s of shapes) {
    const filled = s.fill && s.fill !== 'none' && s.fill !== 'transparent';
    const stroked = s.stroke && s.stroke !== 'none' && s.stroke !== 'transparent';
    if (!filled && !stroked) continue;
    const paint = filled ? 'fill' : 'line';
    if (stroked && !filled) strokeWidth ??= Number.parseFloat(s.sw) * k;
    const m = multiply(fit, s.m);
    const identity = m.every((v, i) => Math.abs(v - [1, 0, 0, 1, 0, 0][i]) < 1e-9);
    let node;
    if (identity && s.tag !== 'path') {
      const a = {};
      for (const g of GEOM[s.tag]) if (s.attrs[g] !== undefined) a[g] = s.tag === 'polyline' || s.tag === 'polygon' ? s.attrs[g].trim().replace(/\s+/g, ' ') : r2(s.attrs[g]);
      node = [s.tag, a];
    } else {
      const cmds = shapeToPath(s.tag, s.attrs);
      if (!cmds) continue;
      const d = writePath(identity ? cmds : transformPath(cmds, m), 2, true);
      if (d.length > 4000) return null;
      node = ['path', { d }];
    }
    if (paint !== drawn) node[1].paint = paint;
    if (paint === 'fill' && (s.rule === 'evenodd' || s.attrs['clip-rule'] === 'evenodd' && s.attrs['fill-rule'] === 'evenodd')) node[1]['fill-rule'] = 'evenodd';
    nodes.push(node);
  }
  return nodes.length && nodes.length <= 40 ? { nodes, strokeWidth } : null;
}

// ── The sets ──
const SETS = [];
const LICENSE_TEXT = {};
function addSet(meta, icons) {
  // Same drawing twice in a set (aliases): kept once.
  const seen = new Set();
  const kept = [];
  for (const [name, nodes, words] of icons) {
    if (isBrand(name)) continue;
    const key = JSON.stringify(nodes);
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push([name, nodes, words]);
  }
  kept.sort((a, b) => a[0].localeCompare(b[0]));
  SETS.push({ ...meta, icons: kept });
  console.log(`${meta.id}: ${kept.length} icons (${icons.length - kept.length} left out)`);
}
function svgSet(meta, pkgPrefix, pick, words = () => '', extraRoot) {
  const { file, version } = tgz(pkgPrefix);
  const files = readTgz(file, (n) => /^package\/LICEN[CS]E/i.test(n) || !!pick(n));
  for (const [n, b] of files) if (/^package\/LICEN[CS]E/i.test(n)) LICENSE_TEXT[meta.family] ??= text(b);
  const icons = [];
  let sw = null;
  for (const [n, b] of files) {
    const name = pick(n);
    if (!name || /^package\/LICEN/i.test(n)) continue;
    const got = toNodes(text(b), meta.drawn, extraRoot);
    if (!got) continue;
    sw ??= got.strokeWidth;
    icons.push([name, got.nodes, words(name)]);
  }
  addSet({ ...meta, version, stroke: meta.stroke ?? (sw ? Number(sw.toFixed(2)) : 2) }, icons);
}

// Lucide, with its tags. Names from the set the app had before (Lucide
// 0.460, in deckIcons.json) that Lucide has since renamed still work: as
// another name for the same drawing, or as an icon of their own.
const ALIASES = {};
{
  const { file, version } = tgz('lucide-static-');
  const files = readTgz(file, (n) => /^package\/(LICENSE|icon-nodes\.json|tags\.json)$/.test(n));
  LICENSE_TEXT.lucide = text(files.get('package/LICENSE'));
  const nodesBy = JSON.parse(text(files.get('package/icon-nodes.json')));
  const tags = JSON.parse(text(files.get('package/tags.json')));
  const icons = Object.entries(nodesBy).map(([name, nodes]) => [name, nodes.map(([tag, a]) => [tag, Object.fromEntries(Object.entries(a).filter(([k]) => GEOM[tag]?.includes(k)))]), `${name.replace(/-/g, ' ')} ${(tags[name] ?? []).join(' ')}`]);
  const byDrawing = new Map(icons.map(([n, nodes]) => [JSON.stringify(nodes), n]));
  const old = JSON.parse(execSync('git show 755b4f06:src/lib/presenter/deckIcons.json', { maxBuffer: 1 << 26 }).toString('utf8'));
  for (const [name, w, nodes] of old.icons) {
    if (nodesBy[name] || isBrand(name)) continue;
    const same = byDrawing.get(JSON.stringify(nodes));
    if (same) ALIASES[name] = same;
    else icons.push([name, nodes, w]);
  }
  addSet({ id: 'lucide', family: 'lucide', label: 'Lucide', drawn: 'line', stroke: 2, version, license: 'ISC', url: 'https://lucide.dev' }, icons);
}

// Tabler: outline and filled, with its own tags.
{
  const { file, version } = tgz('tabler-icons-');
  const files = readTgz(file, (n) => /^package\/(LICENSE|icons\.json|tabler-nodes-(outline|filled)\.json)$/.test(n));
  LICENSE_TEXT.tabler = text(files.get('package/LICENSE'));
  const info = JSON.parse(text(files.get('package/icons.json')));
  const brand = (name) => info[name]?.category === 'Brand' || name.startsWith('brand-');
  for (const style of ['outline', 'filled']) {
    const nodesBy = JSON.parse(text(files.get(`package/tabler-nodes-${style}.json`)));
    const icons = [];
    for (const [name, raw] of Object.entries(nodesBy)) {
      if (brand(name)) continue;
      const svg = `<svg viewBox="0 0 24 24" fill="${style === 'filled' ? 'currentColor' : 'none'}" stroke="${style === 'filled' ? 'none' : 'currentColor'}" stroke-width="2">` +
        raw.map(([tag, a]) => `<${tag} ${Object.entries(a).filter(([k]) => k !== 'key').map(([k, v]) => `${k}="${v}"`).join(' ')}/>`).join('') + '</svg>';
      const got = toNodes(svg, style === 'filled' ? 'fill' : 'line');
      if (!got) continue;
      const i = info[name];
      icons.push([name, got.nodes, [name.replace(/-/g, ' '), ...(i?.tags ?? []), i?.category ?? ''].join(' ')]);
    }
    addSet({ id: style === 'outline' ? 'tabler' : 'tabler-filled', family: 'tabler', label: style === 'outline' ? 'Tabler' : 'Tabler filled', drawn: style === 'filled' ? 'fill' : 'line', stroke: 2, version, license: 'MIT', url: 'https://tabler.io/icons' }, icons);
  }
}

// Phosphor: regular, bold and fill, with its tags.
{
  const { file } = tgz('phosphor-icons-core-');
  const src = text([...readTgz(file, (n) => n === 'package/dist/index.mjs').values()][0]);
  const tags = {};
  for (const m of src.matchAll(/name: "([a-z0-9-]+)",\s*pascal_name:[\s\S]*?tags: \[([\s\S]*?)\]/g)) {
    tags[m[1]] = [...m[2].matchAll(/"([^"*]+)"/g)].map((x) => x[1]).join(' ');
  }
  for (const weight of ['regular', 'bold', 'fill']) {
    svgSet({ id: weight === 'regular' ? 'phosphor' : `phosphor-${weight}`, family: 'phosphor', label: weight === 'regular' ? 'Phosphor' : `Phosphor ${weight}`, drawn: 'fill', stroke: 2, license: 'MIT', url: 'https://phosphoricons.com' },
      'phosphor-icons-core-', (n) => { const m = new RegExp(`^package/assets/${weight}/([a-z0-9-]+)\\.svg$`).exec(n); return m && m[1].replace(new RegExp(`-${weight}$`), ''); },
      (name) => `${name.replace(/-/g, ' ')} ${tags[name] ?? ''}`);
  }
}

// Heroicons: 24 outline and solid.
for (const style of ['outline', 'solid']) {
  svgSet({ id: style === 'outline' ? 'heroicons' : 'heroicons-solid', family: 'heroicons', label: style === 'outline' ? 'Heroicons' : 'Heroicons solid', drawn: style === 'outline' ? 'line' : 'fill', license: 'MIT', url: 'https://heroicons.com' },
    'heroicons-', (n) => { const m = new RegExp(`^package/24/${style}/([a-z0-9-]+)\\.svg$`).exec(n); return m && m[1]; });
}

// Iconoir: regular and solid.
for (const style of ['regular', 'solid']) {
  svgSet({ id: style === 'regular' ? 'iconoir' : 'iconoir-solid', family: 'iconoir', label: style === 'regular' ? 'Iconoir' : 'Iconoir solid', drawn: style === 'regular' ? 'line' : 'fill', license: 'MIT', url: 'https://iconoir.com' },
    'iconoir-', (n) => { const m = new RegExp(`^package/icons/${style}/([a-z0-9-]+)\\.svg$`).exec(n); return m && m[1]; });
}

// Bootstrap Icons.
svgSet({ id: 'bootstrap', family: 'bootstrap', label: 'Bootstrap', drawn: 'fill', stroke: 2, license: 'MIT', url: 'https://icons.getbootstrap.com' },
  'bootstrap-icons-', (n) => { const m = /^package\/icons\/([a-z0-9-]+)\.svg$/.exec(n); return m && m[1]; });

// Material Symbols: outlined, plain and filled.
for (const fill of [false, true]) {
  svgSet({ id: fill ? 'material-fill' : 'material', family: 'material', label: fill ? 'Material Symbols filled' : 'Material Symbols', drawn: 'fill', stroke: 2, license: 'Apache-2.0', url: 'https://fonts.google.com/icons' },
    'material-symbols-svg-400-', (n) => {
      const m = /^package\/outlined\/([a-z0-9_-]+)\.svg$/.exec(n);
      if (!m || m[1].endsWith('-fill') !== fill) return null;
      return m[1].replace(/-fill$/, '').replace(/_/g, '-');
    });
}

// Carbon: the 32 grid drawings.
svgSet({ id: 'carbon', family: 'carbon', label: 'Carbon', drawn: 'fill', stroke: 2, license: 'Apache-2.0', url: 'https://carbondesignsystem.com/elements/icons/library/' },
  'carbon-icons-', (n) => { const m = /^package\/svg\/32\/([a-zA-Z0-9-]+)\.svg$/.exec(n); return m && m[1].toLowerCase().replace(/-{2,}/g, '-'); });

// Fluent UI System Icons: 24 regular and filled.
for (const style of ['regular', 'filled']) {
  svgSet({ id: style === 'regular' ? 'fluent' : 'fluent-filled', family: 'fluent', label: style === 'regular' ? 'Fluent' : 'Fluent filled', drawn: 'fill', stroke: 2, license: 'MIT', url: 'https://github.com/microsoft/fluentui-system-icons' },
    'fluentui-svg-icons-', (n) => { const m = new RegExp(`^package/icons/([a-z0-9_]+)_24_${style}\\.svg$`).exec(n); return m && m[1].replace(/_/g, '-'); });
}
LICENSE_TEXT.fluent ??= fs.readFileSync(path.join('scripts', 'deck-icons-fluent-LICENSE.txt'), 'utf8');

// Ionicons: outline and filled, with its tags.
{
  const { file } = tgz('ionicons-');
  const data = JSON.parse(text([...readTgz(file, (n) => n === 'package/dist/ionicons.json').values()][0]));
  const tags = Object.fromEntries(data.icons.map((i) => [i.name, (i.tags ?? []).filter((t) => !['outline', 'sharp', 'filled'].includes(t)).join(' ')]));
  for (const style of ['outline', 'filled']) {
    svgSet({ id: style === 'outline' ? 'ionicons' : 'ionicons-filled', family: 'ionicons', label: style === 'outline' ? 'Ionicons' : 'Ionicons filled', drawn: style === 'outline' ? 'line' : 'fill', stroke: 1.5, license: 'MIT', url: 'https://ionic.io/ionicons' },
      'ionicons-', (n) => {
        const m = /^package\/dist\/svg\/([a-z0-9-]+)\.svg$/.exec(n);
        if (!m || m[1].endsWith('-sharp')) return null;
        if (style === 'outline') return m[1].endsWith('-outline') ? m[1].replace(/-outline$/, '') : null;
        return m[1].endsWith('-outline') ? null : m[1];
      }, (name) => `${name.replace(/-/g, ' ')} ${tags[name] ?? ''}`);
  }
}

// Octicons: the 24 drawings (16 where there is no 24), with their keywords.
{
  const { file, version } = tgz('primer-octicons-');
  const files = readTgz(file, (n) => n === 'package/LICENSE' || n === 'package/build/data.json');
  LICENSE_TEXT.octicons = text(files.get('package/LICENSE'));
  const data = JSON.parse(text(files.get('package/build/data.json')));
  const icons = [];
  for (const [name, icon] of Object.entries(data)) {
    const h = icon.heights['24'] ? '24' : icon.heights['16'] ? '16' : null;
    if (!h) continue;
    const size = Number(h);
    const got = toNodes(`<svg viewBox="0 0 ${icon.heights[h].width} ${size}" fill="currentColor">${icon.heights[h].path}</svg>`, 'fill');
    if (got) icons.push([name, got.nodes, [name.replace(/-/g, ' '), ...(icon.keywords ?? [])].join(' ')]);
  }
  addSet({ id: 'octicons', family: 'octicons', label: 'Octicons', drawn: 'fill', stroke: 2, version, license: 'MIT', url: 'https://primer.style/octicons' }, icons);
}

// Radix: drawn in its React components (read as text, never run).
{
  const { file, version } = tgz('radix-ui-react-icons-');
  const files = readTgz(file, (n) => n === 'package/LICENSE' || n === 'package/dist/react-icons.esm.js');
  LICENSE_TEXT.radix = text(files.get('package/LICENSE'));
  const src = text(files.get('package/dist/react-icons.esm.js'));
  const icons = [];
  for (const m of src.matchAll(/var (\w+)Icon = \/\*#__PURE__\*\/forwardRef\(([\s\S]*?)\n\}\);/g)) {
    const name = m[1].replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/([A-Z])([A-Z][a-z])/g, '$1-$2').toLowerCase();
    const shapes = [...m[2].matchAll(/createElement\("(path|circle|rect)", \{([\s\S]*?)\}\)/g)].map((s) => {
      const a = {};
      for (const kv of s[2].matchAll(/(\w+): "([^"]*)"/g)) a[kv[1] === 'fillRule' ? 'fill-rule' : kv[1] === 'clipRule' ? 'clip-rule' : kv[1]] = kv[2];
      return `<${s[1]} ${Object.entries(a).map(([k, v]) => `${k}="${v}"`).join(' ')}/>`;
    });
    if (!shapes.length) continue;
    const got = toNodes(`<svg viewBox="0 0 15 15" fill="currentColor">${shapes.join('')}</svg>`, 'fill');
    if (got) icons.push([name, got.nodes, name.replace(/-/g, ' ')]);
  }
  addSet({ id: 'radix', family: 'radix', label: 'Radix', drawn: 'fill', stroke: 2, version, license: 'MIT', url: 'https://www.radix-ui.com/icons' }, icons);
}

// ── Folding: the same drawing in two sets is kept in the first ──
const everywhere = new Set();
for (const set of SETS) {
  const before = set.icons.length;
  set.icons = set.icons.filter(([, nodes]) => { const k = JSON.stringify(nodes); if (everywhere.has(k)) return false; everywhere.add(k); return true; });
  if (set.icons.length < before) console.log(`${set.id}: ${before - set.icons.length} drawings already in an earlier set`);
}

// ── Words: every set's names and tags for one name, searched together ──
const words = new Map();
for (const set of SETS) {
  for (const [name, , w] of set.icons) {
    const base = baseName(name);
    const bag = words.get(base) ?? new Set();
    for (const t of `${base.replace(/-/g, ' ')} ${w}`.toLowerCase().split(/[\s,]+/)) if (t && t.length < 40) bag.add(t);
    words.set(base, bag);
  }
}

// ── Out ──
for (const f of fs.readdirSync(OUT)) if (/\.(json|txt)$/.test(f)) fs.rmSync(path.join(OUT, f));
const index = { note: 'Stage Presenter icon catalog. Built by scripts/build-deck-icons.mjs; each family\'s license is in <family>.LICENSE.txt and in its drawings file.', sets: [], words: {}, aliases: ALIASES };
for (const set of SETS) {
  index.sets.push({ id: set.id, family: set.family, label: set.label, license: set.license, url: set.url, version: set.version, drawn: set.drawn, stroke: set.stroke, names: set.icons.map(([n]) => n) });
  fs.writeFileSync(path.join(OUT, `${set.id}.json`), JSON.stringify({ set: set.id, license: `${set.label} (${set.url}), ${set.license} license.\n\n${LICENSE_TEXT[set.family] ?? ''}`, drawn: set.drawn, icons: set.icons.map(([n, nodes]) => [n, nodes]) }));
}
for (const [base, bag] of [...words].sort((a, b) => a[0].localeCompare(b[0]))) index.words[base] = [...bag].join(' ');
fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index));
for (const [family, t] of Object.entries(LICENSE_TEXT)) fs.writeFileSync(path.join(OUT, `${family}.LICENSE.txt`), t.endsWith('\n') ? t : t + '\n');
let total = 0;
for (const f of fs.readdirSync(OUT)) total += fs.statSync(path.join(OUT, f)).size;
console.log(`${SETS.reduce((n, s) => n + s.icons.length, 0)} icons in ${SETS.length} sets, ${(total / 1e6).toFixed(1)} MB`);
