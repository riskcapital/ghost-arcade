/**
 * Each block's GPU cost, from the render core's pass timing (cumulative
 * totals per pass name): a mesh's kernel (`apparition-mesh-<i>`), each
 * picture effect (`apparition-fx-<n>`), and the native systems' own passes.
 * Measured while the system plays on a layer.
 */
import type { ApparitionGraph } from './graph';

type Report = { frames: number; passes: Record<string, [number, number]> } | undefined;

const SYSTEM_PASSES: Array<[RegExp, string[]]> = [
  [/^goo-/, ['goo']],
  [/^matter-/, ['matterSystem']],
  [/^forge-cloth/, ['clothSheet']],
  [/^forge-particles/, ['particleSwarm']],
  [/^forge-smoke/, ['fluidSmoke']],
  [/^(field|particle-field)/, ['particleField']],
];

/** Milliseconds per frame by node id, between two reports. */
export function blockCosts(graph: ApparitionGraph, before: Report, after: Report): Map<string, number> {
  const out = new Map<string, number>();
  if (!before || !after || after.frames <= before.frames) return out;
  const frames = after.frames - before.frames;
  const outNode = graph.nodes.find((n) => n.type === 'output');
  if (!outNode) return out;
  const into = (node: string, port: string) => graph.wires.find((w) => w.to.node === node && w.to.port === port)?.from.node;
  const meshes = ['meshA', 'meshB'].map((p) => into(outNode.id, p));
  const fx: string[] = [];
  for (let at = into(outNode.id, 'picture'), guard = 0; at && guard < 8; at = into(at, 'in'), guard++) fx.unshift(at);
  const add = (id: string | undefined, ms: number) => id && out.set(id, (out.get(id) ?? 0) + ms);
  for (const [name, [total]] of Object.entries(after.passes)) {
    const ms = (total - (before.passes[name]?.[0] ?? 0)) / frames;
    if (!(ms > 0) || !Number.isFinite(ms)) continue;
    let m = /^apparition-mesh-(\d+)$/.exec(name);
    if (m) {
      add(meshes[Number(m[1])], ms);
      continue;
    }
    m = /^apparition-fx-(\d+)$/.exec(name);
    if (m) {
      add(fx[Number(m[1]) - 1], ms);
      continue;
    }
    for (const [re, types] of SYSTEM_PASSES) {
      if (!re.test(name)) continue;
      for (const n of graph.nodes.filter((x) => types.includes(x.type))) add(n.id, ms);
    }
  }
  return out;
}
