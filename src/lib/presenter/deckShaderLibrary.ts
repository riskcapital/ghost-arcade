/**
 * The larger set of slide backgrounds, by mood. Same rules as the first set
 * in deckShaders.ts: `vec3 background(vec2 uv, float t)`, colored only from
 * the theme (uBg, uAccent, uAccent2, uInk), slow, and quiet enough in the
 * middle for text to sit on.
 */

export type DeckMood = 'calm' | 'launch' | 'tech' | 'luxury' | 'nature' | 'abstract';

export const DECK_MOODS: readonly { id: DeckMood; name: string }[] = [
  { id: 'calm', name: 'Calm and corporate' },
  { id: 'launch', name: 'Bold launch' },
  { id: 'tech', name: 'Tech' },
  { id: 'luxury', name: 'Luxury' },
  { id: 'nature', name: 'Nature' },
  { id: 'abstract', name: 'Abstract' },
];

export interface DeckLibraryShader { id: string; name: string; mood: DeckMood; code: string }

export const DECK_SHADER_LIBRARY: readonly DeckLibraryShader[] = [
  // ── Calm and corporate ───────────────────────────────────────────────
  {
    id: 'drift-lines',
    name: 'Drift lines',
    mood: 'calm',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv);
  vec2 q = rot(0.5) * p;
  float v = q.y * 14.0 + 0.6 * sin(q.x * 2.0 + t * 0.3) + t * 0.15;
  float d = abs(fract(v) - 0.5);
  float w = fwidth(v) * 1.5;
  float line = 1.0 - smoothstep(0.0, w, 0.5 - d);
  float fade = 1.0 - smoothstep(-0.2, 0.9, length(p - vec2(0.3, 0.1)));
  vec3 col = mix(uBg, mix(uAccent, uAccent2, uv.x), 0.16 * fade);
  col += mix(uAccent, uAccent2, uv.y) * line * 0.22 * fade;
  return col;
}`,
  },
  {
    id: 'paper-light',
    name: 'Window light',
    mood: 'calm',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv);
  vec2 l = vec2(0.5 * sin(t * 0.07), 0.35 + 0.05 * cos(t * 0.11));
  float light = exp(-length(p - l) * 1.6);
  float tex = fbm(p * 6.0 + t * 0.01) * 0.5 + noise(p * 120.0) * 0.5;
  vec3 col = uBg + (mix(uAccent, uInk, 0.55) - uBg) * light * 0.38;
  col += mix(uAccent, uAccent2, 0.5) * exp(-length(p - l * 0.4) * 0.9) * 0.1;
  col += (tex - 0.5) * 0.035;
  col += uAccent2 * 0.1 * (1.0 - smoothstep(0.0, 0.7, length(p + vec2(0.6, 0.4))));
  return col;
}`,
  },
  {
    id: 'blinds',
    name: 'Blinds',
    mood: 'calm',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv);
  vec2 q = rot(-0.35) * p;
  float s = 0.5 + 0.5 * sin(q.y * 25.0 - t * 0.3);
  float bands = smoothstep(0.2, 1.0, s) * (0.55 + 0.45 * fbm(q * 3.0 + t * 0.05));
  float shaft = exp(-pow((q.x + 0.15 * sin(t * 0.1)) * 1.4, 2.0));
  vec3 lightc = mix(uAccent, uInk, 0.35);
  return uBg + lightc * bands * shaft * 0.14 + lightc * shaft * 0.05 + uAccent2 * 0.07 * (1.0 - uv.y);
}`,
  },
  {
    id: 'waves-soft',
    name: 'Soft waves',
    mood: 'calm',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv);
  vec3 col = uBg;
  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    float y = 0.08 - fi * 0.1 + 0.05 * sin(p.x * (1.2 + fi * 0.3) + t * (0.2 + fi * 0.05) + fi);
    float below = 1.0 - smoothstep(-0.004, 0.004, p.y - y);
    vec3 c = mix(uAccent, uAccent2, fi / 4.0);
    col = mix(col, mix(uBg, c, 0.1 + fi * 0.035), below * 0.6);
    col += c * exp(-abs(p.y - y) * 90.0) * 0.06;
  }
  return col;
}`,
  },

  // ── Bold launch ──────────────────────────────────────────────────────
  {
    id: 'starburst',
    name: 'Starburst',
    mood: 'launch',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv) - vec2(0.0, -0.05);
  float a = atan(p.y, p.x);
  float r = length(p);
  float rays = pow(0.5 + 0.5 * sin(a * 18.0 + t * 0.4), 6.0) + 0.6 * pow(0.5 + 0.5 * sin(a * 7.0 - t * 0.25), 8.0);
  vec3 c = mix(uAccent, uAccent2, 0.5 + 0.5 * sin(a * 2.0 + t * 0.1));
  vec3 col = uBg + c * rays * exp(-r * 1.3) * 0.32;
  col += mix(uAccent, uInk, 0.5) * exp(-r * 5.0) * 0.45;
  return col;
}`,
  },
  {
    id: 'tunnel',
    name: 'Light tunnel',
    mood: 'launch',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv);
  float r = length(p) + 0.001;
  float a = atan(p.y, p.x);
  float z = 0.35 / r + t * 0.6;
  float rings = pow(0.5 + 0.5 * cos(z * 6.2832), 10.0);
  float seg = 0.6 + 0.4 * sin(a * 6.0 + z * 2.0);
  float depth = smoothstep(0.04, 0.6, r);
  vec3 c = mix(uAccent, uAccent2, 0.5 + 0.5 * sin(z * 0.8));
  vec3 col = uBg + c * rings * seg * depth * 0.8;
  col += c * pow(0.5 + 0.5 * cos(z * 6.2832), 2.0) * depth * 0.08;
  col += uAccent2 * exp(-r * 4.0) * 0.25;
  return col;
}`,
  },
  {
    id: 'spotlights',
    name: 'Spotlights',
    mood: 'launch',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv);
  float ar = uRes.x / uRes.y;
  vec3 col = uBg;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    vec2 o = vec2((fi - 1.0) * 0.33 * ar, 0.62);
    float ang = 0.35 * sin(t * 0.35 + fi * 2.1);
    vec2 d = p - o;
    vec2 dir = vec2(sin(ang), -cos(ang));
    float along = dot(d, dir);
    float across = abs(d.x * dir.y - d.y * dir.x);
    float cone = (1.0 - smoothstep(0.0, 0.16 * max(along, 0.0) + 0.01, across)) * step(0.0, along);
    vec3 c = i == 1 ? uAccent2 : uAccent;
    col += mix(c, uInk, 0.3) * cone * exp(-along * 0.9) * 0.32;
  }
  col += uAccent * 0.12 * exp(-pow((p.y + 0.5) * 6.0, 2.0));
  return col;
}`,
  },
  {
    id: 'hyperspace',
    name: 'Hyperspace',
    mood: 'launch',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv);
  float a = atan(p.y, p.x) / 6.2832 + 0.5;
  float r = length(p);
  float cells = 90.0;
  float id = floor(a * cells);
  float h = hash(vec2(id, 3.1));
  float speed = 0.3 + h * 0.7;
  float head = fract(h * 7.0 + t * speed * 0.3) * 1.2;
  float streak = smoothstep(head - 0.3 * speed, head, r) * (1.0 - smoothstep(head, head + 0.01, r));
  float thin = 1.0 - smoothstep(0.05, 0.22, abs(fract(a * cells) - 0.5));
  streak *= thin * step(0.45, h) * smoothstep(0.05, 0.3, r);
  vec3 col = uBg + mix(uAccent, uInk, h) * streak * (head / 1.2) * 0.85;
  col += uAccent2 * exp(-r * 3.0) * 0.14;
  return col;
}`,
  },
  {
    id: 'shockwave',
    name: 'Pulse rings',
    mood: 'launch',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv);
  float r = length(p);
  vec3 col = uBg + uAccent2 * 0.08 * exp(-r * 2.0);
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float ph = fract(t * 0.12 + fi / 3.0);
    float ring = exp(-pow((r - ph * 1.4) * 18.0, 2.0)) * (1.0 - ph);
    col += mix(uAccent, uAccent2, fi / 2.0) * ring * 0.45;
  }
  col += uAccent * exp(-r * 6.0) * 0.22;
  return col;
}`,
  },

  // ── Tech ─────────────────────────────────────────────────────────────
  {
    id: 'grid-glow',
    name: 'Glowing grid',
    mood: 'tech',
    code: `vec3 background(vec2 uv, float t) {
  vec2 a = aspectUv(uv);
  vec2 p = a * 8.0;
  vec2 g = abs(fract(p) - 0.5);
  vec2 w = fwidth(p) * 1.2;
  float line = max(1.0 - smoothstep(0.0, w.x, 0.5 - g.x), 1.0 - smoothstep(0.0, w.y, 0.5 - g.y));
  float wave = 0.2 + 0.8 * pow(0.5 + 0.5 * sin(length(p) * 0.6 - t * 1.2), 6.0);
  float cd = length(vec2(0.5) - g);
  float node = (1.0 - smoothstep(0.03, 0.07, cd)) * step(0.7, hash(floor(p + 0.5) + floor(t * 0.5)));
  float fade = 1.0 - smoothstep(0.2, 1.1, length(a));
  vec3 col = uBg + uAccent * line * wave * 0.32 * fade;
  col += mix(uAccent2, uInk, 0.3) * node * 0.6 * fade;
  return col;
}`,
  },
  {
    id: 'circuit',
    name: 'Circuit',
    mood: 'tech',
    code: `vec3 background(vec2 uv, float t) {
  vec2 a = aspectUv(uv);
  vec2 p = a * 10.0;
  vec2 c = floor(p);
  vec2 f = fract(p) - 0.5;
  float h = hash(c);
  float d = h < 0.33 ? abs(f.y) : h < 0.66 ? abs(f.x) : abs(f.x - f.y) * 0.7071;
  float along = h < 0.33 ? f.x : f.y;
  float w = fwidth(p.x) * 1.5;
  float trace = 1.0 - smoothstep(0.03, 0.03 + w, d);
  float flow = pow(0.5 + 0.5 * sin((c.x + c.y) * 0.7 + along * 3.1416 - t * 2.0), 8.0);
  float lf = length(f);
  float pad = step(0.85, hash(c + 7.0)) * ((1.0 - smoothstep(0.12, 0.12 + w, lf)) - (1.0 - smoothstep(0.06, 0.06 + w, lf)));
  float fade = (1.0 - smoothstep(0.3, 1.3, length(a))) * (0.12 + 0.88 * smoothstep(0.15, 0.6, length(a)));
  vec3 col = uBg + mix(uBg, uAccent, 0.35) * trace * 0.5 * fade;
  col += uAccent2 * trace * flow * 0.55 * fade + uAccent * pad * 0.45 * fade;
  return col;
}`,
  },
  {
    id: 'dots-matrix',
    name: 'Dot matrix',
    mood: 'tech',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv) * 26.0;
  vec2 c = floor(p) + 0.5;
  vec2 f = p - c;
  vec2 q = c / 26.0;
  float wave = 0.5 + 0.5 * sin(length(q - vec2(0.3 * sin(t * 0.2), 0.0)) * 9.0 - t * 1.4);
  float n = noise(q * 3.0 + t * 0.2);
  float s = 0.06 + 0.3 * wave * n;
  float w = fwidth(p.x);
  float dotm = 1.0 - smoothstep(s - w, s + w, length(f));
  return uBg + mix(uAccent, uAccent2, n) * dotm * (0.25 + 0.75 * wave) * 0.55;
}`,
  },
  {
    id: 'data-rain',
    name: 'Data rain',
    mood: 'tech',
    code: `vec3 background(vec2 uv, float t) {
  float cols = 40.0 * uRes.x / uRes.y;
  float x = uv.x * cols;
  float ci = floor(x);
  float h = hash(vec2(ci, 9.0));
  float speed = 0.12 + h * 0.3;
  float d = fract(uv.y + t * speed + h * 10.0);
  float trail = pow(d, 7.0);
  float cy = floor(uv.y * 60.0);
  float glyph = step(0.4, hash(vec2(ci, cy + floor(t * (2.0 + 4.0 * h)))));
  float colmask = 1.0 - smoothstep(0.22, 0.34, abs(fract(x) - 0.5));
  float on = step(0.35, h);
  vec3 c = mix(uAccent, uInk, step(0.985, d) * 0.8);
  return uBg + c * trail * glyph * colmask * on * 0.6 + uAccent2 * 0.05 * uv.y;
}`,
  },
  {
    id: 'hex',
    name: 'Hex cells',
    mood: 'tech',
    code: `vec3 background(vec2 uv, float t) {
  vec2 a = aspectUv(uv);
  vec2 p = a * 7.0;
  vec2 r = vec2(1.0, 1.7320508);
  vec2 hh = r * 0.5;
  vec2 ga = mod(p, r) - hh;
  vec2 gb = mod(p - hh, r) - hh;
  vec2 g = dot(ga, ga) < dot(gb, gb) ? ga : gb;
  vec2 id = floor((p - g) * 10.0 + 0.5);
  vec2 ag = abs(g);
  float edge = 0.5 - max(dot(ag, normalize(r)), ag.x);
  float w = fwidth(p.x) * 1.5;
  float line = 1.0 - smoothstep(0.0, w, edge - 0.01);
  float lit = pow(0.5 + 0.5 * sin(hash(id) * 6.2832 + t * (0.3 + 0.6 * hash(id + 3.0))), 12.0);
  float fade = 1.0 - smoothstep(0.2, 1.2, length(a));
  vec3 c = mix(uAccent, uAccent2, hash(id + 1.0));
  return uBg + c * (line * 0.22 + lit * smoothstep(0.0, 0.3, edge) * 0.22) * fade;
}`,
  },
  {
    id: 'network',
    name: 'Network',
    mood: 'tech',
    code: `vec2 nwPoint(vec2 cell, float t) {
  vec2 h = vec2(hash(cell), hash(cell + 17.0));
  return cell + 0.5 + 0.38 * sin(h * 6.2832 + t * (0.25 + h * 0.3));
}
float nwSeg(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float k = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * k);
}
vec3 background(vec2 uv, float t) {
  vec2 a = aspectUv(uv);
  vec2 p = a * 5.0;
  vec2 c = floor(p);
  float w = fwidth(p.x);
  float lines = 0.0;
  float nodes = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 cell = c + vec2(float(x), float(y));
      vec2 q = nwPoint(cell, t);
      nodes += 1.0 - smoothstep(0.03, 0.03 + w * 1.5, length(p - q));
      vec2 r1 = nwPoint(cell + vec2(1.0, 0.0), t);
      vec2 r2 = nwPoint(cell + vec2(0.0, 1.0), t);
      vec2 r3 = nwPoint(cell + vec2(1.0, 1.0), t);
      lines += (1.0 - smoothstep(0.0, w * 1.5, nwSeg(p, q, r1))) * (1.0 - smoothstep(0.8, 1.5, length(r1 - q)));
      lines += (1.0 - smoothstep(0.0, w * 1.5, nwSeg(p, q, r2))) * (1.0 - smoothstep(0.8, 1.5, length(r2 - q)));
      lines += (1.0 - smoothstep(0.0, w * 1.5, nwSeg(p, q, r3))) * (1.0 - smoothstep(0.9, 1.6, length(r3 - q))) * 0.6;
    }
  }
  float fade = 1.0 - smoothstep(0.2, 1.2, length(a));
  vec3 col = uBg + uAccent * min(lines, 1.0) * 0.22 * fade;
  col += mix(uAccent2, uInk, 0.4) * min(nodes, 1.0) * 0.6 * fade;
  return col;
}`,
  },

  // ── Luxury ───────────────────────────────────────────────────────────
  {
    id: 'gold-dust',
    name: 'Gold dust',
    mood: 'luxury',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv);
  vec3 col = uBg + uAccent * 0.08 * exp(-length(p - vec2(0.2, 0.15)) * 2.0);
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float sc = 14.0 + fi * 10.0;
    vec2 q = p * sc + vec2(t * (0.05 + fi * 0.03), -t * (0.15 + fi * 0.06)) * sc * 0.08;
    vec2 c = floor(q);
    vec2 f = fract(q) - 0.5;
    float h = hash(c + fi * 13.0);
    vec2 off = (vec2(hash(c + 1.3), hash(c + 7.1)) - 0.5) * 0.6;
    float d = length(f - off);
    float tw = 0.5 + 0.5 * sin(t * (1.0 + h * 3.0) + h * 30.0);
    float rad = 0.05 + 0.1 * h;
    float on = step(0.55, h);
    float spark = (1.0 - smoothstep(0.0, rad, d)) * on;
    float halo = exp(-d * 9.0) * on * 0.25;
    col += mix(uAccent, uInk, 0.45) * (spark + halo) * tw * (1.0 - fi * 0.25);
  }
  return col;
}`,
  },
  {
    id: 'marble',
    name: 'Marble',
    mood: 'luxury',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv) * 2.0;
  vec2 q = vec2(fbm(p + t * 0.02), fbm(p + vec2(4.0, 1.0) - t * 0.015));
  float v = sin((p.x + p.y) * 3.0 + q.x * 6.0 + q.y * 4.0);
  float vein = pow(1.0 - abs(v), 14.0);
  float vein2 = pow(1.0 - abs(sin((p.x - p.y) * 5.0 + q.y * 9.0)), 30.0);
  vec3 base = mix(uBg, mix(uBg, uInk, 0.08), fbm(p * 1.5));
  return base + uAccent * vein * 0.3 + mix(uAccent2, uInk, 0.5) * vein2 * 0.14;
}`,
  },
  {
    id: 'velvet',
    name: 'Velvet',
    mood: 'luxury',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv);
  float f = fbm(vec2(p.x * 2.0 + t * 0.03, p.y * 0.6));
  float folds = sin(p.x * 9.0 + f * 6.0 + sin(p.y * 2.0 + t * 0.1) * 1.5);
  float sheen = pow(0.5 + 0.5 * folds, 3.0);
  vec3 col = mix(uBg, uAccent, 0.14 + 0.28 * sheen);
  col = mix(col, uAccent2, 0.14 * smoothstep(0.3, 1.0, uv.y));
  col += uInk * pow(0.5 + 0.5 * folds, 18.0) * 0.1;
  return col * (0.6 + 0.4 * smoothstep(-0.8, 0.4, p.y));
}`,
  },
  {
    id: 'caustics',
    name: 'Pool light',
    mood: 'luxury',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv) * 3.0;
  float c = 0.0;
  for (int n = 0; n < 3; n++) {
    float fn = float(n);
    p += vec2(sin(p.y * 1.7 + t * 0.3 + fn), cos(p.x * 1.5 - t * 0.25 + fn * 1.3)) * 0.35;
    c += abs(sin(p.x * 2.0) * sin(p.y * 2.0));
  }
  c /= 3.0;
  float v = exp(-c * 9.0);
  vec3 col = mix(uBg, uAccent, 0.12 + 0.1 * uv.y);
  return col + mix(uAccent, uInk, 0.55) * v * 0.45;
}`,
  },
  {
    id: 'satin',
    name: 'Satin sheen',
    mood: 'luxury',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv);
  vec2 q = rot(0.6) * p;
  float w = q.x + 0.15 * sin(q.y * 3.0 + t * 0.2) + 0.08 * fbm(q * 2.0 + t * 0.05);
  float band = exp(-pow((fract(w * 1.3 - t * 0.05) - 0.5) * 4.0, 2.0)) * (0.55 + 0.45 * sin(w * 0.9 + t * 0.07));
  float folds = 0.5 + 0.5 * sin(q.x * 4.0 + fbm(q * 1.5) * 3.0);
  vec3 col = mix(uBg, mix(uAccent, uAccent2, uv.x), 0.06 + 0.12 * folds + 0.3 * band);
  return col + mix(uInk, uAccent, 0.3) * pow(band, 10.0) * 0.22;
}`,
  },

  // ── Nature ───────────────────────────────────────────────────────────
  {
    id: 'ocean',
    name: 'Ocean',
    mood: 'nature',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv);
  vec3 col = mix(uBg, mix(uAccent2, uInk, 0.2), smoothstep(-0.1, 0.6, p.y) * 0.22);
  col += mix(uAccent, uInk, 0.5) * exp(-length(p - vec2(0.25, 0.12)) * 5.0) * 0.32;
  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    float depth = fi / 4.0;
    float y = -0.02 - depth * 0.1 + 0.015 * (1.0 + depth * 2.0) * sin(p.x * (6.0 - fi) + t * (0.5 + fi * 0.15) + fi * 1.7) + 0.01 * noise(vec2(p.x * 8.0 + t, fi));
    float below = 1.0 - smoothstep(-0.003, 0.003, p.y - y);
    vec3 c = mix(mix(uBg, uAccent, 0.3 - depth * 0.15), uBg, depth * 0.4);
    col = mix(col, c, below);
    col += uInk * 0.08 * exp(-abs(p.y - y) * 300.0);
  }
  return col;
}`,
  },
  {
    id: 'clouds',
    name: 'Clouds',
    mood: 'nature',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv);
  vec2 q = p * vec2(1.2, 2.2) + vec2(t * 0.03, 0.0);
  float f = fbm(q * 2.0 + fbm(q * 1.5 - t * 0.02));
  float cloud = smoothstep(0.45, 0.85, f);
  vec3 sky = mix(uBg, uAccent2, 0.22 * smoothstep(-0.5, 0.5, p.y));
  vec3 col = mix(sky, mix(uAccent, uInk, 0.55), cloud * 0.5);
  return col + uAccent * 0.12 * exp(-length(p - vec2(-0.3, 0.3)) * 2.5);
}`,
  },
  {
    id: 'dunes',
    name: 'Dunes',
    mood: 'nature',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv);
  vec3 col = mix(uBg, mix(uAccent, uInk, 0.3), smoothstep(-0.2, 0.5, p.y) * 0.16);
  col += uAccent2 * 0.22 * exp(-length(p - vec2(0.0, 0.05)) * 3.0);
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float ph = p.x * (1.5 + fi * 0.7) + fi * 2.3 + t * 0.03 * (fi + 1.0);
    float y = 0.02 - fi * 0.12 + 0.06 * sin(ph) + 0.03 * fbm(vec2(p.x * 2.0 + fi * 5.0, fi));
    float below = 1.0 - smoothstep(-0.002, 0.002, p.y - y);
    float shade = 0.5 + 0.5 * sin(ph + 1.2);
    vec3 c = mix(uBg, mix(uAccent, uAccent2, fi / 3.0), 0.42 - fi * 0.09) * (0.7 + 0.3 * shade);
    col = mix(col, c, below);
  }
  return col;
}`,
  },
  {
    id: 'fireflies',
    name: 'Fireflies',
    mood: 'nature',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv);
  float ar = uRes.x / uRes.y;
  vec3 col = mix(uBg, mix(uBg, uAccent2, 0.28), (1.0 - smoothstep(-0.5, 0.5, p.y)));
  for (int i = 0; i < 18; i++) {
    float fi = float(i);
    vec2 h = vec2(hash(vec2(fi, 1.0)), hash(vec2(fi, 2.0)));
    vec2 pos = (h - 0.5) * vec2(ar, 1.0) + 0.08 * vec2(sin(t * (0.2 + h.x * 0.3) + fi), cos(t * (0.17 + h.y * 0.3) + fi * 1.3));
    float blink = pow(0.5 + 0.5 * sin(t * (0.6 + h.x) + fi * 2.0), 3.0);
    float d = length(p - pos);
    col += mix(uAccent, uInk, 0.3) * (exp(-d * 60.0) * 0.9 + exp(-d * 12.0) * 0.1) * blink;
  }
  return col;
}`,
  },

  // ── Abstract ─────────────────────────────────────────────────────────
  {
    id: 'voronoi',
    name: 'Cells',
    mood: 'abstract',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv) * 4.0;
  vec2 c = floor(p);
  vec2 f = fract(p);
  float d1 = 8.0;
  float d2 = 8.0;
  vec2 best = vec2(0.0);
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 h = vec2(hash(c + g), hash(c + g + 5.3));
      vec2 o = 0.5 + 0.4 * sin(t * 0.3 + h * 6.2832);
      float d = length(g + o - f);
      if (d < d1) { d2 = d1; d1 = d; best = c + g; } else if (d < d2) { d2 = d; }
    }
  }
  vec3 cc = mix(uAccent, uAccent2, hash(best));
  vec3 col = mix(uBg, cc, 0.1 + 0.16 * (1.0 - d1));
  return col + mix(cc, uInk, 0.5) * (1.0 - smoothstep(0.0, 0.06, d2 - d1)) * 0.28;
}`,
  },
  {
    id: 'kaleido',
    name: 'Kaleidoscope',
    mood: 'abstract',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv);
  float r = length(p);
  float seg = 6.2832 / 8.0;
  float a = abs(mod(atan(p.y, p.x) + t * 0.03, seg) - seg * 0.5);
  vec2 q = vec2(cos(a), sin(a)) * r;
  float f = fbm(q * 3.0 + vec2(t * 0.1, 0.0));
  float g = fbm(q * 6.0 - f * 2.0 + t * 0.05);
  vec3 col = mix(uBg, uAccent, smoothstep(0.35, 0.8, f) * 0.42);
  col = mix(col, uAccent2, smoothstep(0.5, 0.9, g) * 0.36);
  return mix(uBg, col, 0.45 + 0.55 * (1.0 - smoothstep(0.1, 1.3, r)));
}`,
  },
  {
    id: 'flow',
    name: 'Flow',
    mood: 'abstract',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv) * 2.0;
  float n = fbm(p * 0.8 + t * 0.04);
  vec2 q = p + vec2(cos(n * 6.2832), sin(n * 6.2832)) * 0.6;
  float v = q.y * 10.0 + fbm(q * 1.5) * 4.0 - t * 0.2;
  float lines = pow(0.5 + 0.5 * sin(v * 3.1416), 22.0);
  return uBg + mix(uAccent, uAccent2, n) * lines * 0.38 + mix(uBg, uAccent2, 0.2) * n * 0.18;
}`,
  },
  {
    id: 'blobs',
    name: 'Blobs',
    mood: 'abstract',
    code: `vec3 background(vec2 uv, float t) {
  vec2 p = aspectUv(uv);
  float ar = uRes.x / uRes.y;
  float field = 0.0;
  vec3 tint = vec3(0.0);
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    vec2 c = vec2(0.42 * ar * sin(t * (0.11 + fi * 0.03) + fi * 2.1), 0.35 * cos(t * (0.09 + fi * 0.04) + fi * 1.3));
    vec2 d = p - c;
    float k = 0.035 / (dot(d, d) + 0.002);
    field += k;
    tint += k * mix(uAccent, uAccent2, fi / 5.0);
  }
  tint /= max(field, 0.001);
  float m = smoothstep(0.9, 1.3, field);
  float rim = smoothstep(0.75, 0.95, field) - m;
  return mix(uBg, tint, m * 0.5) + tint * max(rim, 0.0) * 0.32 + tint * 0.05 * min(field, 2.0);
}`,
  },
];

/** The mood of the first, smaller set of backgrounds. */
export const DECK_SHADER_MOODS: Record<string, DeckMood> = {
  aurora: 'nature',
  silk: 'luxury',
  mesh: 'calm',
  glow: 'calm',
  horizon: 'launch',
  bokeh: 'luxury',
  contours: 'tech',
  ribbons: 'abstract',
  liquid: 'abstract',
  halftone: 'tech',
  beams: 'launch',
  smoke: 'abstract',
  gradient: 'calm',
};
