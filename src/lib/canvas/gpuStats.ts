// Formatting for the GPU debug HUD.

export function formatGpuMs(value: any): string {
  const n = Number(value);
  return Number.isFinite(n) ? `${n.toFixed(2)}ms` : 'n/a';
}

export function formatGpuBytes(value: any): string {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return '0 MB';
  return `${(n / (1024 * 1024)).toFixed(n >= 10 * 1024 * 1024 ? 1 : 2)} MB`;
}

export function gpuLayerGraphStats(layer: any): { cpuMs: string; passCount: number } {
  const shader = layer?.shader ?? {};
  const stats = shader?.smoke ?? shader;
  const passes = Array.isArray(stats?.passes) ? stats.passes : [];
  return {
    cpuMs: formatGpuMs(stats?.graphCpuMs),
    passCount: passes.length,
  };
}

export function gpuQualityAppliedSummary(layer: any): string {
  const applied = layer?.quality?.applied;
  if (!applied || typeof applied !== 'object') return 'no caps';
  const keys = Object.keys(applied);
  if (!keys.length) return 'no caps';
  return keys.slice(0, 3).map((key) => `${key}:${applied[key]?.to}`).join('  ');
}
