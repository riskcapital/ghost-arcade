/**
 * The APPARITION start-up loader's picture: the word drawn out of drifting
 * light filaments that settle into wide-tracked type, then hold with a slow
 * light sweep while the engine finishes. Plain 2D canvas (the GPU engine it
 * waits for is the one still starting), deterministic in `t`, so a still at
 * any moment is the same picture the live loader shows then.
 */

export const LOADER_WORD = 'APPARITION';

export interface LoaderParticle {
  /** Where it settles, in CSS pixels of the canvas. */
  tx: number;
  ty: number;
  /** When it starts to settle and how long that takes (seconds). */
  delay: number;
  dur: number;
  /** Its filament: orbit radius, start angle, drift speed, lane offset. */
  radius: number;
  angle: number;
  speed: number;
  lane: number;
  seed: number;
}

export interface LoaderLayout {
  width: number;
  height: number;
  fontSize: number;
  tracking: number;
  /** The word's box (CSS pixels). */
  word: { x: number; y: number; width: number; height: number };
  particles: LoaderParticle[];
  /** Canvas the word is drawn on once, for the crisp type over the light. */
  type: HTMLCanvasElement | OffscreenCanvas | null;
}

/** Small, fast, seeded random (mulberry32). */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const LOADER_FONT = "'Geist', 'Avenir Next', 'Helvetica Neue', system-ui, sans-serif";

function makeCanvas(w: number, h: number): HTMLCanvasElement | OffscreenCanvas | null {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(Math.max(1, w), Math.max(1, h));
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = Math.max(1, w);
    c.height = Math.max(1, h);
    return c;
  }
  return null;
}

/** Lay the word out for a canvas of this size and pick the points the light settles on. */
export function layoutLoader(width: number, height: number, scale = 1): LoaderLayout {
  const fontSize = Math.max(11, Math.min(width * 0.062, height * 0.15, 76));
  const tracking = fontSize * 0.46;
  const font = `200 ${fontSize}px ${LOADER_FONT}`;
  const w = Math.ceil(width * scale);
  const h = Math.ceil(height * scale);
  const type = makeCanvas(w, h);
  const ctx = type?.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  let wordWidth = fontSize * 0.72 * LOADER_WORD.length + tracking * (LOADER_WORD.length - 1);
  const letters: { ch: string; x: number }[] = [];
  if (ctx) {
    ctx.font = font;
    const widths = [...LOADER_WORD].map((ch) => ctx.measureText(ch).width);
    wordWidth = widths.reduce((a, b) => a + b, 0) + tracking * (LOADER_WORD.length - 1);
    let x = (width - wordWidth) / 2;
    [...LOADER_WORD].forEach((ch, i) => { letters.push({ ch, x }); x += widths[i] + tracking; });
  }
  const baseY = height / 2 + fontSize * 0.34;
  const word = { x: (width - wordWidth) / 2, y: baseY - fontSize * 0.72, width: wordWidth, height: fontSize * 0.74 };
  const particles: LoaderParticle[] = [];
  if (ctx && type) {
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.font = font;
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'alphabetic';
    for (const l of letters) ctx.fillText(l.ch, l.x, baseY);
    // Points on the strokes: a grid over the word box, kept where the type is.
    const x0 = Math.max(0, Math.floor(word.x * scale) - 2);
    const y0 = Math.max(0, Math.floor(word.y * scale) - 2);
    const bw = Math.min(w - x0, Math.ceil(word.width * scale) + 4);
    const bh = Math.min(h - y0, Math.ceil(word.height * scale * 1.1) + 4);
    if (bw > 0 && bh > 0) {
      const data = ctx.getImageData(x0, y0, bw, bh).data;
      const target = Math.min(1500, Math.max(260, Math.round(wordWidth * 2.1)));
      // Pick a step that gives about `target` points.
      let ink = 0;
      for (let i = 3; i < data.length; i += 4 * 3) if (data[i] > 110) ink++;
      const step = Math.max(1, Math.round(Math.sqrt((ink * 3) / target)));
      const rnd = random(0x9e3779b9 ^ Math.round(width * 7 + height));
      const cx = width / 2;
      const cy = height / 2;
      const reach = Math.hypot(width, height) * 0.5;
      for (let y = 0; y < bh; y += step) {
        for (let x = 0; x < bw; x += step) {
          if (data[(y * bw + x) * 4 + 3] <= 110) continue;
          const tx = (x0 + x) / scale + (rnd() - 0.5) * 0.6;
          const ty = (y0 + y) / scale + (rnd() - 0.5) * 0.6;
          const across = (tx - word.x) / Math.max(1, word.width);
          particles.push({
            tx, ty,
            delay: 0.04 + across * 0.45 + rnd() * 0.35,
            dur: 0.75 + rnd() * 0.5,
            radius: reach * (0.35 + rnd() * 0.75),
            angle: Math.atan2(ty - cy, tx - cx) + (rnd() - 0.5) * 1.6,
            speed: (0.18 + rnd() * 0.3) * (rnd() < 0.5 ? -1 : 1),
            lane: (rnd() - 0.5) * 2,
            seed: rnd() * 1000,
          });
        }
      }
    }
  }
  return { width, height, fontSize, tracking, word, particles, type };
}

