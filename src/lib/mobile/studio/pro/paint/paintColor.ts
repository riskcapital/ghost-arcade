/** Paint's colours: the swatches, hex and HSV conversions (0..1 channels). */
export type Rgb = [number, number, number];

export const SWATCHES = ['#ffffff', '#ff7759', '#ff3b6b', '#ff4fd8', '#b388f5', '#5278ff', '#18c9ff', '#46d18a', '#c8ff4f', '#ffe14f', '#f0a640', '#000000'];
export const hex = (c: Rgb) => '#' + c.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
export const fromHex = (h: string): Rgb => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as Rgb;
export function hsvToRgb([h, s, v]: Rgb): Rgb {
  const f = (n: number) => { const k = (n + h * 6) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return [f(5), f(3), f(1)];
}
export function rgbToHsv([r, g, b]: Rgb): Rgb {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [((h / 6) + 1) % 1, mx ? d / mx : 0, mx];
}
