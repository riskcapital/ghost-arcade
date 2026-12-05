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
 * Behind the slides is one WebGL canvas that draws each slide's backdrop (a
 * fill or an animated shader in the theme's colors) and cross-fades them
 * with the slides. Animation runs off performance.now() and
 * requestAnimationFrame only, so Render to video, which steps a page's clock
 * frame by frame, records the same builds the audience saw. Around the
 * slide the page is transparent.
 */
import { mapPlaces } from './deckMap';
import { deckStage, isMultiScreen, mainScreen } from './deckStage';
import { richRuns } from './deckRich';
import { cleanIconNodes } from './deckIcons';
import { iconArt } from './deckIconArt';
import { isNumberCell, numericColumns } from './deckTable';
import { deckFontFaces, deckFontStack, DECK_FONTS } from './deckFonts';
import { BACKDROP_VERTEX_SOURCE, DECK_SHADERS, SHADER_MAIN, SHADER_PRELUDE, deckShader } from './deckShaders';
import { DECK_TEXT_SIZES, SOLID_BACKDROP, type DeckBackdrop, type DeckRect, type DeckSlide, type PresentationDeck } from './deckTypes';

/** JSON that is safe inside a <script> element. */
export function scriptSafeJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(new RegExp(String.fromCharCode(0x2028), 'g'), '\\u2028')
    .replace(new RegExp(String.fromCharCode(0x2029), 'g'), '\\u2029');
}

/** The backdrop a slide shows. */
export function slideBackdrop(deck: PresentationDeck, slide: DeckSlide): DeckBackdrop {
  return slide.backdrop ?? deck.theme.backdrop ?? SOLID_BACKDROP;
}

/** Shader key for a backdrop: a built-in id, or a key for custom code. */
export function backdropKey(b: DeckBackdrop): string | null {
  if (b.kind === 'solid') return null;
  if (b.kind === 'gradient') return 'gradient';
  if (b.shader === 'custom' && b.code) return `custom-${hashCode(b.code)}`;
  return deckShader(b.shader) ? b.shader! : null;
}