const ease = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Where particle `p` is at time `t` (CSS pixels). */
export function particleAt(p: LoaderParticle, t: number, width: number, height: number): { x: number; y: number; k: number } {
  const cx = width / 2;
  const cy = height / 2;
  // The filament: a slow elliptical drift with a breathing lane.
  const a = p.angle + t * p.speed;
  const r = p.radius * (1 - 0.08 * Math.sin(t * 0.9 + p.seed));
  const ox = cx + Math.cos(a) * r;
  const oy = cy + Math.sin(a) * r * 0.42 + p.lane * height * 0.06 * Math.sin(t * 0.7 + p.seed * 0.3);
  const k = ease(clamp01((t - p.delay) / p.dur));
  // Settled light keeps a faint life of its own.
  const jx = Math.sin(t * 2.3 + p.seed) * 0.35;
  const jy = Math.cos(t * 1.9 + p.seed * 1.7) * 0.35;
  return { x: ox + (p.tx + jx - ox) * k, y: oy + (p.ty + jy - oy) * k, k };
}

export interface LoaderFrame {
  /** Seconds since the loader appeared. */
  t: number;
  /** 0..1, how far start-up has got (shown by the line). */
  progress: number;
  /** 0..1 overall opacity (fade in / out). */
  alpha: number;
  /** Still picture, no motion (reduced motion). */
  still?: boolean;
}

/**
 * Draw one frame. `ctx` is already scaled to CSS pixels. Draws the veil, the
 * light and the type; the stage label and line are DOM, so they translate.
 */
export function drawLoader(ctx: CanvasRenderingContext2D, layout: LoaderLayout, frame: LoaderFrame): void {
  const { width, height, word, particles } = layout;
  const t = frame.still ? 6 : frame.t;
  ctx.save();
  ctx.clearRect(0, 0, width, height);
  ctx.globalAlpha = frame.alpha;
  // The veil: deep blue-black, lighter where the word forms.
  const veil = ctx.createRadialGradient(width / 2, height / 2, 0, width / 2, height / 2, Math.hypot(width, height) * 0.6);
  veil.addColorStop(0, 'rgba(14, 20, 34, 0.94)');
  veil.addColorStop(0.55, 'rgba(7, 10, 18, 0.95)');
  veil.addColorStop(1, 'rgba(3, 4, 8, 0.97)');
  ctx.fillStyle = veil;
  ctx.fillRect(0, 0, width, height);
  // A low horizon of light behind the word.
  const glow = ctx.createRadialGradient(width / 2, word.y + word.height / 2, 0, width / 2, word.y + word.height / 2, word.width * 0.62);
  const settle = clamp01((t - 0.6) / 1.2);
  glow.addColorStop(0, `rgba(96, 132, 255, ${0.10 + 0.08 * settle})`);
  glow.addColorStop(1, 'rgba(96, 132, 255, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  ctx.globalCompositeOperation = 'lighter';
  const sweep = (((t - 1.6) % 2.6) + 2.6) % 2.6 / 2.6; // 0..1 across the word, after it forms
  const sweepX = word.x - word.width * 0.2 + sweep * word.width * 1.4;
  const lw = Math.max(0.8, layout.fontSize / 60);
  ctx.lineCap = 'round';
  for (const p of particles) {
    const now = particleAt(p, t, width, height);
    const prev = particleAt(p, t - 0.035, width, height);
    const band = t > 1.6 ? Math.exp(-Math.pow((p.tx - sweepX) / (word.width * 0.06), 2)) : 0;
    const flight = 1 - now.k;
    const a = (0.14 + 0.5 * now.k + 0.6 * band) * (1 - 0.45 * flight * now.k * 4 * (1 - now.k)) * frame.alpha;
    // Far light is cool blue; settled light goes white.
    const rC = Math.round(130 + 125 * now.k);
    const gC = Math.round(160 + 95 * now.k);
    ctx.strokeStyle = `rgba(${rC}, ${gC}, 255, ${a})`;
    ctx.lineWidth = lw * (0.6 + 0.4 * flight);
    ctx.beginPath();
    ctx.moveTo(prev.x, prev.y);
    ctx.lineTo(now.x + 0.01, now.y);
    ctx.stroke();
  }
  ctx.globalCompositeOperation = 'source-over';
  // The crisp type resolves over the light once it has gathered.
  if (layout.type) {
    const typeAlpha = clamp01((t - 0.85) / 0.95) * 0.94 * frame.alpha;
    if (typeAlpha > 0) {
      ctx.globalAlpha = typeAlpha;
      ctx.shadowColor = 'rgba(120, 150, 255, 0.85)';
      ctx.shadowBlur = layout.fontSize * 0.4;
      ctx.drawImage(layout.type as CanvasImageSource, 0, 0, width, height);
    }
  }
  ctx.restore();
}
