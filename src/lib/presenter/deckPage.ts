/**
 * The web page that draws a deck.
 *
 * The same page runs in two places:
 *   - the offscreen page host, which sends its frames to the render core as
 *     the deck layer's picture. The slide and build arrive as the page's
 *     controls (window.shaderParams.slide / .build), so moving through the
 *     deck never reloads the page;
 *   - an iframe in the deck editor, which steps it with postMessage and is
 *     told which element is selected.
 *
 * Animation runs off performance.now() and requestAnimationFrame only, so
 * Render to video, which steps a page's clock frame by frame, records the
 * same builds the audience saw. The area around the slide is transparent.
 */
import { DECK_FONT_STACKS, DECK_TEXT_SIZES, type PresentationDeck } from './deckTypes';

/** JSON that is safe inside a <script> element. */
export function scriptSafeJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(new RegExp(String.fromCharCode(0x2028), 'g'), '\\u2028')
    .replace(new RegExp(String.fromCharCode(0x2029), 'g'), '\\u2029');
}

const PAGE_STYLE = `
html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:transparent}
#stage{position:absolute;overflow:hidden}
.slide{position:absolute;inset:0;opacity:0;pointer-events:none}
.slide.current{pointer-events:auto}
.el{position:absolute;box-sizing:border-box;display:flex;flex-direction:column;white-space:pre-wrap;overflow-wrap:break-word}
.el.top{justify-content:flex-start}
.el.middle{justify-content:center}
.el.picked{outline:calc(var(--u)*0.25) solid rgba(82,120,255,.9);outline-offset:calc(var(--u)*0.4)}
.editing .el{cursor:pointer}
.r-title{font-weight:700;line-height:1.04;letter-spacing:-0.015em}
.r-subtitle{font-weight:400;line-height:1.25}
.r-body{font-weight:400;line-height:1.4}
.r-bullets{font-weight:400;line-height:1.3}
.r-quote{font-weight:500;line-height:1.18;letter-spacing:-0.01em}
.r-caption{font-weight:600;letter-spacing:.14em;text-transform:uppercase}
.line{display:block;position:relative;padding-left:1.1em;margin:0 0 .55em}
.line::before{content:"";position:absolute;left:0;top:.52em;width:.42em;height:.42em;background:var(--accent)}
.kpi-value{font-weight:700;line-height:1;letter-spacing:-0.03em;font-variant-numeric:tabular-nums}
.kpi-label{margin-top:.5em;line-height:1.25}
.kpi-delta{margin-top:.35em;font-weight:600}
`;