function hashCode(value: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) { h ^= value.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

/** Shader code for every backdrop the deck uses, by key. */
function usedShaders(deck: PresentationDeck): Record<string, string> {
  const out: Record<string, string> = {};
  const add = (b: DeckBackdrop | undefined) => {
    if (!b) return;
    const key = backdropKey(b);
    if (!key || out[key]) return;
    out[key] = key.startsWith('custom-') ? b.code! : deckShader(key)!.code;
  };
  add(deck.theme.backdrop);
  for (const slide of deck.slides) add(slide.backdrop);
  return out;
}

const PAGE_STYLE = `
html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:transparent}
#stage{position:absolute;overflow:hidden}
#bg{position:absolute;inset:0;width:100%;height:100%;display:block}
.slide{position:absolute;inset:0;opacity:0;pointer-events:none}
.slide.current{pointer-events:auto}
.el{position:absolute;box-sizing:border-box;display:flex;flex-direction:column;white-space:pre-wrap;overflow-wrap:break-word;will-change:transform,opacity}
.el.top{justify-content:flex-start}
.el.middle{justify-content:center}
.el.picked{outline:calc(var(--u)*0.25) solid rgba(82,120,255,.9);outline-offset:calc(var(--u)*0.4)}
.editing .el{cursor:pointer}
.el.hidden-edit{visibility:hidden}
.r-title{font-weight:700;line-height:1.02;letter-spacing:-0.025em}
.r-subtitle{font-weight:400;line-height:1.3}
.r-body{font-weight:400;line-height:1.45}
.r-bullets{font-weight:400;line-height:1.3}
.r-quote{font-weight:500;line-height:1.15;letter-spacing:-0.015em}
.r-caption{font-weight:600;letter-spacing:.16em;text-transform:uppercase}
.grad{-webkit-background-clip:text;background-clip:text;color:transparent!important}
.rb{font-weight:bolder}.ri{font-style:italic}
.ink{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:40;overflow:visible}
.shape-el svg.shape{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.shape-text{position:relative;margin:auto;padding:0 6%;text-align:center;line-height:1.25;white-space:pre-wrap}
.grad .rh{-webkit-text-fill-color:currentColor}
.w{display:inline-block;will-change:transform,opacity,filter}
.ch{display:inline}
.line{display:block;position:relative;padding-left:1.15em;margin:0 0 .6em}
.line::before{content:"";position:absolute;left:0;top:.5em;width:.42em;height:.42em;border-radius:50%;background:var(--accent)}
.kpi-value{font-weight:700;line-height:.95;letter-spacing:-0.04em;font-variant-numeric:tabular-nums}
.kpi-label{margin-top:.55em;line-height:1.25}
.kpi-delta{margin-top:.4em;font-weight:600}
.img{position:absolute;inset:0;overflow:hidden}
.img > div{position:absolute;inset:0;background-position:center;background-repeat:no-repeat;will-change:transform}
.img > i{position:absolute;inset:0}
.vid{background:#0b0b0e}
.footer{position:absolute;display:flex;justify-content:space-between;gap:2em;transform:translateY(-50%);font-size:calc(var(--u)*1.5);letter-spacing:.02em;opacity:.8;pointer-events:none;white-space:nowrap}
.footer-n{font-variant-numeric:tabular-nums}
.icon-el{align-items:center;justify-content:center}
.icon-el > svg.icon{width:100%;height:100%;display:block}
.icon-badge{width:100%;height:100%;display:grid;place-items:center}
.icon-badge.circle{border-radius:50%}
.icon-badge.square,.icon-badge.soft{border-radius:22%}
.icon-badge > svg.icon{width:58%;height:58%}
.tbl{width:100%;border-collapse:collapse;line-height:1.3}
.tbl th,.tbl td{padding:.5em .8em;text-align:left;vertical-align:middle}
.tbl th{font-weight:650;border-bottom:calc(var(--u)*.3) solid var(--accent)}
.tbl .num{text-align:right;font-variant-numeric:tabular-nums}
.tbl.lines-rows td{border-bottom:1px solid color-mix(in srgb,currentColor 16%,transparent)}
.tbl.lines-grid th,.tbl.lines-grid td{border:1px solid color-mix(in srgb,currentColor 22%,transparent)}
.tbl.lines-grid th{border-bottom:calc(var(--u)*.3) solid var(--accent)}
.tbl.striped tbody tr:nth-child(even) td{background:color-mix(in srgb,currentColor 6%,transparent)}
.tbl.first-col td:first-child{font-weight:650}
.tbl tr.hl td,.tbl tr.hl th{background:color-mix(in srgb,var(--accent) 26%,transparent);font-weight:650}
.vid > video{position:absolute;inset:0;width:100%;height:100%;display:block}
.vid-note{position:absolute;inset:0;display:grid;place-items:center;padding:4%;text-align:center;color:rgba(255,255,255,.6);font:500 calc(var(--u)*2.2)/1.3 system-ui,sans-serif}
.chart svg{width:100%;height:100%;overflow:visible;display:block}
.live-slot{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;border:calc(var(--u)*0.2) dashed currentColor;opacity:.55;font-size:calc(var(--u)*2.2);font-weight:600;letter-spacing:.06em;text-transform:uppercase}
.poll-wrap{position:absolute;inset:0;display:flex;gap:calc(var(--u)*4);align-items:center}
.poll-qr{flex:0 0 auto;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:calc(var(--u)*1.2)}
.poll-tile{box-sizing:border-box;height:82%;aspect-ratio:1;padding:calc(var(--u)*1.2);background:#fff;border-radius:calc(var(--u)*0.8)}
.poll-tile svg{display:block;width:100%;height:100%}
.poll-link{font-size:calc(var(--u)*2);font-weight:600;letter-spacing:.04em;white-space:nowrap}
.poll-bars{flex:1;min-width:0;display:flex;flex-direction:column;justify-content:center;gap:calc(var(--u)*2.2)}
.poll-top{display:flex;justify-content:space-between;gap:calc(var(--u)*2);font-size:calc(var(--u)*3);line-height:1.2;margin-bottom:calc(var(--u)*0.8)}
.poll-top b{font-weight:700;font-variant-numeric:tabular-nums}
.poll-track{height:calc(var(--u)*2);border-radius:calc(var(--u)*1);overflow:hidden}
.poll-fill{height:100%;width:0;border-radius:inherit}
.poll-total{font-size:calc(var(--u)*2.2);font-variant-numeric:tabular-nums}
.sweep{position:absolute;top:-20%;bottom:-20%;left:0;width:38%;pointer-events:none;opacity:0;mix-blend-mode:screen;z-index:3;filter:blur(calc(var(--u)*2.5))}
`;

// The page's own script. Plain JavaScript in a string: it runs in a page host
// or an iframe, not in the editor. No backticks or dollar-brace inside it.
const PAGE_SCRIPT = String.raw`(function () {
  function json(id) { return JSON.parse(document.getElementById(id).textContent); }
  var deck = json('deck-data');
  var FONTS = json('deck-fonts');
  var SIZES = json('deck-sizes');
  var GLSL = json('deck-glsl');
  var THUMB = document.getElementById('deck-thumb') ? json('deck-thumb') : null;
  // One screen of a stage: the page shows only this part of the slides, and
  // its background clock runs from a time shared with the other screens' pages.
  var VIEW = document.getElementById('deck-view') ? json('deck-view') : null;
  var CLOCK = VIEW ? (Date.now() - performance.now() - VIEW.epoch) : 0;
  var FRAME_MS = 1000 / 60;
  // In the page host, a deck's edits arrive as messages (no reload).
  if (window.ghostHost && window.ghostHost.onMessage) window.ghostHost.onMessage(function (m) { window.postMessage(m, '*'); });
  var stage = document.getElementById('stage');
  var canvas = document.getElementById('bg');
  var SLIDE_FADE_MS = 650, STAGGER_MS = 110;
  // How long each slide transition takes.
  var TRANSITION_MS = { fade: 650, dissolve: 900, push: 850, zoom: 950, 'light-sweep': 1200, magic: 1000, fly: 1700 };
  // Going into the overview of the deck's map, and back to a slide.
  var OVERVIEW_MS = 1300;
  // The band of light that crosses the stage in a light sweep.
  var sweep = document.createElement('div');
  sweep.className = 'sweep';
  stage.appendChild(sweep);
  var editing = window.parent !== window;
  if (editing) document.body.classList.add('editing');
  var theme, aspect, accent, accent2, ink, muted, PALETTE;
  var unit = 1;
  // The deck's look. The editor sends a new deck as it is edited, so this
  // runs again without reloading the page (the backgrounds keep running).
  function setDeck(d) {
    deck = d;
    theme = deck.theme || {};
    aspect = (deck.aspect && deck.aspect.width > 0 && deck.aspect.height > 0) ? deck.aspect.width / deck.aspect.height : 16 / 9;
    accent = theme.accent || '#5278ff';
    accent2 = theme.accent2 || accent;
    ink = theme.ink || '#ffffff';
    muted = theme.inkMuted || ink;
    PALETTE = [accent, accent2, mixHex(accent, ink, 0.45), mixHex(accent2, ink, 0.45), muted];
    stage.style.setProperty('--accent', accent);
    sweep.style.background = 'linear-gradient(90deg, rgba(255,255,255,0) 0%, ' + mixHex(accent, '#ffffff', 0.55) + ' 50%, rgba(255,255,255,0) 100%)';
    stage.style.color = ink;
  }

  // The size fit() last used. A frame can load before it has a size and miss
  // its resize event, so every frame checks.
  var fitW = -1, fitH = -1;
  function fit() {
    var w = window.innerWidth, h = window.innerHeight;
    fitW = w; fitH = h;
    var sw = w, sh = w / aspect, left, top;
    if (VIEW) {
      sw = w / VIEW.rect.w; sh = h / VIEW.rect.h;
      left = -VIEW.rect.x * sw; top = -VIEW.rect.y * sh;
    } else {
      if (sh > h) { sh = h; sw = h * aspect; }
      left = (w - sw) / 2; top = (h - sh) / 2;
    }
    stage.style.width = sw + 'px';
    stage.style.height = sh + 'px';
    stage.style.left = left + 'px';
    stage.style.top = top + 'px';
    unit = sh / 100;
    stage.style.setProperty('--u', unit + 'px');
    // The background canvas covers what the page shows: the slide, or its part.
    var cw = VIEW ? w : sw, ch = VIEW ? h : sh;
    if (VIEW) {
      canvas.style.left = (VIEW.rect.x * 100) + '%';
      canvas.style.top = (VIEW.rect.y * 100) + '%';
      canvas.style.width = (VIEW.rect.w * 100) + '%';
      canvas.style.height = (VIEW.rect.h * 100) + '%';
    }
    var scale = Math.min(1, 1920 / Math.max(1, cw)) * 0.85;
    canvas.width = Math.max(2, Math.round(cw * scale));
    canvas.height = Math.max(2, Math.round(ch * scale));
  }
  window.addEventListener('resize', fit);

  function lines(text) { return String(text || '').split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean); }
  function fmt(value, decimals) {
    var d = Math.max(0, Math.min(6, decimals | 0));
    return Number(value || 0).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  function ease(t) { t = Math.max(0, Math.min(1, t)); return 1 - Math.pow(1 - t, 3); }
  function easeOutBack(t) { t = Math.max(0, Math.min(1, t)); var c = 1.4; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); }
  function clamp01(t) { return Math.max(0, Math.min(1, t)); }
  function hexRgb(hex) {
    var h = String(hex || '').replace('#', '');
    if (h.length === 3) h = h.split('').map(function (c) { return c + c; }).join('');
    var n = parseInt(h.slice(0, 6) || '000000', 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  function mixHex(a, b, k) {
    var x = hexRgb(a), y = hexRgb(b);
    return 'rgb(' + [0, 1, 2].map(function (i) { return Math.round((x[i] + (y[i] - x[i]) * k) * 255); }).join(',') + ')';
  }
  setDeck(deck);
  fit();

  // ── Backdrops ─────────────────────────────────────────────────────────
  // A thumbnail draws no shader: its background is a still picture.
  var gl = THUMB ? null : canvas.getContext('webgl2', { premultipliedAlpha: true, alpha: true, antialias: false, preserveDrawingBuffer: false });
  if (THUMB && THUMB.image) { stage.style.backgroundImage = 'url("' + THUMB.image + '")'; stage.style.backgroundSize = 'cover'; }
  var programs = {};
  var quad = null;
  function program(key) {
    if (!gl || programs[key] !== undefined) return programs[key];
    var code = key === '__solid' ? 'vec3 background(vec2 uv, float t) { return uBg; }' : GLSL.shaders[key];
    programs[key] = null;
    if (!code) return null;
    var vs = gl.createShader(gl.VERTEX_SHADER);
    gl.shaderSource(vs, GLSL.vertex); gl.compileShader(vs);
    var fs = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(fs, GLSL.prelude + '\n' + code + '\n' + GLSL.main); gl.compileShader(fs);
    if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
      if (editing) window.parent.postMessage({ ghostDeckShaderError: { key: key, log: gl.getShaderInfoLog(fs) } }, '*');
      return null;
    }
    var p = gl.createProgram();
    gl.attachShader(p, vs); gl.attachShader(p, fs);
    gl.bindAttribLocation(p, 0, 'aPos');
    gl.linkProgram(p);
    // The program keeps what it needs; the shader objects can go.
    gl.deleteShader(vs); gl.deleteShader(fs);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return null;
    var u = {};
    ['uRes', 'uTime', 'uBg', 'uAccent', 'uAccent2', 'uInk', 'uIntensity', 'uVignette', 'uGrain', 'uAlpha', 'uSeeThrough', 'uOffset'].forEach(function (n) { u[n] = gl.getUniformLocation(p, n); });
    programs[key] = { p: p, u: u };
    return programs[key];
  }
  function backdropOf(slide) {
    var b = slide.backdrop || theme.backdrop || { kind: 'solid', speed: 0, intensity: 1, vignette: 0, grain: 0 };
    var fill = slide.background || theme.background || 'transparent';
    return { b: b, key: slide.backdropKey, fill: fill };
  }
  function drawBackdrop(bd, alpha, now) {
    if (!gl || alpha <= 0) return;
    var see = bd.fill === 'transparent';
    var key = bd.key;
    if (!key) { if (see) return; key = '__solid'; }
    var pr = program(key);
    if (!pr) { if (see) return; pr = program('__solid'); if (!pr) return; }
    gl.useProgram(pr.p);
    if (VIEW) {
      var rw = canvas.width / VIEW.rect.w, rh = canvas.height / VIEW.rect.h;
      gl.uniform2f(pr.u.uRes, rw, rh);
      gl.uniform2f(pr.u.uOffset, VIEW.rect.x * rw, (1 - VIEW.rect.y - VIEW.rect.h) * rh);
    } else {
      gl.uniform2f(pr.u.uRes, canvas.width, canvas.height);
      gl.uniform2f(pr.u.uOffset, 0, 0);
    }
    gl.uniform1f(pr.u.uTime, ((now + CLOCK) / 1000) * (bd.b.speed == null ? 0.6 : bd.b.speed));
    gl.uniform3fv(pr.u.uBg, hexRgb(see ? '#000000' : bd.fill));
    gl.uniform3fv(pr.u.uAccent, hexRgb(accent));
    gl.uniform3fv(pr.u.uAccent2, hexRgb(accent2));
    gl.uniform3fv(pr.u.uInk, hexRgb(ink));
    // With the music: the show's bass and kick swell it and open its edges.
    // Read fresh each frame (no state of its own), so every screen of a stage swells alike.
    var drive = 0;
    var heard = window.ghostAudio;
    if (bd.b.react > 0 && heard && heard.active) drive = bd.b.react * Math.min(1.5, (heard.bass || 0) * 0.9 + (heard.kick || 0) * 0.7 + (heard.level || 0) * 0.3);
    gl.uniform1f(pr.u.uIntensity, key === '__solid' ? 1 : (bd.b.intensity == null ? 1 : bd.b.intensity) * (1 + votePulse * 0.55 + drive * 0.6));
    gl.uniform1f(pr.u.uVignette, key === '__solid' ? 0 : (bd.b.vignette || 0) * (1 - Math.min(0.6, drive * 0.35)));
    gl.uniform1f(pr.u.uGrain, key === '__solid' ? 0 : (bd.b.grain || 0));
    gl.uniform1f(pr.u.uAlpha, alpha);
    gl.uniform1f(pr.u.uSeeThrough, see ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  // Compile every background the deck uses now, a few per frame, so moving
  // to a slide never waits on a compile.
  function precompile() {
    if (!gl) return;
    var keys = ['__solid'].concat(Object.keys(GLSL.shaders || {}));
    (function next() {
      for (var n = 0; n < 2 && keys.length; n++) program(keys.shift());
      if (keys.length) requestAnimationFrame(next);
    })();
  }
  // A lost GPU context (driver reset, sleep) comes back with nothing in it.
  canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); });
  canvas.addEventListener('webglcontextrestored', function () { programs = {}; setupQuad(); precompile(); });
  function setupQuad() {
    if (!gl) return;
    quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }
  setupQuad();
  precompile();

  // ── Text ──────────────────────────────────────────────────────────────
  function gradientOn(node) {
    node.style.backgroundImage = 'linear-gradient(100deg, ' + accent + ', ' + accent2 + ')';
    node.classList.add('grad');
  }
  // Bold, italic and highlighted words (marked **, * and == in the text).
  function styleRun(span, run) {
    if (run.bold) span.classList.add('rb');
    if (run.italic) span.classList.add('ri');
    if (run.highlight) { span.classList.add('rh'); span.style.color = accent; }
  }
  function appendRich(node, text) {
    richRuns(text).forEach(function (run) {
      if (!run.bold && !run.italic && !run.highlight) { node.appendChild(document.createTextNode(run.text)); return; }
      var span = document.createElement('span');
      span.textContent = run.text;
      styleRun(span, run);
      node.appendChild(span);
    });
  }
  // Words / letters / typewriter: the text as spans, each animated on its own.
  function splitInto(node, text, how, gradient) {
    var parts = [];
    richRuns(text).forEach(function (run) {
      var tokens = how === 'words' ? run.text.split(/(\s+)/) : Array.from(run.text);
      tokens.forEach(function (tok) {
        if (!tok) return;
        if (/^\s+$/.test(tok)) { node.appendChild(document.createTextNode(tok)); return; }
        var span = document.createElement('span');
        span.className = how === 'typewriter' ? 'ch' : 'w';
        span.textContent = tok;
        if (gradient && !run.highlight) gradientOn(span);
        styleRun(span, run);
        node.appendChild(span);
        parts.push(span);
      });
    });
    return parts;
  }

  // ── Shapes ────────────────────────────────────────────────────────────
  // Drawn in slide units (the slide is 100 high), so a shape never stretches
  // and an outline is as thick on a wide box as on a tall one.
  function paintOf(name) {
    if (!name || name === 'none') return 'none';
    if (name === 'accent') return accent;
    if (name === 'accent2') return accent2;
    if (name === 'ink') return ink;
    if (name === 'muted') return muted;
    return /^#[0-9a-f]{6}$/i.test(name) ? name : 'none';
  }
  // An icon's paint (see deckIconArt.ts): a theme color or the surface,
  // with an optional '~k' shade toward black (k < 0) or white.
  function iconPaint(p, surface) {
    if (!p || p === 'none') return 'none';
    var bits = String(p).split('~');
    var c = bits[0] === 'surface' ? surface : paintOf(bits[0]);
    if (c === 'none') return 'none';
    var k = +bits[1] || 0;
    return k ? mixHex(c, k < 0 ? '#000000' : '#ffffff', Math.min(1, Math.abs(k))) : c;
  }
  function lightColor(hex) {
    var m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || '');
    if (!m) return false;
    var l = (0.2126 * parseInt(m[1], 16) + 0.7152 * parseInt(m[2], 16) + 0.0722 * parseInt(m[3], 16)) / 255;
    return l > 0.62;
  }
  function drawShape(node, el, r) {
    var old = node.querySelector('svg.shape');
    if (old) old.remove();
    var W = Math.max(0.01, r.w * aspect * 100), H = Math.max(0.01, r.h * 100);
    var sw = Math.max(0, +el.strokeWidth || 0);
    var fill = paintOf(el.fill), stroke = sw > 0 ? paintOf(el.stroke) : 'none';
    var svg = svgEl('svg', { class: 'shape', viewBox: '0 0 ' + W + ' ' + H, preserveAspectRatio: 'none' });
    var half = stroke === 'none' ? 0 : sw / 2;
    var common = { fill: fill, stroke: stroke, 'stroke-width': sw, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' };
    var kind = el.shape || 'rect';
    if (kind === 'rect' || kind === 'rounded') {
      var rad = Math.min(+el.radius || 0, Math.min(W, H) / 2);
      svgEl('rect', Object.assign({ x: half, y: half, width: Math.max(0, W - sw * (half ? 1 : 0)), height: Math.max(0, H - sw * (half ? 1 : 0)), rx: rad, ry: rad }, common), svg);
    } else if (kind === 'ellipse') {
      svgEl('ellipse', Object.assign({ cx: W / 2, cy: H / 2, rx: Math.max(0, W / 2 - half), ry: Math.max(0, H / 2 - half) }, common), svg);
    } else if (kind === 'triangle') {
      svgEl('polygon', Object.assign({ points: [W / 2, half, W - half, H - half, half, H - half].join(' ') }, common), svg);
    } else if (kind === 'star') {
      var pts = [];
      for (var k = 0; k < 10; k++) {
        var a = -Math.PI / 2 + k * Math.PI / 5, rr = k % 2 ? 0.4 : 1;
        pts.push(W / 2 + Math.cos(a) * (W / 2 - half) * rr, H / 2 + 0.05 * H + Math.sin(a) * (H / 2 - half) * rr);
      }
      svgEl('polygon', Object.assign({ points: pts.join(' ') }, common), svg);
    } else {
      // A line or an arrow, along its box.
      var line = paintOf(el.stroke === 'none' ? 'ink' : el.stroke);
      var t = Math.max(0.1, sw || 0.5);
      var dir = el.direction || 'across';
      var x1 = t, y1 = H / 2, x2 = W - t, y2 = H / 2;
      if (dir === 'down') { x1 = W / 2; y1 = t; x2 = W / 2; y2 = H - t; }
      else if (dir === 'diagonal') { x1 = t; y1 = t; x2 = W - t; y2 = H - t; }
      else if (dir === 'diagonal-up') { x1 = t; y1 = H - t; x2 = W - t; y2 = t; }
      if (el.reverse) { var tx = x1, ty = y1; x1 = x2; y1 = y2; x2 = tx; y2 = ty; }
      var len = Math.hypot(x2 - x1, y2 - y1) || 1;
      var ux = (x2 - x1) / len, uy = (y2 - y1) / len;
      var head = kind === 'arrow' ? Math.min(len * 0.45, Math.max(t * 3.4, 2.2)) : 0;
      var stroke2 = { stroke: line, 'stroke-width': t, 'stroke-linecap': 'round', fill: 'none' };
      svgEl('line', Object.assign({ x1: x1, y1: y1, x2: x2 - ux * head * 0.6, y2: y2 - uy * head * 0.6, 'data-draw': '1' }, stroke2), svg);
      if (head) {
        var bx = x2 - ux * head, by = y2 - uy * head, px = -uy * head * 0.55, py = ux * head * 0.55;
        svgEl('polygon', { points: [x2, y2, bx + px, by + py, bx - px, by - py].join(' '), fill: line, stroke: line, 'stroke-width': t * 0.5, 'stroke-linejoin': 'round' }, svg);
      }
    }
    svg.style.opacity = el.opacity == null ? 1 : el.opacity;
    node.insertBefore(svg, node.firstChild);
  }

  // ── Ink: the laser pointer and the pen ────────────────────────────────
  // Over the whole slide, in slide units, so every screen of a stage shows
  // its part. A drawing lasts until the slide changes or it is cleared.
  var VIDEOS = [];
  var INK = { svg: null, strokes: null, trail: null, halo: null, dot: null, live: null, trailPts: [], slide: -1, pointAt: 0 };
  function inkLayer() {
    if (!INK.svg) {
      var s = svgEl('svg', { class: 'ink', preserveAspectRatio: 'none' });
      var f = svgEl('filter', { id: 'ink-glow', x: '-100%', y: '-100%', width: '300%', height: '300%' }, svgEl('defs', {}, s));
      svgEl('feGaussianBlur', { stdDeviation: '0.7' }, f);
      INK.strokes = svgEl('g', { fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, s);
      INK.trail = svgEl('polyline', { fill: 'none', 'stroke-width': 0.9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: 0.5, filter: 'url(#ink-glow)' }, s);
      INK.halo = svgEl('circle', { r: 2.6, opacity: 0.7, filter: 'url(#ink-glow)' }, s);
      INK.dot = svgEl('circle', { r: 0.85, fill: '#ffffff' }, s);
      INK.halo.style.display = 'none';
      INK.dot.style.display = 'none';
      INK.svg = s;
    }
    // Kept on top, at the slide's current shape and color.
    if (INK.svg.parentNode !== stage || stage.lastChild !== INK.svg) stage.appendChild(INK.svg);
    INK.svg.setAttribute('viewBox', '0 0 ' + (aspect * 100) + ' 100');
    INK.trail.setAttribute('stroke', accent);
    INK.halo.setAttribute('fill', accent);
    return INK.svg;
  }
  function inkClear() {
    if (INK.strokes) while (INK.strokes.firstChild) INK.strokes.firstChild.remove();
    INK.live = null;
  }
  function inkOp(o) {
    if (!o || typeof o !== 'object' || THUMB) return;
    inkLayer();
    // A drawing belongs to the slide it was made on.
    if (shown.slide !== INK.slide) { INK.slide = shown.slide; inkClear(); }
    var x = (+o.x || 0) * aspect * 100, y = (+o.y || 0) * 100;
    if (o.op === 'point') {
      INK.halo.style.display = INK.dot.style.display = '';
      INK.halo.setAttribute('cx', x); INK.halo.setAttribute('cy', y);
      INK.dot.setAttribute('cx', x); INK.dot.setAttribute('cy', y);
      INK.trailPts.push({ x: x, y: y, t: performance.now() });
      INK.pointAt = performance.now();
    } else if (o.op === 'hide') {
      INK.halo.style.display = INK.dot.style.display = 'none';
      INK.trailPts = [];
      INK.trail.setAttribute('points', '');
    } else if (o.op === 'start') {
      // A bright pen with a soft dark edge reads on any slide, light or dark,
      // and over the brand's own colors.
      var d0 = 'M' + x + ' ' + y + ' l0.01 0';
      var under = svgEl('path', { d: d0, stroke: 'rgba(0,0,0,0.35)', 'stroke-width': 1.3 }, INK.strokes);
      var path = svgEl('path', { d: d0, stroke: '#ffd23f', 'stroke-width': 0.7 }, INK.strokes);
      INK.live = { el: path, under: under, d: d0 };
    } else if (o.op === 'to' && INK.live) {
      INK.live.d += ' L' + x + ' ' + y;
      INK.live.el.setAttribute('d', INK.live.d);
      INK.live.under.setAttribute('d', INK.live.d);
    } else if (o.op === 'end') {
      INK.live = null;
    } else if (o.op === 'clear') {
      inkClear();
    }
  }
  function inkFrame(now) {
    if (!INK.svg) return;
    // A new slide starts clean.
    if (shown.slide !== INK.slide) { INK.slide = shown.slide; inkClear(); }
    if (!INK.trailPts.length) return;
    INK.trailPts = INK.trailPts.filter(function (p) { return now - p.t < 240; });
    INK.trail.setAttribute('points', INK.trailPts.map(function (p) { return p.x + ',' + p.y; }).join(' '));
  }

  // ── Charts ────────────────────────────────────────────────────────────
  var NS = 'http://www.w3.org/2000/svg';
  function svgEl(name, attrs, parent) {
    var e = document.createElementNS(NS, name);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  var gradSerial = 0;
  function makeChart(el, root) {
    var r = el.rect;
    var W = 1000, H = Math.max(120, 1000 * r.h / (r.w * aspect));
    var U = 10 / (r.w * aspect); // one percent of the slide height, in chart units
    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, preserveAspectRatio: 'none' }, root);
    var defs = svgEl('defs', {}, svg);
    var font = FONTS[theme.bodyFont] || FONTS.sans;
    var labels = el.labels || [];
    var series = (el.series || []).filter(function (s) { return s && s.values; });
    var n = labels.length, m = Math.max(1, series.length);
    var colors = series.map(function (_s, i) { return PALETTE[i % PALETTE.length]; });
    var gid = 'g' + (++gradSerial);
    colors.forEach(function (c, i) {
      var lg = svgEl('linearGradient', { id: gid + i, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
      svgEl('stop', { offset: '0%', 'stop-color': c, 'stop-opacity': 1 }, lg);
      svgEl('stop', { offset: '100%', 'stop-color': c, 'stop-opacity': 0.55 }, lg);
      var la = svgEl('linearGradient', { id: gid + 'a' + i, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
      svgEl('stop', { offset: '0%', 'stop-color': c, 'stop-opacity': 0.45 }, la);
      svgEl('stop', { offset: '100%', 'stop-color': c, 'stop-opacity': 0 }, la);
    });
    var glow = svgEl('filter', { id: gid + 'glow', x: '-30%', y: '-30%', width: '160%', height: '160%' }, defs);
    svgEl('feGaussianBlur', { stdDeviation: 1.2 * U, result: 'b' }, glow);
    var fm = svgEl('feMerge', {}, glow);
    svgEl('feMergeNode', { in: 'b' }, fm);
    svgEl('feMergeNode', { in: 'SourceGraphic' }, fm);
    function label(x, y, text, size, color, anchor, weight) {
      var t = svgEl('text', { x: x, y: y, 'font-size': size * U, fill: color, 'text-anchor': anchor || 'middle', 'font-family': font, 'font-weight': weight || 500 }, svg);
      t.textContent = text;
      return t;
    }
    function valueText(v) { return (el.prefix || '') + fmt(v, el.decimals) + (el.suffix || ''); }
    var hi = typeof el.highlight === 'number' ? el.highlight : -1;
    function dim(i) { return hi >= 0 && i !== hi ? 0.32 : 1; }
    var all = []; series.forEach(function (s) { s.values.forEach(function (v) { all.push(Number(v) || 0); }); });
    var type = el.chartType || 'column';
    var draw;
    if (!n || !series.length) {
      label(W / 2, H / 2, 'No data yet', 3, muted);
      return { draw: function () {}, count: 0 };
    }

    if (type === 'column' || type === 'bar') {
      var stacked = !!el.stacked && m > 1;
      var totals = labels.map(function (_l, i) { return series.reduce(function (a, s) { return a + Math.max(0, Number(s.values[i]) || 0); }, 0); });
      var max = Math.max(1e-9, stacked ? Math.max.apply(null, totals) : Math.max.apply(null, all.concat([0])));
      // Below zero (side by side only): the axis moves up to make room.
      var minV = stacked ? 0 : Math.min(0, Math.min.apply(null, all.concat([0])));
      var span = max - minV;
      var horizontal = type === 'bar';
      var padTop = 5 * U, padBottom = horizontal ? 0 : 5 * U, padLeft = horizontal ? 0 : 0;
      var bars = [], values = [];
      var band = (horizontal ? (H - padTop) : W) / Math.max(1, n);
      var gap = band * 0.28;
      var inner = band - gap;
      var bw = stacked ? inner : inner / m;
      svgEl('line', horizontal ? { x1: 0, y1: padTop * 0.6, x2: 0, y2: H, stroke: muted, 'stroke-opacity': 0.25, 'stroke-width': 0.15 * U } : { x1: 0, y1: H - padBottom, x2: W, y2: H - padBottom, stroke: muted, 'stroke-opacity': 0.3, 'stroke-width': 0.15 * U }, svg);
      labels.forEach(function (lab, i) {
        if (horizontal) label(0, padTop + i * band + gap * 0.5 - 0.8 * U, lab, 2.2, muted, 'start');
        else label(i * band + band / 2, H - padBottom + 3.4 * U, lab, 2.2, muted);
        var acc = 0;
        series.forEach(function (s, k) {
          var v = stacked ? Math.max(0, Number(s.values[i]) || 0) : (Number(s.values[i]) || 0);
          var rect = svgEl('rect', { rx: Math.min(bw / 2, 0.8 * U), fill: 'url(#' + gid + k + ')', opacity: dim(i) }, svg);
          if (hi === i) rect.setAttribute('filter', 'url(#' + gid + 'glow)');
          bars.push({ rect: rect, i: i, k: k, v: v, base: acc });
          if (stacked) acc += v;
        });
        if (el.showValues !== false) {
          var vt = label(0, 0, '', 2.5, ink, horizontal ? 'start' : 'middle', 700);
          vt.setAttribute('opacity', dim(i));
          // The value over the group: its tallest bar, or its lowest when all are below zero.
          var groupVals = series.map(function (s) { return Number(s.values[i]) || 0; });
          var top = Math.max.apply(null, groupVals);
          values.push({ t: vt, i: i, v: stacked ? totals[i] : (top < 0 ? Math.min.apply(null, groupVals) : top) });
        }
      });
      var plot = horizontal ? W * 0.86 : H - padTop - padBottom;
      // Where zero sits along the value axis.
      var zero = -minV / span * plot;
      if (minV < 0) {
        svgEl('line', horizontal
          ? { x1: zero, y1: padTop * 0.6, x2: zero, y2: H, stroke: muted, 'stroke-opacity': 0.45, 'stroke-width': 0.15 * U }
          : { x1: 0, y1: H - padBottom - zero, x2: W, y2: H - padBottom - zero, stroke: muted, 'stroke-opacity': 0.45, 'stroke-width': 0.15 * U }, svg);
      }
      draw = function (prog) {
        bars.forEach(function (b) {
          var p = easeOutBack(clamp01((prog[b.k] || 0) * (1 + n * 0.08) - b.i * 0.08));
          var len = Math.max(0, Math.abs(b.v) / span * plot * p);
          var base = b.base / span * plot * p;
          // A bar starts at zero (or on the one below it) and goes up, or down when negative.
          var start = b.v < 0 ? zero - len : zero + base;
          if (horizontal) {
            var y = padTop + b.i * band + gap * 0.5 + (stacked ? 0 : b.k * bw) + 0.6 * U;
            b.rect.setAttribute('x', start); b.rect.setAttribute('y', y);
            b.rect.setAttribute('width', len); b.rect.setAttribute('height', Math.max(0, bw - 1.2 * U));
          } else {
            var x = b.i * band + gap / 2 + (stacked ? 0 : b.k * bw);
            b.rect.setAttribute('x', x + 0.3 * U); b.rect.setAttribute('width', Math.max(0, bw - 0.6 * U));
            b.rect.setAttribute('y', H - padBottom - start - len); b.rect.setAttribute('height', len);
          }
        });
        values.forEach(function (vv) {
          var p = clamp01((prog[stacked ? m - 1 : 0] || 0) * (1 + n * 0.08) - vv.i * 0.08);
          var e = ease(p);
          vv.t.textContent = p > 0 ? valueText(vv.v * e) : '';
          var reach = zero + vv.v / span * plot * e;
          if (horizontal) { vv.t.setAttribute('x', Math.max(zero, reach) + 1.2 * U); vv.t.setAttribute('y', padTop + vv.i * band + gap * 0.5 + 0.6 * U + (stacked ? bw : bw * m) / 2 + 0.9 * U); }
          else { vv.t.setAttribute('x', vv.i * band + band / 2); vv.t.setAttribute('y', H - padBottom - Math.max(zero, reach) - 1.4 * U); }
        });
      };
    } else if (type === 'line' || type === 'area') {
      var lo = Math.min(0, Math.min.apply(null, all.concat([0]))), hiV = Math.max.apply(null, all.concat([1e-9]));
      var padT = 6 * U, padB = 5 * U;
      function px(i) { return n <= 1 ? W / 2 : 2 * U + i * (W - 4 * U) / (n - 1); }
      function py(v) { return padT + (1 - (v - lo) / (hiV - lo || 1)) * (H - padT - padB); }
      for (var g = 0; g <= 3; g++) svgEl('line', { x1: 0, x2: W, y1: padT + g * (H - padT - padB) / 3, y2: padT + g * (H - padT - padB) / 3, stroke: muted, 'stroke-opacity': g === 3 ? 0.3 : 0.1, 'stroke-width': 0.12 * U }, svg);
      var every = Math.max(1, Math.ceil(n / 8));
      labels.forEach(function (lab, i) { if (i % every === 0 || i === n - 1) label(px(i), H - padB + 3.4 * U, lab, 2.1, muted); });
      var lines2 = series.map(function (s, k) {
        var pts = labels.map(function (_l, i) { return [px(i), py(Number(s.values[i]) || 0)]; });
        var d = 'M' + pts[0][0] + ',' + pts[0][1];
        for (var i = 0; i < pts.length - 1; i++) {
          var p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
          d += ' C' + (p1[0] + (p2[0] - p0[0]) / 6) + ',' + (p1[1] + (p2[1] - p0[1]) / 6) + ' ' + (p2[0] - (p3[0] - p1[0]) / 6) + ',' + (p2[1] - (p3[1] - p1[1]) / 6) + ' ' + p2[0] + ',' + p2[1];
        }
        var clip = svgEl('clipPath', { id: gid + 'c' + k }, defs);
        var clipRect = svgEl('rect', { x: 0, y: 0, width: 0, height: H }, clip);
        var area = null;
        if (type === 'area' || series.length === 1) {
          area = svgEl('path', { d: d + ' L' + pts[pts.length - 1][0] + ',' + (H - padB) + ' L' + pts[0][0] + ',' + (H - padB) + ' Z', fill: 'url(#' + gid + 'a' + k + ')', 'clip-path': 'url(#' + gid + 'c' + k + ')', opacity: type === 'area' ? 1 : 0.6 }, svg);
        }
        var path = svgEl('path', { d: d, fill: 'none', stroke: colors[k], 'stroke-width': 0.55 * U, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', filter: k === 0 ? 'url(#' + gid + 'glow)' : '' }, svg);
        var len = path.getTotalLength ? path.getTotalLength() : W * 2;
        path.setAttribute('stroke-dasharray', len);
        var dot = svgEl('circle', { r: 1.1 * U, fill: colors[k], stroke: theme.background === 'transparent' ? '#000' : (theme.background || '#000'), 'stroke-width': 0.4 * U }, svg);
        var last = Number(s.values[n - 1]) || 0;
        var tag = el.showValues !== false ? label(0, 0, '', 2.6, colors[k], 'end', 700) : null;
        return { path: path, len: len, clipRect: clipRect, dot: dot, pts: pts, tag: tag, last: last, area: area };
      });
      draw = function (prog) {
        lines2.forEach(function (l, k) {
          var p = ease(prog[k] || 0);
          l.path.setAttribute('stroke-dashoffset', l.len * (1 - p));
          l.clipRect.setAttribute('width', W * p);
          var idx = Math.min(l.pts.length - 1, p * (l.pts.length - 1));
          var a = l.pts[Math.floor(idx)], b = l.pts[Math.ceil(idx)], f = idx - Math.floor(idx);
          var x = a[0] + (b[0] - a[0]) * f, y = a[1] + (b[1] - a[1]) * f;
          l.dot.setAttribute('cx', x); l.dot.setAttribute('cy', y);
          l.dot.setAttribute('opacity', p > 0 ? 1 : 0);
          if (l.tag) { l.tag.setAttribute('x', x - 1.8 * U); l.tag.setAttribute('y', y - 2 * U); l.tag.textContent = p > 0.02 ? valueText(l.last * p) : ''; }
        });
      };
    } else if (type === 'donut') {
      var s0 = series[0] || { values: [] };
      var vals = labels.map(function (_l, i) { return Math.max(0, Number(s0.values[i]) || 0); });
      var total = vals.reduce(function (a, b) { return a + b; }, 0) || 1;
      var wide = W / H > 1.5;
      var R = Math.min(wide ? H * 0.42 : W * 0.3, H * 0.42);
      var cx = wide ? R + 2 * U : W / 2, cy = wide ? H / 2 : R + 2 * U;
      var C = 2 * Math.PI * R;
      svgEl('circle', { cx: cx, cy: cy, r: R, fill: 'none', stroke: muted, 'stroke-opacity': 0.12, 'stroke-width': R * 0.28 }, svg);
      var start = 0;
      var segs = vals.map(function (v, i) {
        var c = svgEl('circle', { cx: cx, cy: cy, r: R, fill: 'none', stroke: PALETTE[i % PALETTE.length], 'stroke-width': R * (hi === i ? 0.34 : 0.28), transform: 'rotate(-90 ' + cx + ' ' + cy + ')', opacity: dim(i) }, svg);
        if (hi === i) c.setAttribute('filter', 'url(#' + gid + 'glow)');
        var seg = { c: c, from: start / total * C, len: v / total * C };
        start += v;
        return seg;
      });
      var big = label(cx, cy + 1.2 * U, '', 5.5, ink, 'middle', 700);
      var small = label(cx, cy + 4.6 * U, s0.name || '', 2.1, muted);
      var lx = wide ? cx + R + 6 * U : 2 * U, ly = wide ? cy - (labels.length * 4.2 * U) / 2 + 2 * U : cy + R + 6 * U;
      labels.forEach(function (lab, i) {
        var y = ly + i * 4.2 * U;
        svgEl('rect', { x: lx, y: y - 1.6 * U, width: 1.6 * U, height: 1.6 * U, rx: 0.4 * U, fill: PALETTE[i % PALETTE.length], opacity: dim(i) }, svg);
        label(lx + 2.6 * U, y, lab, 2.3, ink, 'start', 500).setAttribute('opacity', dim(i));
        label(Math.min(W, lx + 34 * U), y, Math.round(vals[i] / total * 100) + '%', 2.3, muted, 'end', 600).setAttribute('opacity', dim(i));
      });
      draw = function (prog) {
        var p = ease(prog[0] || 0), sweep = p * C;
        segs.forEach(function (s) {
          var shown = Math.max(0, Math.min(s.len, sweep - s.from));
          s.c.setAttribute('stroke-dasharray', Math.max(0, shown - 0.4 * U) + ' ' + C);
          s.c.setAttribute('stroke-dashoffset', -s.from);
        });
        big.textContent = (el.prefix || '') + fmt(total * p, el.decimals) + (el.suffix || '');
      };
    } else {
      // progress: one track per category
      var s1 = series[0] || { values: [] };
      var pvals = labels.map(function (_l, i) { return Number(s1.values[i]) || 0; });
      var pmax = /%/.test(el.suffix || '') ? 100 : Math.max.apply(null, pvals.concat([1e-9]));
      var row = H / Math.max(1, n);
      var tracks = labels.map(function (lab, i) {
        var y = i * row + row * 0.5;
        label(0, y - 1.2 * U, lab, 2.4, ink, 'start', 500).setAttribute('opacity', dim(i));
        var vt = label(W, y - 1.2 * U, '', 2.4, ink, 'end', 700);
        vt.setAttribute('opacity', dim(i));
        svgEl('rect', { x: 0, y: y + 0.4 * U, width: W, height: 1.4 * U, rx: 0.7 * U, fill: muted, 'fill-opacity': 0.15 }, svg);
        var fill = svgEl('rect', { x: 0, y: y + 0.4 * U, width: 0, height: 1.4 * U, rx: 0.7 * U, fill: PALETTE[i === hi ? 1 : 0], opacity: dim(i) }, svg);
        return { fill: fill, vt: vt, v: pvals[i], i: i };
      });
      draw = function (prog) {
        tracks.forEach(function (t) {
          var p = ease(clamp01((prog[0] || 0) * (1 + n * 0.1) - t.i * 0.1));
          t.fill.setAttribute('width', Math.max(0, Math.min(1, t.v / pmax)) * W * p);
          t.vt.textContent = p > 0 ? valueText(t.v * p) : '';
        });
      };
    }
    draw(series.map(function () { return 0; }));
    return { draw: draw, count: series.length };
  }

  // ── Slides ────────────────────────────────────────────────────────────
  var slides = [];
  // Audience polls: the poll elements by id (one may appear on several
  // slides), the app's latest word on each (link, QR, counts), and a swell
  // that each arriving vote adds to and that fades.
  var POLLS = {};
  var POLL_STATE = {};
  var votePulse = 0;
  var SVGNS = 'http' + '://www.w3.org/2000/svg';
  function svgNode(tag, attrs) { var n = document.createElementNS(SVGNS, tag); for (var k in attrs) n.setAttribute(k, attrs[k]); return n; }
  // Before the poll is open (and in the editor), a stand-in code: three corner squares.
  function qrStandIn() {
    var svg = svgNode('svg', { viewBox: '0 0 21 21' });
    [[0, 0], [14, 0], [0, 14]].forEach(function (c) {
      svg.appendChild(svgNode('path', { d: 'M' + c[0] + ' ' + c[1] + 'h7v7h-7zM' + (c[0] + 1) + ' ' + (c[1] + 1) + 'v5h5v-5zM' + (c[0] + 2) + ' ' + (c[1] + 2) + 'h3v3h-3z', fill: '#000', 'fill-rule': 'evenodd' }));
    });
    svg.appendChild(svgNode('path', { d: 'M9 9h3v3h-3z', fill: '#000' }));
    return svg;
  }
  function applyPoll(p, m) {
    if (m.qr && p.tile && p.qrUrl !== m.url && /^[MhvzHVLl0-9 .-]+$/.test(String(m.qr.d || ''))) {
      var svg = svgNode('svg', { viewBox: '0 0 ' + (m.qr.size | 0) + ' ' + (m.qr.size | 0), 'shape-rendering': 'crispEdges' });
      svg.appendChild(svgNode('path', { d: m.qr.d, fill: '#000' }));
      p.tile.textContent = '';
      p.tile.appendChild(svg);
      p.qrUrl = m.url;
    }
    if (p.link && typeof m.label === 'string') p.link.textContent = m.label;
    if (Array.isArray(m.counts)) {
      var total = 0;
      p.target = p.rows.map(function (_r, i) { var n = Math.max(0, Number(m.counts[i]) || 0); total += n; return n; });
      if (p.seen != null && total > p.seen && p.pulse) votePulse = Math.min(1.2, votePulse + Math.min(0.6, (total - p.seen) * 0.2));
      p.seen = total;
      p.closed = m.status === 'closed';
    }
  }
  function morphKey(el) {
    if (el.kind === 'text') return 'text:' + el.role + ':' + el.text;
    if (el.kind === 'kpi') return 'kpi:' + el.label + ':' + el.value;
    if (el.kind === 'image') return 'image:' + String(el.src || '').length + ':' + String(el.src || '').slice(-48);
    if (el.kind === 'chart') return 'chart:' + (el.labels || []).join('|');
    return el.kind + ':' + el.id;
  }
  function buildSlides() {
  POLLS = {};
  VIDEOS.forEach(function (x) { try { x.v.pause(); x.v.removeAttribute('src'); x.v.load(); } catch (e) {} });
  VIDEOS = [];
  slides.forEach(function (s) { s.root.remove(); });
  slides = (deck.slides || []).map(function (slide, slideIndex) {
    var root = document.createElement('div');
    root.className = 'slide';
    var items = [];
    var media = [];
    var charts = [];
    var morphs = [];
    (slide.elements || []).forEach(function (el) {
      var r = el.rect || { x: 0, y: 0, w: 1, h: 1 };
      var node = document.createElement('div');
      node.dataset.id = el.id;
      node.style.left = (r.x * 100) + '%';
      node.style.top = (r.y * 100) + '%';
      node.style.width = (r.w * 100) + '%';
      node.style.height = (r.h * 100) + '%';
      node.style.textAlign = el.align || 'left';
      var dur = Math.max(0.1, Math.min(6, el.duration || (el.entrance === 'draw' && el.kind === 'icon' ? 1.6 : 0.7))) * 1000;
      var delay = Math.max(0, Math.min(10, el.delay || 0)) * 1000;
      var base = { node: node, build: el.build | 0, entrance: el.entrance || 'fade', dur: dur, delay: delay };
      // A described picture, icon, chart or video reads as its description.
      if (el.alt) { node.setAttribute('role', 'img'); node.setAttribute('aria-label', String(el.alt)); }
      // What Magic move pairs it with on the next slide: its link, or its content.
      if ((el.build | 0) === 0) morphs.push({ node: node, rect: r, link: el.moveId || el.id, content: morphKey(el), size: el.kind === 'text' ? (el.size || SIZES[el.role] || 3.6) : el.kind === 'kpi' ? (el.size || 18) : 0 });
      var alignItems = el.align === 'center' ? 'center' : el.align === 'right' ? 'flex-end' : 'flex-start';
      if (el.kind === 'kpi') {
        node.className = 'el middle';
        node.style.alignItems = alignItems;
        node.style.fontFamily = FONTS[theme.displayFont] || FONTS.sans;
        var value = document.createElement('div');
        value.className = 'kpi-value';
        value.style.fontSize = 'calc(var(--u) * ' + (el.size || 18) + ')';
        node.appendChild(value);
        var label = document.createElement('div');
        label.className = 'kpi-label';
        label.style.fontSize = 'calc(var(--u) * 3.2)';
        label.style.color = muted;
        label.style.fontFamily = FONTS[theme.bodyFont] || FONTS.sans;
        label.textContent = el.label || '';
        node.appendChild(label);
        if (el.delta) {
          var delta = document.createElement('div');
          delta.className = 'kpi-delta';
          delta.style.fontSize = 'calc(var(--u) * 2.8)';
          delta.style.color = accent;
          delta.style.fontFamily = FONTS[theme.bodyFont] || FONTS.sans;
          delta.textContent = el.delta;
          node.appendChild(delta);
        }
        gradientOn(value);
        base.count = el.countUp ? el : null;
        base.valueNode = value;
        base.kpi = el;
        value.textContent = (el.prefix || '') + fmt(el.value, el.decimals) + (el.suffix || '');
        if (base.entrance === 'words' || base.entrance === 'letters' || base.entrance === 'typewriter') base.entrance = 'rise';
        items.push(base);
      } else if (el.kind === 'image') {
        node.className = 'el';
        var box = document.createElement('div');
        box.className = 'img';
        box.style.borderRadius = 'calc(var(--u) * ' + (el.radius || 0) + ')';
        var pic = document.createElement('div');
        pic.style.backgroundImage = 'url("' + String(el.src || '').replace(/"/g, '%22') + '")';
        pic.style.backgroundSize = el.fit === 'contain' ? 'contain' : 'cover';
        box.appendChild(pic);
        if (el.shade > 0) {
          var shade = document.createElement('i');
          shade.style.background = 'linear-gradient(to top, rgba(0,0,0,' + (el.shade * 0.85) + '), rgba(0,0,0,' + (el.shade * 0.15) + '))';
          box.appendChild(shade);
        }
        node.appendChild(box);
        media.push({ pic: pic, motion: el.motion || 'none' });
        if (base.entrance === 'words' || base.entrance === 'letters' || base.entrance === 'typewriter') base.entrance = 'zoom';
        items.push(base);
      } else if (el.kind === 'icon') {
        node.className = 'el icon-el';
        var iconHolder = node;
        // What the icon sits on: light inside a filled icon is cut out in this color.
        var surface = slide.background || theme.background;
        if (!/^#[0-9a-f]{6}$/i.test(surface || '')) surface = '#000000';
        if (el.badge === 'circle' || el.badge === 'square' || el.badge === 'soft') {
          var badge = document.createElement('div');
          badge.className = 'icon-badge ' + el.badge;
          var badgeColor = paintOf(el.badgeColor);
          if (el.badge === 'soft') {
            var tint = hexRgb(badgeColor === 'none' ? accent : badgeColor);
            badge.style.background = 'rgba(' + tint.map(function (v) { return Math.round(v * 255); }).join(',') + ',0.16)';
            badge.style.boxShadow = 'inset 0 0 0 1px rgba(' + tint.map(function (v) { return Math.round(v * 255); }).join(',') + ',0.28)';
          } else {
            badge.style.background = badgeColor === 'none' ? 'transparent' : badgeColor;
            if (badgeColor !== 'none') surface = badgeColor;
          }
          node.appendChild(badge);
          iconHolder = badge;
        }
        var art = el.art || { box: '0 0 24 24', parts: [] };
        var isvg = svgEl('svg', { class: 'icon', viewBox: String(art.box || '0 0 24 24').replace(/[^0-9. -]/g, ''), 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
        var iconWidth = Math.max(0.25, Math.min(4, +el.strokeWidth || 2));
        var drawn = [];
        // Shapes and numbers only (checked when the deck was read): set as attributes, never as markup.
        (art.parts || []).forEach(function (part) {
          if (!part || ['path', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'rect'].indexOf(part.tag) < 0) return;
          var attrs = {};
          for (var k in part.a) if (/^[a-z0-9]+$/.test(k)) attrs[k] = part.a[k];
          attrs.fill = iconPaint(part.fill, surface);
          attrs.stroke = iconPaint(part.stroke, surface);
          if (part.stroke) attrs['stroke-width'] = iconWidth * (+part.width || 1);
          if (+part.opacity < 1) attrs.opacity = +part.opacity;
          if (part.dx || part.dy) attrs.transform = 'translate(' + (+part.dx || 0) + ' ' + (+part.dy || 0) + ')';
          if (part.fillRule === 'evenodd') attrs['fill-rule'] = 'evenodd';
          drawn.push({ el: svgEl(part.tag, attrs, isvg), fill: attrs.fill, stroke: attrs.stroke, len: null });
        });
        iconHolder.appendChild(isvg);
        if (base.entrance === 'words' || base.entrance === 'letters' || base.entrance === 'typewriter') base.entrance = 'zoom';
        if (base.entrance === 'draw') base.drawn = drawn;
        items.push(base);
      } else if (el.kind === 'table') {
        node.className = 'el top';
        node.style.fontFamily = FONTS[theme.bodyFont] || FONTS.sans;
        node.style.fontSize = 'calc(var(--u) * ' + (el.size || 2.6) + ')';
        var tbl = document.createElement('table');
        tbl.className = 'tbl lines-' + (el.lines || 'rows') + (el.striped ? ' striped' : '') + (el.firstColumn ? ' first-col' : '');
        tbl.style.setProperty('--accent', accent);
        var trows = el.rows || [];
        var buildRows = !!el.buildRows;
        var own = Object.assign({}, base, { entrance: buildRows ? 'none' : base.entrance });
        items.push(own);
        var bodyIndex = 0;
        var numCols = numericColumns(trows, !!el.header, isNumberCell);
        trows.forEach(function (cells, ri) {
          var head = !!el.header && ri === 0;
          var tr = document.createElement('tr');
          if (el.highlightRow === ri) tr.className = 'hl';
          cells.forEach(function (text, ci) {
            var cell = document.createElement(head ? 'th' : 'td');
            if (numCols[ci]) cell.className = 'num';
            appendRich(cell, String(text || ''));
            tr.appendChild(cell);
          });
          (head ? (tbl.tHead || tbl.createTHead()) : (tbl.tBodies[0] || tbl.createTBody())).appendChild(tr);
          if (buildRows && !head) {
            // The first row comes with the table, the rest a click each.
            if (bodyIndex > 0) items.push(Object.assign({}, base, { node: tr, build: (el.build | 0) + bodyIndex, entrance: base.entrance === 'words' || base.entrance === 'letters' || base.entrance === 'typewriter' ? 'rise' : base.entrance }));
            bodyIndex++;
          }
        });
        node.appendChild(tbl);
        if (!buildRows && (own.entrance === 'words' || own.entrance === 'letters' || own.entrance === 'typewriter')) own.entrance = 'rise';
      } else if (el.kind === 'video') {
        node.className = 'el';
        var vbox = document.createElement('div');
        vbox.className = 'img vid';
        vbox.style.borderRadius = 'calc(var(--u) * ' + (el.radius || 0) + ')';
        node.appendChild(vbox);
        var vnote = document.createElement('div');
        vnote.className = 'vid-note';
        vnote.textContent = el.name || 'Video';
        if (THUMB || !el.url) {
          // A still: a dark tile with the file's name.
          vbox.appendChild(vnote);
        } else {
          var v = document.createElement('video');
          v.src = el.url;
          v.playsInline = true;
          v.preload = 'auto';
          v.style.objectFit = el.fit === 'contain' ? 'contain' : 'cover';
          // Sound from one page only: the screen the video sits on (and
          // never the editor's or the speaker view's copy).
          var cx = r.x + r.w / 2, cy = r.y + r.h / 2;
          var here = !VIEW || (cx >= VIEW.rect.x && cx < VIEW.rect.x + VIEW.rect.w && cy >= VIEW.rect.y && cy < VIEW.rect.y + VIEW.rect.h);
          v.muted = !!el.muted || editing || !here;
          vbox.appendChild(v);
          var vid = { v: v, item: base, slide: slideIndex, start: +el.start || 0, end: +el.end || 0, loop: !!el.loop, playing: false, fresh: true, failed: false };
          v.addEventListener('loadedmetadata', function () { if (vid.fresh) try { v.currentTime = vid.start || 0.01; } catch (e) {} });
          v.addEventListener('error', function () { vid.failed = true; vnote.textContent = 'Video not found: ' + (el.name || 'file'); vbox.appendChild(vnote); });
          v.addEventListener('timeupdate', function () {
            if (vid.end && v.currentTime >= vid.end) {
              if (vid.loop) v.currentTime = vid.start;
              else { v.pause(); vid.done = true; }
            }
          });
          v.loop = !!el.loop && !vid.end;
          VIDEOS.push(vid);
        }
        if (base.entrance === 'words' || base.entrance === 'letters' || base.entrance === 'typewriter') base.entrance = 'zoom';
        items.push(base);
      } else if (el.kind === 'shape') {
        node.className = 'el shape-el';
        node.__shape = el;
        drawShape(node, el, r);
        if (el.text) {
          var label = document.createElement('div');
          label.className = 'shape-text';
          label.style.fontSize = 'calc(var(--u) * ' + (el.size || 3) + ')';
          label.style.fontFamily = FONTS[theme.bodyFont] || FONTS.sans;
          var f = paintOf(el.fill);
          label.style.color = f === 'none' ? ink : lightColor(f) ? '#111111' : '#ffffff';
          appendRich(label, el.text);
          node.appendChild(label);
        }
        if (base.entrance === 'words' || base.entrance === 'letters' || base.entrance === 'typewriter') base.entrance = 'zoom';
        items.push(base);
      } else if (el.kind === 'poll') {
        node.className = 'el';
        node.style.fontFamily = FONTS[theme.bodyFont] || FONTS.sans;
        var pw = document.createElement('div');
        pw.className = 'poll-wrap';
        var poll = { id: el.id, rows: [], tile: null, link: null, totalNode: null, target: [], shown: [], seen: null, pulse: el.pulse !== false, closed: false, qrUrl: null };
        if (el.qr !== false) {
          var qcol = document.createElement('div');
          qcol.className = 'poll-qr';
          var tile = document.createElement('div');
          tile.className = 'poll-tile';
          tile.appendChild(qrStandIn());
          qcol.appendChild(tile);
          var link = document.createElement('div');
          link.className = 'poll-link';
          link.style.color = ink;
          link.textContent = editing || THUMB ? 'Scan to vote' : 'Opening the poll…';
          qcol.appendChild(link);
          pw.appendChild(qcol);
          poll.tile = tile;
          poll.link = link;
        }
        var barsCol = document.createElement('div');
        barsCol.className = 'poll-bars';
        (el.options || []).forEach(function (text, i) {
          var row = document.createElement('div');
          var top = document.createElement('div');
          top.className = 'poll-top';
          var name = document.createElement('span');
          name.textContent = text;
          name.style.color = ink;
          var count = document.createElement('b');
          count.style.color = accent;
          count.textContent = '0';
          top.appendChild(name); top.appendChild(count);
          var track = document.createElement('div');
          track.className = 'poll-track';
          track.style.background = mixHex(theme.background && theme.background !== 'transparent' ? theme.background : '#000000', ink, 0.12);
          var fill = document.createElement('div');
          fill.className = 'poll-fill';
          fill.style.background = i % 2 ? accent2 : accent;
          track.appendChild(fill);
          row.appendChild(top); row.appendChild(track);
          barsCol.appendChild(row);
          poll.rows.push({ fill: fill, count: count });
          // In the editor, a room's worth of made-up votes shows the look.
          poll.target.push(editing || THUMB ? [14, 9, 5, 3, 2, 1][i] || 1 : 0);
          poll.shown.push(editing || THUMB ? poll.target[i] : 0);
        });
        var totalNode = document.createElement('div');
        totalNode.className = 'poll-total';
        totalNode.style.color = muted;
        barsCol.appendChild(totalNode);
        poll.totalNode = totalNode;
        pw.appendChild(barsCol);
        node.appendChild(pw);
        (POLLS[el.id] = POLLS[el.id] || []).push(poll);
        if (POLL_STATE[el.id]) applyPoll(poll, POLL_STATE[el.id]);
        drawPoll(poll, true);
        base.poll = poll;
        if (base.entrance === 'words' || base.entrance === 'letters' || base.entrance === 'typewriter') base.entrance = 'rise';
        items.push(base);
      } else if (el.kind === 'live') {
        // A window: the live layer itself is placed over it, above the deck.
        // In the editor and on thumbnails it shows where that will be.
        node.className = 'el';
        if (editing || THUMB) {
          var slot = document.createElement('div');
          slot.className = 'live-slot';
          slot.style.color = muted;
          slot.style.background = mixHex(theme.background && theme.background !== 'transparent' ? theme.background : '#000000', ink, 0.07);
          slot.style.fontFamily = FONTS[theme.bodyFont] || FONTS.sans;
          slot.textContent = el.label ? 'Live: ' + el.label : 'Live: choose a layer';
          node.appendChild(slot);
        }
        if (el.frame) {
          node.style.outline = 'calc(var(--u) * 0.3) solid ' + accent;
          node.style.outlineOffset = 'calc(var(--u) * 0.25)';
        }
        if (base.entrance === 'words' || base.entrance === 'letters' || base.entrance === 'typewriter') base.entrance = 'fade';
        items.push(base);
      } else if (el.kind === 'chart') {
        node.className = 'el chart';
        var ch = makeChart(el, node);
        base.chart = ch;
        base.seriesBuild = (el.series || []).map(function (_s, k) { return (el.build | 0) + (el.buildSeries ? k : 0); });
        base.seriesStart = base.seriesBuild.map(function () { return null; });
        base.chartDur = Math.max(dur, 1100);
        if (base.entrance === 'words' || base.entrance === 'letters' || base.entrance === 'typewriter') base.entrance = 'fade';
        items.push(base);
        charts.push(base);
      } else {
        var role = el.role || 'body';
        var middle = (role === 'title' || role === 'quote' || role === 'subtitle') && (slide.layout === 'title' || slide.layout === 'statement');
        node.className = 'el r-' + role + (middle ? ' middle' : ' top');
        node.style.fontSize = 'calc(var(--u) * ' + (el.size || SIZES[role] || 3.6) + ')';
        var display = role === 'title' || role === 'quote';
        node.style.fontFamily = FONTS[display ? theme.displayFont : theme.bodyFont] || FONTS.sans;
        node.style.color = role === 'caption' ? accent : (role === 'subtitle' ? muted : ink);
        var split = base.entrance === 'words' || base.entrance === 'letters' || base.entrance === 'typewriter';
        if (role === 'bullets') {
          var list = lines(el.text);
          var own = Object.assign({}, base, { entrance: 'none' });
          items.push(own);
          list.forEach(function (text, i) {
            var line = document.createElement('span');
            line.className = 'line';
            appendRich(line, text);
            node.appendChild(line);
            if (el.revealLines) items.push(Object.assign({}, base, { node: line, build: (el.build | 0) + i, entrance: split ? 'rise' : base.entrance }));
          });
          if (!el.revealLines) own.entrance = split ? 'rise' : base.entrance;
        } else if (split) {
          if (el.gradient) node.style.color = ink;
          // One block inside the flex column, so the words flow as a paragraph.
          var flow = document.createElement('div');
          node.appendChild(flow);
          base.parts = splitInto(flow, el.text || '', base.entrance === 'words' ? 'words' : base.entrance, !!el.gradient);
          items.push(base);
        } else {
          var runs = richRuns(el.text || '');
          if (runs.some(function (r) { return r.bold || r.italic || r.highlight; })) {
            // One block inside the flex column, so styled words flow in the line.
            var para = document.createElement('div');
            node.appendChild(para);
            appendRich(para, el.text || '');
          } else {
            node.textContent = el.text || '';
          }
          if (el.gradient) gradientOn(node);
          items.push(base);
        }
      }
      root.appendChild(node);
    });
    if (deck.footer && !(deck.footer.skipTitles && ['title', 'section', 'walk-in', 'closing'].indexOf(slide.layout) >= 0)) {
      var fr = deck.footerRect || { x: 0, y: 0, w: 1, h: 1 };
      var foot = document.createElement('div');
      foot.className = 'footer';
      foot.style.left = ((fr.x + fr.w * 0.04) * 100) + '%';
      foot.style.width = (fr.w * 0.92 * 100) + '%';
      foot.style.top = ((fr.y + fr.h * 0.955) * 100) + '%';
      foot.style.color = muted;
      foot.style.fontFamily = FONTS[theme.bodyFont] || FONTS.sans;
      var ft = document.createElement('span');
      ft.textContent = deck.footer.text || '';
      foot.appendChild(ft);
      if (deck.footer.numbers) {
        var fn = document.createElement('span');
        fn.className = 'footer-n';
        fn.textContent = String(slideIndex + 1);
        foot.appendChild(fn);
      }
      root.appendChild(foot);
    }
    stage.appendChild(root);
    return { root: root, items: items, media: media, charts: charts, morphs: morphs, arrive: slide.transition || 'fade', backdrop: backdropOf(slide), shownAt: 0, place: slide.place || null };
  });
  }
  buildSlides();

  // ── Entrances ─────────────────────────────────────────────────────────
  function partStyle(span, p, how) {
    var e = ease(p);
    if (how === 'typewriter') { span.style.opacity = p > 0 ? '1' : '0'; return; }
    span.style.opacity = String(e);
    span.style.transform = 'translateY(' + ((1 - e) * (how === 'letters' ? 0.35 : 0.45)) + 'em)';
    span.style.filter = e < 1 ? 'blur(' + ((1 - e) * 0.12) + 'em)' : '';
  }
  function style(item, elapsed) {
    var n = item.node.style;
    if (item.parts) {
      var count = item.parts.length;
      var per = item.entrance === 'letters' ? 28 : item.entrance === 'typewriter' ? Math.max(18, item.dur / Math.max(1, count)) : 85;
      var span = item.entrance === 'typewriter' ? 1 : item.dur * 0.75;
      item.parts.forEach(function (s, i) { partStyle(s, elapsed === Infinity ? 1 : (elapsed - i * per) / span, item.entrance); });
      n.opacity = item.visible ? '1' : '0';
      return elapsed === Infinity || elapsed >= (count - 1) * per + span;
    }
    var p = elapsed === Infinity ? 1 : clamp01(elapsed / item.dur);
    if (item.drawn) {
      n.opacity = item.visible ? '1' : '0';
      n.transform = ''; n.clipPath = ''; n.filter = '';
      drawIcon(item.drawn, item.visible ? p : 1);
      return p >= 1;
    }
    var e = ease(p);
    var u = unit;
    n.opacity = item.visible ? String(item.entrance === 'none' || p >= 1 ? 1 : e) : '0';
    var t = '', clip = '', filter = '';
    if (p < 1 && item.visible) {
      switch (item.entrance) {
        case 'rise': t = 'translateY(' + ((1 - e) * 5 * u) + 'px)'; break;
        case 'drop': t = 'translateY(' + (-(1 - e) * 5 * u) + 'px)'; break;
        case 'slide-left': t = 'translateX(' + ((1 - e) * 9 * u) + 'px)'; break;
        case 'slide-right': t = 'translateX(' + (-(1 - e) * 9 * u) + 'px)'; break;
        case 'zoom': t = 'scale(' + (0.86 + 0.14 * easeOutBack(p)) + ')'; break;
        case 'blur': t = 'scale(' + (1.05 - 0.05 * e) + ')'; filter = 'blur(' + ((1 - e) * 1.8 * u) + 'px)'; break;
        case 'wipe': clip = 'inset(0 ' + ((1 - e) * 100) + '% 0 0)'; n.opacity = '1'; break;
        case 'mask': clip = 'inset(' + ((1 - e) * 100) + '% 0 0 0)'; t = 'translateY(' + ((1 - e) * 2.5 * u) + 'px)'; n.opacity = '1'; break;
      }
    }
    n.transform = t; n.clipPath = clip; n.filter = filter;
    return p >= 1;
  }
  // Draw in: each line draws itself along its length, then the fills fade
  // in. A shape that is only a fill is traced in its own color first.
  function drawIcon(parts, p) {
    var lines = ease(clamp01(p / 0.7)), fills = ease(clamp01((p - 0.5) / 0.5));
    parts.forEach(function (d) {
      var s = d.el.style;
      if (p >= 1) {
        s.strokeDasharray = ''; s.strokeDashoffset = ''; s.fillOpacity = ''; s.strokeOpacity = '';
        if (d.traced) { d.el.setAttribute('stroke', 'none'); d.el.removeAttribute('stroke-width'); d.traced = false; }
        return;
      }
      if (d.stroke === 'none' && d.fill !== 'none' && !d.traced) {
        d.el.setAttribute('stroke', d.fill);
        d.el.setAttribute('stroke-width', '0.6');
        d.traced = true;
      }
      if (d.len === null || !d.len) { try { d.len = d.el.getTotalLength() + 1; } catch (err) { d.len = 0; } }
      if (d.len) { s.strokeDasharray = d.len + ' ' + d.len; s.strokeDashoffset = String(d.len * (1 - lines)); }
      if (d.traced) s.strokeOpacity = String(1 - fills);
      if (d.fill !== 'none') s.fillOpacity = String(fills);
    });
  }
  function setValue(item, p) {
    if (!item.count) return;
    var k = item.kpi;
    var v = p >= 1 ? k.value : k.value * ease(p);
    item.valueNode.textContent = (k.prefix || '') + fmt(v, k.decimals) + (k.suffix || '');
  }

  // Show a slide at a build: items up to it are visible. animateFrom is the
  // build after which items play their entrance (-1 plays build 0 too, null
  // shows everything as it ends up).
  function apply(s, build, now, animateFrom) {
    var order = 0;
    s.items.forEach(function (item) {
      var visible = item.build <= build;
      item.visible = visible;
      if (visible && animateFrom !== null && item.build > animateFrom) {
        item.start = now + item.delay + (item.build === 0 ? (order++) * STAGGER_MS : 0);
        item.counting = !!item.count;
        item.node.style.opacity = '0';
      } else {
        item.start = null;
        item.counting = false;
        style(item, Infinity);
        setValue(item, 1);
      }
      if (item.chart) {
        item.seriesBuild.forEach(function (b, k) {
          if (b > build) item.seriesStart[k] = null;
          else if (animateFrom !== null && b > animateFrom) item.seriesStart[k] = now + item.delay + (b === item.build ? 120 : 0);
          else item.seriesStart[k] = -Infinity;
        });
      }
    });
  }

  var shown = { slide: -1, build: -1 };
  var wanted = { slide: 0, build: 0, instant: false, overview: false };
  if (THUMB) { wanted.build = THUMB.build == null ? 999 : THUMB.build; wanted.instant = true; }
  var fade = null; // { from, to, start }
  var picked = null;

  function readParams() {
    var p = window.shaderParams;
    if (p && typeof p === 'object') {
      if (typeof p.slide === 'number') wanted.slide = p.slide;
      if (typeof p.build === 'number') wanted.build = p.build;
      if (typeof p.overview === 'number') wanted.overview = p.overview > 0.5;
    }
  }

  window.addEventListener('message', function (event) {
    var data = event && event.data;
    if (!data || typeof data !== 'object' || !data.ghostDeck) return;
    var msg = data.ghostDeck;
    if (typeof msg.slide === 'number') wanted.slide = msg.slide;
    if (typeof msg.build === 'number') wanted.build = msg.build;
    if (typeof msg.overview === 'boolean') wanted.overview = msg.overview;
    wanted.instant = !!msg.instant;
    if (msg.replay) shown = { slide: -1, build: -1 };
    if ('pick' in msg) setPicked(msg.pick);
  });

  // The editor's live updates: a whole new deck, one element moved while it
  // is dragged, or an element hidden while its text is typed over it.
  window.addEventListener('message', function (event) {
    var data = event && event.data;
    if (!data || typeof data !== 'object') return;
    if (data.ghostDeckLoad) {
      var load = data.ghostDeckLoad;
      if (load.shaders) { GLSL.shaders = load.shaders; precompile(); }
      setDeck(load.deck);
      fit();
      if (fade) endFade(fade);
      buildSlides();
      fade = null;
      flight = null;
      mapOn = false;
      shown = { slide: -1, build: -1 };
      wanted.instant = true;
    }
    if (Array.isArray(data.ghostDeckInk)) data.ghostDeckInk.forEach(inkOp);
    if (data.ghostDeckPoll && typeof data.ghostDeckPoll === 'object') {
      var pm = data.ghostDeckPoll;
      var pid = String(pm.id || '');
      POLL_STATE[pid] = pm;
      (POLLS[pid] || []).forEach(function (p) { applyPoll(p, pm); });
    }
    if (data.ghostDeckRect) {
      var node = stage.querySelector('.slide.current [data-id="' + String(data.ghostDeckRect.id).replace(/"/g, '') + '"]');
      var r = data.ghostDeckRect.rect;
      if (node && r) {
        node.style.left = (r.x * 100) + '%'; node.style.top = (r.y * 100) + '%';
        node.style.width = (r.w * 100) + '%'; node.style.height = (r.h * 100) + '%';
        if (node.__shape) drawShape(node, node.__shape, r);
      }
    }
    if ('ghostDeckHide' in data) {
      stage.querySelectorAll('.el.hidden-edit').forEach(function (n) { n.classList.remove('hidden-edit'); });
      if (data.ghostDeckHide) {
        var hide = stage.querySelector('.slide.current [data-id="' + String(data.ghostDeckHide).replace(/"/g, '') + '"]');
        if (hide) hide.classList.add('hidden-edit');
      }
    }
  });

  function drawPoll(p, now) {
    var sum = 0, moved = false;
    p.target.forEach(function (t) { sum += t; });
    p.rows.forEach(function (r, i) {
      var t = p.target[i] || 0;
      var s = now ? t : p.shown[i] + (t - p.shown[i]) * 0.12;
      if (Math.abs(t - s) < 0.01) s = t;
      if (s !== p.shown[i] || now) moved = true;
      p.shown[i] = s;
    });
    if (!moved) return;
    var shownSum = 0;
    p.shown.forEach(function (v) { shownSum += v; });
    p.rows.forEach(function (r, i) {
      r.fill.style.width = (shownSum > 0 ? (p.shown[i] / shownSum) * 100 : 0) + '%';
      r.count.textContent = String(Math.round(p.shown[i]));
    });
    if (p.totalNode) p.totalNode.textContent = (sum === 1 ? '1 vote' : sum + ' votes') + (p.closed ? ', voting closed' : '');
  }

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

  // ── Slide transitions ─────────────────────────────────────────────────
  function smooth(a, b, x) { var k = clamp01((x - a) / (b - a)); return k * k * (3 - 2 * k); }
  function inOut(p) { return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2; }
  function stepFade(f, p) {
    var e = ease(p), F = f.from.root.style, T = f.to.root.style, u = unit;
    switch (f.kind) {
      case 'dissolve':
        F.opacity = String(1 - e); T.opacity = String(e);
        F.filter = 'blur(' + (e * 2 * u) + 'px)';
        T.filter = 'blur(' + ((1 - e) * 2 * u) + 'px)';
        break;
      case 'push':
        var pe = inOut(p);
        F.opacity = '1'; T.opacity = '1';
        F.transform = 'translateX(' + (-f.dir * pe * 100) + '%)';
        T.transform = 'translateX(' + (f.dir * (1 - pe) * 100) + '%)';
        break;
      case 'zoom':
        F.opacity = String(1 - smooth(0, 0.55, p));
        F.transform = 'scale(' + (1 + e * 0.45) + ')';
        F.filter = 'blur(' + (e * 1.5 * u) + 'px)';
        T.opacity = String(smooth(0.2, 0.9, p));
        T.transform = 'scale(' + (0.8 + 0.2 * e) + ')';
        T.filter = 'blur(' + ((1 - smooth(0.2, 1, p)) * 1.5 * u) + 'px)';
        break;
      case 'light-sweep':
        var k = smooth(0.38, 0.62, p);
        F.opacity = String(1 - k); T.opacity = String(k);
        sweep.style.opacity = String(Math.sin(Math.PI * p));
        sweep.style.transform = 'translateX(' + (f.dir > 0 ? (-100 + 330 * e) : (230 - 330 * e)) + '%) skewX(-12deg)';
        break;
      case 'magic':
        F.opacity = String(1 - smooth(0, 0.4, p)); T.opacity = '1';
        var me = 1 - inOut(p);
        f.moves.forEach(function (m) {
          m.node.style.transform = 'translate(' + (m.dx * me) + 'px,' + (m.dy * me) + 'px) scale(' + (1 + (m.sx - 1) * me) + ',' + (1 + (m.sy - 1) * me) + ')';
        });
        break;
      case 'fly':
        break;
      default:
        F.opacity = String(1 - e); T.opacity = String(e);
    }
  }

  // ── The deck's map ────────────────────────────────────────────────────
  // Every slide has a place on one large canvas (x in slide widths, y in
  // slide heights, s its size). A camera at a slide's place shows exactly that
  // slide; Fly and Overview move the camera, and every slide in view is drawn
  // where it sits, so the audience sees the talk as one map.
  var flight = null; // { from, to, start, dur }: cameras
  var inOverview = false;
  var mapOn = false;
  function overviewCam() {
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    slides.forEach(function (s) {
      var p = s.place;
      if (!p) return;
      x0 = Math.min(x0, p.x - p.s / 2); x1 = Math.max(x1, p.x + p.s / 2);
      y0 = Math.min(y0, p.y - p.s / 2); y1 = Math.max(y1, p.y + p.s / 2);
    });
    if (x0 === Infinity) return { x: 0, y: 0, s: 1 };
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, s: Math.max(x1 - x0, y1 - y0) * 1.08 };
  }
  // Part way along a flight: it pulls back far enough to see both ends, then
  // settles in, sizes changing evenly (in log) so a zoom feels the same at any scale.
  function camAt(f, now) {
    var p = inOut(clamp01((now - f.start) / f.dur));
    var a = f.from, b = f.to;
    var dx = b.x - a.x, dy = b.y - a.y, d = Math.sqrt(dx * dx + dy * dy);
    var big = Math.max(a.s, b.s);
    // Near (a detail under its topic): straight in. Further: out far enough
    // that, halfway, both ends are in view.
    var bump = d < big * 0.9 ? 0 : (d + big * 0.9) / big - 1;
    var size = Math.exp(Math.log(a.s) + (Math.log(b.s) - Math.log(a.s)) * p) * (1 + bump * Math.sin(Math.PI * p));
    return { x: a.x + dx * p, y: a.y + dy * p, s: size };
  }
  function camNow(now, cur) {
    if (flight) return camAt(flight, now);
    if (inOverview) return overviewCam();
    return cur && cur.place;
  }
  // Slides seen from afar show all their builds (and their charts drawn).
  function prepareMap(cur) {
    slides.forEach(function (s) {
      if (s === cur || s.mapReady) return;
      apply(s, 999, 0, null);
      s.items.forEach(function (item) {
        if (item.chart) { item.chart.draw(item.seriesStart.map(function () { return 1; })); item.drawn = null; }
      });
      s.mapReady = true;
    });
  }
  function rgba(hex, a) { var c = hexRgb(hex); return 'rgba(' + Math.round(c[0] * 255) + ',' + Math.round(c[1] * 255) + ',' + Math.round(c[2] * 255) + ',' + a + ')'; }
  function layoutMap(c) {
    var fill = theme.background && theme.background !== 'transparent' ? theme.background : '#000000';
    slides.forEach(function (s) {
      var R = s.root.style, p = s.place;
      if (!p || !c) { R.opacity = '0'; return; }
      var k = p.s / c.s, tx = (p.x - c.x) / c.s, ty = (p.y - c.y) / c.s;
      // Out of view (or too small to read): not drawn.
      if (Math.abs(tx) > 0.52 + k / 2 || Math.abs(ty) > 0.52 + k / 2 || k < 0.015) { if (R.opacity !== '0') R.opacity = '0'; return; }
      R.opacity = '1';
      R.transform = 'translate(' + (tx * 100) + '%,' + (ty * 100) + '%) scale(' + k + ')';
      // Seen from afar, a slide is a framed card on the map; close up, just the slide.
      var w = clamp01((1 / k - 1.12) * 1.4);
      R.boxShadow = w > 0 ? '0 0 0 calc(var(--u) * ' + (0.22 / k) + ') ' + rgba(ink, 0.24 * w) : '';
      R.background = w > 0 ? rgba(fill, 0.42 * w) : '';
    });
  }
  function endMap(cur) {
    slides.forEach(function (s) {
      var R = s.root.style;
      R.transform = ''; R.boxShadow = ''; R.background = '';
      R.opacity = s === cur ? '1' : '0';
    });
    mapOn = false;
  }
  function endFade(f) {
    if (f.kind === 'fly') return;
    var F = f.from.root.style, T = f.to.root.style;
    F.opacity = '0'; F.transform = ''; F.filter = '';
    T.opacity = '1'; T.transform = ''; T.filter = '';
    sweep.style.opacity = '0';
    f.moves.forEach(function (m) { m.node.style.transform = ''; m.node.style.transformOrigin = ''; m.hide.style.visibility = ''; });
  }
  // Pair what the two slides share; each pair glides from the old place to the new.
  function startMagic(f) {
    var sw = stage.clientWidth || 1, sh = stage.clientHeight || 1;
    var used = [];
    f.to.morphs.forEach(function (mt) {
      var mf = null;
      f.from.morphs.forEach(function (c) { if (!mf && used.indexOf(c) < 0 && c.link === mt.link) mf = c; });
      if (!mf) f.from.morphs.forEach(function (c) { if (!mf && used.indexOf(c) < 0 && c.content === mt.content) mf = c; });
      if (!mf) return;
      used.push(mf);
      var sx = mf.rect.w / mt.rect.w, sy = mf.rect.h / mt.rect.h;
      // Text and numbers keep their shape: they grow or shrink with the type size.
      if (mt.size > 0 && mf.size > 0) { sx = mf.size / mt.size; sy = sx; }
      f.moves.push({ node: mt.node, hide: mf.node, dx: (mf.rect.x - mt.rect.x) * sw, dy: (mf.rect.y - mt.rect.y) * sh, sx: sx, sy: sy });
      mt.node.style.transformOrigin = '0 0';
      mf.node.style.visibility = 'hidden';
      // Already on screen: no entrance.
      f.to.items.forEach(function (item) {
        if (item.node === mt.node || mt.node.contains(item.node)) { item.start = null; item.counting = false; style(item, Infinity); setValue(item, 1); }
      });
    });
    stepFade(f, 0);
  }

  function frame(now) {
    if (window.innerWidth !== fitW || window.innerHeight !== fitH) fit();
    readParams();
    if (slides.length) {
      var target = { slide: Math.max(0, Math.min(slides.length - 1, Math.floor(wanted.slide) || 0)), build: Math.max(0, Math.floor(wanted.build) || 0) };
      var instant = wanted.instant;
      if (target.slide !== shown.slide || target.build !== shown.build) {
        var next = slides[target.slide];
        if (target.slide !== shown.slide) {
          var first = shown.slide < 0;
          var forward = !first && target.slide > shown.slide;
          var prev = first ? null : slides[shown.slide];
          if (fade) { endFade(fade); fade = null; }
          slides.forEach(function (s) { if (s !== prev && s !== next) s.root.style.opacity = '0'; s.root.classList.toggle('current', s === next); });
          // Going forward plays the new slide's transition; going back, the one being left.
          var kind = forward ? next.arrive : (prev ? prev.arrive : 'fade');
          if (!prev || instant || kind === 'none') kind = null;
          if (kind === 'fly' && !(prev.place && next.place)) kind = 'zoom';
          // Where the camera is now: a flight already under way carries on from there.
          var camFrom = mapOn ? camNow(now, prev) : (prev && prev.place);
          if (inOverview) kind = null;
          else if (mapOn && kind !== 'fly') { flight = null; endMap(prev); }
          next.mapReady = false;
          fade = kind ? { from: prev, to: next, start: now, kind: kind, dir: forward ? 1 : -1, dur: TRANSITION_MS[kind] || SLIDE_FADE_MS, moves: [] } : null;
          if (!fade) {
            if (prev) prev.root.style.opacity = '0';
            next.root.style.opacity = '1';
          }
          next.shownAt = now;
          var arriveAt = now;
          if (fade && fade.kind === 'fly') {
            prepareMap(next);
            flight = { from: camFrom, to: next.place, start: now, dur: fade.dur };
            mapOn = true;
            // The slide's first build plays in as the camera closes in.
            arriveAt = now + fade.dur * 0.35;
          }
          apply(next, target.build, arriveAt, instant || inOverview ? null : (first || forward ? -1 : null));
          if (fade && fade.kind === 'magic') startMagic(fade);
        } else {
          apply(next, target.build, now, instant || target.build < shown.build ? null : shown.build);
        }
        shown = target;
      }
      var cur = slides[shown.slide];
      // Into the overview of the map, or back to the slide.
      if (wanted.overview !== inOverview && cur.place && !THUMB) {
        var c0 = mapOn ? camNow(now, cur) : cur.place;
        inOverview = wanted.overview;
        if (fade) { endFade(fade); fade = null; }
        prepareMap(cur);
        flight = { from: c0, to: inOverview ? overviewCam() : cur.place, start: now, dur: OVERVIEW_MS };
        mapOn = true;
      }
      if (mapOn) {
        if (inOverview) prepareMap(cur);
        layoutMap(camNow(now, cur));
        if (flight && now - flight.start >= flight.dur) {
          flight = null;
          if (!inOverview) endMap(cur);
        }
      }
      var fp = 1;
      if (fade) {
        var raw = clamp01((now - fade.start) / fade.dur);
        fp = raw >= 1 ? 1 : ease(raw);
        stepFade(fade, raw);
      }
      if (gl) {
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        // One screen of a stage draws its background at a tick of the shared
        // clock and says which, so the host sends the screens' frames of the
        // same moment to the core together.
        var bnow = now;
        var tick = null;
        if (VIEW) { tick = Math.floor((now + CLOCK) / FRAME_MS); bnow = tick * FRAME_MS - CLOCK; }
        if (fade && fp < 1) drawBackdrop(fade.from.backdrop, 1, bnow);
        drawBackdrop(cur.backdrop, fade ? fp : 1, bnow);
        if (tick !== null && window.ghostHost && window.ghostHost.drew) window.ghostHost.drew(tick);
      } else {
        cur.root.style.background = THUMB && THUMB.image ? 'transparent' : cur.backdrop.fill;
      }
      if (fade && fp >= 1) { endFade(fade); fade = null; }
      votePulse *= 0.95;
      if (votePulse < 0.002) votePulse = 0;
      cur.items.forEach(function (item) {
        if (item.poll) drawPoll(item.poll, false);
        if (item.start != null) {
          var el = now - item.start;
          if (el < 0) item.node.style.opacity = '0';
          else {
            var done = style(item, el);
            if (item.counting) setValue(item, el / 1300);
            if (done && (!item.counting || el >= 1300)) { item.start = null; item.counting = false; style(item, Infinity); setValue(item, 1); }
          }
        }
        if (item.chart) {
          var prog = item.seriesStart.map(function (s) { return s == null ? 0 : s === -Infinity ? 1 : clamp01((now - s) / item.chartDur); });
          // Redraw only while it moves (or the page changed size).
          var key = prog.join(',') + '|' + unit;
          if (key !== item.drawn) { item.chart.draw(prog); item.drawn = key; }
        }
      });
      var since = (now - cur.shownAt) / 1000;
      cur.media.forEach(function (m) {
        var t = '';
        if (m.motion === 'drift') t = 'scale(1.1) translate(' + (Math.sin(since * 0.07) * 2.2) + '%, ' + (Math.cos(since * 0.05) * 1.6) + '%)';
        else if (m.motion === 'push-in') t = 'scale(' + (1 + 0.14 * (1 - Math.exp(-since / 14))) + ')';
        else if (m.motion === 'pull-out') t = 'scale(' + (1.16 - 0.14 * (1 - Math.exp(-since / 14))) + ')';
        if (t !== m.lastT) { m.pic.style.transform = t; m.lastT = t; }
      });
    }
    VIDEOS.forEach(function (x) {
      // Plays when its slide is up and its click has come; in the editor it
      // stays on its first frame.
      var want = !editing && !x.failed && !x.done && x.slide === shown.slide && x.item.visible;
      if (want && !x.playing) {
        if (x.fresh) { try { x.v.currentTime = x.start; } catch (e) {} x.fresh = false; }
        x.playing = true;
        var p = x.v.play();
        // Sound may be refused until the page is used: play silent instead.
        if (p && p.catch) p.catch(function () { x.v.muted = true; x.v.play().catch(function () {}); });
      } else if (!want && x.playing) {
        x.playing = false;
        x.v.pause();
      }
      // Off its slide, it starts over next time.
      if (x.slide !== shown.slide && !x.fresh) { x.fresh = true; x.done = false; }
    });
    inkFrame(performance.now());
    // A thumbnail is a still: a few frames to lay it out, then it stops.
    if (THUMB && ++thumbFrames > 3) return;
    requestAnimationFrame(frame);
  }
  var thumbFrames = 0;
  requestAnimationFrame(frame);
})();`;

/** The deck as the page reads it: each slide with its backdrop's shader key. */
export function deckForPage(deck: PresentationDeck): PresentationDeck {
  const places = mapPlaces(deck);
  return {
    ...deck,
    // Each slide's place on the deck's map, for Fly and Overview.
    // The footer runs along the bottom of the main screen.
    ...(deck.footer ? { footerRect: isMultiScreen(deck) ? mainScreen(deckStage(deck)).rect : { x: 0, y: 0, w: 1, h: 1 } } : {}),
    slides: deck.slides.map((slide, i) => ({
      ...slide,
      backdropKey: backdropKey(slideBackdrop(deck, slide)),
      place: places[i],
      // A video plays from the app's own file address; an icon comes drawn in its look.
      elements: slide.elements.map((e) => (e.kind === 'video' ? { ...e, url: deckVideoUrl(e.src) }
        : e.kind === 'icon' ? { ...e, art: iconArt(cleanIconNodes(e.nodes), e.look, { color: e.color, color2: e.color2 }) } : e)),
    })),
  };
}

/** Where a slide page plays a video file from (the app's ghost-asset address). */
export function deckVideoUrl(path: string): string {
  if (!path) return '';
  if (/^(https?|ghost-asset|blob):/i.test(path) || /^data:video\//i.test(path)) return path;
  let p = path.replace(/\\/g, '/');
  if (!p.startsWith('/')) p = '/' + p;
  return 'ghost-asset://localhost' + p.split('/').map((part) => encodeURIComponent(part).replace(/%3A/gi, ':')).join('/');
}

/** What the editor sends a running page so it shows an edited deck without reloading. */
export function deckLiveUpdate(deck: PresentationDeck): { deck: PresentationDeck; shaders: Record<string, string> } {
  return { deck: deckForPage(deck), shaders: usedShaders(deck) };
}

export interface DeckPageOptions {
  /** The editor's preview: every typeface, since the theme may change while it runs. */
  allFonts?: boolean;
  /** A still of one slide for a thumbnail: no shader, the background as a picture.
   *  `build` is how many clicks in (default: all of them). */
  thumbnail?: { slide: number; image: string | null; build?: number };
  /**
   * One part of a stage (0..1 of the whole slide) that this page fills its
   * window with. `epoch` (ms since 1970) is shared by every part's page so
   * their backgrounds move as one picture.
   */
  view?: { rect: DeckRect; epoch: number };
}

/** The complete page for a deck. */
export function buildDeckPage(deck: PresentationDeck, options: DeckPageOptions = {}): string {
  const fonts: Record<string, string> = {};
  for (const f of DECK_FONTS) fonts[f.id] = deckFontStack(f.id);
  const thumb = options.thumbnail;
  const shown = thumb ? { ...deck, slides: deck.slides.slice(thumb.slide, thumb.slide + 1) } : deck;
  const glsl = {
    prelude: thumb ? '' : SHADER_PRELUDE,
    main: thumb ? '' : SHADER_MAIN,
    vertex: thumb ? '' : BACKDROP_VERTEX_SOURCE,
    shaders: thumb ? {} : usedShaders(shown),
  };
  const faces = options.allFonts ? DECK_FONTS.map((f) => f.id) : [deck.theme.displayFont, deck.theme.bodyFont];
  return [
    '<!doctype html>',
    '<html><head><meta charset="utf-8">',
    '<meta name="ghost-arcade-background" content="transparent">',
    '<meta name="ghost-arcade-deck" content="1">',
    `<title>${escapeHtml(deck.name)}</title>`,
    `<style>${deckFontFaces(faces)}\n${PAGE_STYLE}</style>`,
    '</head><body>',
    '<div id="stage"><canvas id="bg"></canvas></div>',
    `<script type="application/json" id="deck-data">${scriptSafeJson(deckForPage(shown))}</script>`,
    `<script type="application/json" id="deck-fonts">${scriptSafeJson(fonts)}</script>`,
    `<script type="application/json" id="deck-sizes">${scriptSafeJson(DECK_TEXT_SIZES)}</script>`,
    `<script type="application/json" id="deck-glsl">${scriptSafeJson(glsl)}</script>`,
    thumb ? `<script type="application/json" id="deck-thumb">${scriptSafeJson({ image: thumb.image, build: thumb.build ?? null })}</script>` : '',
    !thumb && options.view ? `<script type="application/json" id="deck-view">${scriptSafeJson(options.view)}</script>` : '',
    `<script>var richRuns = ${richRuns.toString()};
var isNumberCell = ${isNumberCell.toString()};
var numericColumns = ${numericColumns.toString()};
${PAGE_SCRIPT}</script>`,
    '</body></html>',
  ].join('\n');
}

/** True for a page this module built. */
export function isDeckPage(html: string | null | undefined): boolean {
  return /<meta name="ghost-arcade-deck" content="1">/.test(String(html ?? ''));
}

/** Every built-in background, for pickers. */
export const DECK_BACKDROP_CHOICES = DECK_SHADERS.map((s) => ({ id: s.id, name: s.name }));

function escapeHtml(value: string): string {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}
