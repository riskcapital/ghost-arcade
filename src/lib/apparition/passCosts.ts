import type { RendererStatus } from '../api/native-renderer';

type Report = RendererStatus['gpu_pass_timing'];

// Totals are cumulative. Divide by sampled frames so repeated bloom levels
// and shadow casters contribute their combined cost per sampled frame.
export function passCosts(before: Report, after: Report) {
  if (!before || !after || after.frames <= before.frames) return [];
  const frames = after.frames - before.frames;
  return Object.entries(after.passes)
    .filter(([name]) => /^(forge|matter)-/.test(name) && name !== 'forge-layer')
    .map(([name, [total]]) => ({ name, ms: (total - (before.passes[name]?.[0] ?? 0)) / frames }))
    .filter(({ ms }) => Number.isFinite(ms) && ms > 0)
    .sort((a, b) => b.ms - a.ms)
    .slice(0, 5);
}