// The page's own script. Kept as plain JavaScript in a string: it runs in a
// page host or an iframe, not in the editor.
const PAGE_SCRIPT = String.raw`(function () {
  var deck = JSON.parse(document.getElementById('deck-data').textContent);
  var FONTS = JSON.parse(document.getElementById('deck-fonts').textContent);
  var SIZES = JSON.parse(document.getElementById('deck-sizes').textContent);
  var theme = deck.theme || {};
  var stage = document.getElementById('stage');
  var aspect = (deck.aspect && deck.aspect.width > 0 && deck.aspect.height > 0) ? deck.aspect.width / deck.aspect.height : 16 / 9;
  var SLIDE_FADE_MS = 450, ENTER_MS = 600, COUNT_MS = 1200, STAGGER_MS = 90;
  var editing = window.parent !== window;
  if (editing) document.body.classList.add('editing');

  stage.style.setProperty('--accent', theme.accent || '#5278ff');
  stage.style.color = theme.ink || '#ffffff';

  function fit() {
    var w = window.innerWidth, h = window.innerHeight;
    var sw = w, sh = w / aspect;
    if (sh > h) { sh = h; sw = h * aspect; }
    stage.style.width = sw + 'px';
    stage.style.height = sh + 'px';
    stage.style.left = ((w - sw) / 2) + 'px';
    stage.style.top = ((h - sh) / 2) + 'px';
    stage.style.setProperty('--u', (sh / 100) + 'px');
  }
  window.addEventListener('resize', fit);
  fit();

  function lines(text) {
    return String(text || '').split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
  }
  function formatNumber(value, decimals) {
    var d = Math.max(0, Math.min(6, decimals | 0));
    return Number(value || 0).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  function ease(t) { t = Math.max(0, Math.min(1, t)); return 1 - Math.pow(1 - t, 3); }

  // Every element (and every revealed bullet line) is an item with the click
  // it arrives on and how it arrives.
  var slides = (deck.slides || []).map(function (slide) {
    var root = document.createElement('div');
    root.className = 'slide';
    var bg = slide.background || theme.background || 'transparent';
    root.style.background = bg;
    var items = [];
    (slide.elements || []).forEach(function (el) {
      var r = el.rect || { x: 0, y: 0, w: 1, h: 1 };
      var node = document.createElement('div');
      node.dataset.id = el.id;
      node.style.left = (r.x * 100) + '%';
      node.style.top = (r.y * 100) + '%';
      node.style.width = (r.w * 100) + '%';
      node.style.height = (r.h * 100) + '%';
      node.style.textAlign = el.align || 'left';
      var alignItems = el.align === 'center' ? 'center' : el.align === 'right' ? 'flex-end' : 'flex-start';
      if (el.kind === 'kpi') {
        node.className = 'el middle kpi';
        node.style.alignItems = alignItems;
        node.style.fontFamily = FONTS[theme.displayFont] || FONTS.sans;
        var value = document.createElement('div');
        value.className = 'kpi-value';
        value.style.fontSize = 'calc(var(--u) * ' + (el.size || 18) + ')';
        var label = document.createElement('div');
        label.className = 'kpi-label';
        label.style.fontSize = 'calc(var(--u) * 3.2)';
        label.style.color = theme.inkMuted || theme.ink;
        label.style.fontFamily = FONTS[theme.bodyFont] || FONTS.sans;
        label.textContent = el.label || '';
        node.appendChild(value);
        node.appendChild(label);
        if (el.delta) {
          var delta = document.createElement('div');
          delta.className = 'kpi-delta';
          delta.style.fontSize = 'calc(var(--u) * 2.8)';
          delta.style.color = theme.accent;
          delta.style.fontFamily = FONTS[theme.bodyFont] || FONTS.sans;
          delta.textContent = el.delta;
          node.appendChild(delta);
        }
        var kpiItem = { node: node, build: el.build | 0, entrance: el.entrance || 'fade', count: el.countUp ? el : null, valueNode: value, kpi: el };
        value.textContent = (el.prefix || '') + formatNumber(el.value, el.decimals) + (el.suffix || '');
        items.push(kpiItem);
      } else {
        var role = el.role || 'body';
        node.className = 'el r-' + role + ((role === 'title' || role === 'quote' || role === 'subtitle') && slide.layout === 'title' ? ' middle' : ' top');
        node.style.fontSize = 'calc(var(--u) * ' + (el.size || SIZES[role] || 3.6) + ')';
        var display = role === 'title' || role === 'quote';
        node.style.fontFamily = FONTS[display ? theme.displayFont : theme.bodyFont] || FONTS.sans;
        node.style.color = role === 'caption' ? (theme.accent || theme.ink) : (role === 'subtitle' ? (theme.inkMuted || theme.ink) : (theme.ink || '#fff'));
        if (role === 'bullets') {
          var list = lines(el.text);
          var own = { node: node, build: el.build | 0, entrance: 'none' };
          items.push(own);
          list.forEach(function (text, i) {
            var line = document.createElement('span');
            line.className = 'line';
            line.textContent = text;
            node.appendChild(line);
            if (el.revealLines) items.push({ node: line, build: (el.build | 0) + i, entrance: el.entrance || 'fade' });
          });
          if (!el.revealLines) own.entrance = el.entrance || 'fade';
        } else {
          node.textContent = el.text || '';
          items.push({ node: node, build: el.build | 0, entrance: el.entrance || 'fade' });
        }
      }
      root.appendChild(node);
    });
    stage.appendChild(root);
    return { root: root, items: items };
  });

  // What is on screen, and what was asked for.
  var shown = { slide: -1, build: -1 };
  var wanted = { slide: 0, build: 0, instant: false };
  var fades = []; // { root, from, to, start }
  var picked = null;

  function readParams() {
    var p = window.shaderParams;
    if (p && typeof p === 'object') {
      if (typeof p.slide === 'number') wanted.slide = p.slide;
      if (typeof p.build === 'number') wanted.build = p.build;
    }
  }

  window.addEventListener('message', function (event) {
    var data = event && event.data;
    if (!data || typeof data !== 'object' || !data.ghostDeck) return;
    var msg = data.ghostDeck;
    if (typeof msg.slide === 'number') wanted.slide = msg.slide;
    if (typeof msg.build === 'number') wanted.build = msg.build;
    wanted.instant = !!msg.instant;
    if ('pick' in msg) setPicked(msg.pick);
  });

  function setPicked(id) {
    if (picked) picked.classList.remove('picked');
    picked = null;
    if (!id) return;
    var node = stage.querySelector('[data-id="' + String(id).replace(/"/g, '') + '"]');
    if (node) { node.classList.add('picked'); picked = node; }
  }

  stage.addEventListener('click', function (event) {
    if (!editing) return;
    var target = event.target && event.target.closest ? event.target.closest('.el') : null;
    window.parent.postMessage({ ghostDeckPicked: target ? target.dataset.id : null }, '*');
  });

  function style(item, p) {
    var e = ease(p);
    var n = item.node.style;
    if (item.entrance === 'none' || p >= 1) {
      n.opacity = item.visible ? '1' : '0';
      n.transform = '';
      n.clipPath = '';
      return;
    }
    n.opacity = String(e);
    n.transform = item.entrance === 'rise' ? 'translateY(calc(var(--u) * ' + ((1 - e) * 4) + '))' : '';
    n.clipPath = item.entrance === 'wipe' ? 'inset(0 ' + ((1 - e) * 100) + '% 0 0)' : '';
  }

  function setValue(item, p) {
    if (!item.count) return;
    var k = item.kpi;
    var v = p >= 1 ? k.value : k.value * ease(p);
    item.valueNode.textContent = (k.prefix || '') + formatNumber(v, k.decimals) + (k.suffix || '');
  }

  // Show a slide at a build: items up to it are visible. animateFrom is the
  // build after which items play their entrance (-1 plays build 0 too).
  function apply(slideIndex, build, now, animateFrom) {
    var s = slides[slideIndex];
    if (!s) return;
    var order = 0;
    s.items.forEach(function (item) {
      var visible = item.build <= build;
      var animate = visible && animateFrom !== null && item.build > animateFrom;
      item.visible = visible;
      if (animate) {
        item.start = now + (item.build === 0 ? (order++) * STAGGER_MS : 0);
        item.counting = !!item.count;
      } else {
        item.start = null;
        item.counting = false;
        style(item, 1);
        setValue(item, 1);
      }
    });
  }

  function frame(now) {
    readParams();
    var target = { slide: Math.max(0, Math.min(slides.length - 1, Math.floor(wanted.slide) || 0)), build: Math.max(0, Math.floor(wanted.build) || 0) };
    var instant = wanted.instant;
    if (slides.length && (target.slide !== shown.slide || target.build !== shown.build)) {
      if (target.slide !== shown.slide) {
        var forward = target.slide > shown.slide && shown.slide >= 0;
        var prev = slides[shown.slide];
        var next = slides[target.slide];
        slides.forEach(function (s) { if (s !== prev && s !== next) s.root.style.opacity = '0'; });
        slides.forEach(function (s) { s.root.classList.toggle('current', s === next); });
        fades = [];
        if (instant || shown.slide < 0 && !forward) {
          if (prev) prev.root.style.opacity = '0';
          next.root.style.opacity = '1';
        } else {
          if (prev) fades.push({ root: prev, from: 1, to: 0, start: now });
          fades.push({ root: next.root, from: 0, to: 1, start: now });
        }
        apply(target.slide, target.build, now, instant || !forward && shown.slide >= 0 ? null : -1);
      } else {
        var back = target.build < shown.build;
        apply(target.slide, target.build, now, instant || back ? null : shown.build);
      }
      shown = target;
    }
    for (var i = fades.length - 1; i >= 0; i--) {
      var f = fades[i];
      var root = f.root.root || f.root;
      var p = ease((now - f.start) / SLIDE_FADE_MS);
      root.style.opacity = String(f.from + (f.to - f.from) * p);
      if (p >= 1) fades.splice(i, 1);
    }
    var current = slides[shown.slide];
    if (current) {
      current.items.forEach(function (item) {
        if (item.start == null) return;
        var p = (now - item.start) / ENTER_MS;
        if (p < 0) { item.node.style.opacity = '0'; return; }
        style(item, Math.min(1, p));
        if (item.counting) setValue(item, Math.min(1, (now - item.start) / COUNT_MS));
        if (p >= 1 && (!item.counting || now - item.start >= COUNT_MS)) { item.start = null; item.counting = false; style(item, 1); setValue(item, 1); }
      });
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();`;

/** The complete page for a deck. */
export function buildDeckPage(deck: PresentationDeck): string {
  return [
    '<!doctype html>',
    '<html><head><meta charset="utf-8">',
    '<meta name="ghost-arcade-background" content="transparent">',
    '<meta name="ghost-arcade-deck" content="1">',
    `<title>${escapeHtml(deck.name)}</title>`,
    `<style>${PAGE_STYLE}</style>`,
    '</head><body>',
    '<div id="stage"></div>',
    `<script type="application/json" id="deck-data">${scriptSafeJson(deck)}</script>`,
    `<script type="application/json" id="deck-fonts">${scriptSafeJson(DECK_FONT_STACKS)}</script>`,
    `<script type="application/json" id="deck-sizes">${scriptSafeJson(DECK_TEXT_SIZES)}</script>`,
    `<script>${PAGE_SCRIPT}</script>`,
    '</body></html>',
  ].join('\n');
}

/** True for a page this module built. */
export function isDeckPage(html: string | null | undefined): boolean {
  return /<meta name="ghost-arcade-deck" content="1">/.test(String(html ?? ''));
}

function escapeHtml(value: string): string {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}
