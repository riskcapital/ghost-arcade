/**
 * The Apparition Studio copilot: a plain-English description becomes an
 * editable node graph. The model answers with nodes and wires from the
 * studio's catalog; the graph is compiled (compiler.ts), then validated
 * and test-rendered by the core, and any problem goes back to the model,
 * like the bundle generator (generator.ts).
 */
import { compileGraph, type CompileIssue } from './compiler';
import type { CoreValidation } from './api';
import { bundleProducer } from './registry';
import { issueText } from './schema';
import type { ApparitionGraph, ParamValue } from './studio/graph';
import { NODE_DEFS, inputPins } from './studio/nodes';
import { buildGraph } from './studio/templates';
import { freeId, MAX_REPAIRS, type Complete, type Validate } from './generator';

/** The node catalog as the model reads it. */
export function catalogText(): string {
  return NODE_DEFS.map((d) => {
    const pins = inputPins(d).map((p) => `${p.key}:${p.type}${p.multi ? '[]' : ''}`).join(', ');
    const outs = d.outputs.map((p) => `${p.key}:${p.type}`).join(', ');
    const settings = d.params.map((p) => {
      if (p.kind === 'select') return `${p.key}=${p.options?.map((o) => o.value).join('|')}`;
      if (p.kind === 'color') return `${p.key}=[r,g,b 0-255]`;
      if (p.kind === 'toggle') return `${p.key}=true|false`;
      if (p.kind === 'text' || p.kind === 'code') return `${p.key}="text"`;
      return `${p.key}=${p.min}..${p.max}`;
    }).join(', ');
    return `- ${d.type} (${d.label}, ${d.family}): ${d.description}\n  inputs: ${pins || 'none'}; outputs: ${outs || 'none'}; settings: ${settings || 'none'}`;
  }).join('\n');
}

const SYSTEM = () => `You design node graphs in Apparition Studio, the visual editor for Ghost Arcade's real-time 3D sculptures (60 FPS, physically lit, for projection mapping and VJ shows). A graph compiles to GPU code. Make clean, editable graphs of 8 to 14 nodes.

How graphs work:
- For an endless world, connect world.out to output.pelagic. It needs no mesh or camera. Use space="0" for underwater and "1" for outer space. Connect mercury, creatures, garden, relics, palette and response to the matching world inputs. Wire tendrils.out to creatures.tendrils. Wire plankton, school and thermocline directly to output. Use response for master audio. World settings with scalar pins accept expose or midiCc only.
- A form node (ribbonArray, catenary, petals, helix, mirrorOrbs for strands; blockGrid, blockRing for blocks) starts a mesh. Deformers and glow nodes take "in" (geo) and give "out" (geo); chain them. The end of a chain goes into output.meshA (and optionally a second chain into output.meshB).
- Each mesh gets a material: pbrMetal.out into output.materialA / materialB.
- Fields: glassCore.field or sdfShape.out (or sdfCombine) go into anchor.field or fieldRepel.field. Use one field per graph. glassCore.out into output.glass renders refractive glass at (0, 0.9, 0), radius about 0.6.
- For mesh deformation, every number setting is also an input pin: wire a signal output (audioBands.bass, kickSnare.kick, lfo.out, memory.strain, strandCoords.along, math.out, expose.out ...) into it to animate it live. Color settings take colorControl.out.
- Materials, glass, lights and camera settings can only follow expose / colorControl nodes, not live signals.
- expose, midiCc and colorControl become controls on the layer (at most 16).
- For sculptures, add a spotlight (and maybe a rimLight) into output.lights, a camera into output.camera, smoke into output.smoke.
- Units are meters; the sculpture sits around (0, 0.9, 0) within about 1.5 m. Keep vertex budgets modest (strands x rows x sides under 300000).

Node catalog:
${catalogText()}

Reply with one JSON object in a \`\`\`json block:
{ "label": "Name", "description": "One sentence.", "nodes": [ { "id": "short-id", "type": "nodeType", "values": { "setting": value } } ], "wires": [ ["fromNode.outputPort", "toNode.inputPin"] ] }
Omit "values" entries that keep their defaults. Output ports named "out" may be written as just the node id.`;

/** The model's graph JSON as a studio graph (laid out), or null. */
export function readGraphReply(text: string, takenIds: Iterable<string> = []): ApparitionGraph | null {
  const block = /```(?:json)?\s*\n([\s\S]*?)```/.exec(text)?.[1] ?? text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  let raw: any;
  try {
    raw = JSON.parse(block);
  } catch {
    return null;
  }
  if (!raw || !Array.isArray(raw.nodes)) return null;
  const label = String(raw.label ?? 'Copilot Sculpture').slice(0, 60);
  const nodes = raw.nodes
    .filter((n: any) => n && typeof n.id === 'string' && typeof n.type === 'string')
    .map((n: any) => [n.id.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24) || 'n', n.type, (n.values && typeof n.values === 'object' ? n.values : {}) as Record<string, ParamValue>] as [string, string, Record<string, ParamValue>]);
  const wires = (Array.isArray(raw.wires) ? raw.wires : [])
    .map((w: any) => (Array.isArray(w) ? w : [w?.from, w?.to]))
    .filter((w: any[]) => typeof w[0] === 'string' && typeof w[1] === 'string')
    .map((w: string[]) => [w[0], w[1]] as [string, string]);
  return buildGraph(freeId(label, takenIds), label, nodes, wires, typeof raw.description === 'string' ? raw.description : undefined);
}

export interface CopilotResult {
  graph?: ApparitionGraph;
  issues: string[];
  attempts: number;
  test?: CoreValidation;
}

function graphJson(graph: ApparitionGraph): string {
  return JSON.stringify({
    label: graph.label,
    nodes: graph.nodes.map((n) => ({ id: n.id, type: n.type, values: n.values })),
    wires: graph.wires.map((w) => [`${w.from.node}.${w.from.port}`, `${w.to.node}.${w.to.port}`]),
  });
}

/** Describe → graph → compile → test-render, repairing up to MAX_REPAIRS times. */
export async function graphFromPrompt(prompt: string, complete: Complete, validate: Validate, options: { current?: ApparitionGraph; takenIds?: Iterable<string>; onStatus?: (m: string) => void } = {}): Promise<CopilotResult> {
  let ask = options.current
    ? `Here is the current graph:\n\`\`\`json\n${graphJson(options.current)}\n\`\`\`\nChange it as follows, keeping what works: ${prompt}\nReply with the complete updated graph.`
    : `Build a graph for: ${prompt}`;
  let issues: string[] = [];
  let graph: ApparitionGraph | null = null;
  for (let attempt = 1; attempt <= 1 + MAX_REPAIRS; attempt++) {
    options.onStatus?.(attempt === 1 ? 'Designing the graph' : `Fixing the graph (attempt ${attempt})`);
    const reply = await complete(SYSTEM(), ask);
    graph = readGraphReply(reply, options.takenIds);
    if (!graph) {
      issues = ['The reply had no graph JSON.'];
      ask = 'Your reply did not contain the graph as a ```json block with "nodes" and "wires". Reply with the complete graph.';
      continue;
    }
    if (options.current) graph.id = options.current.id;
    const compiled = compileGraph(graph);
    const nodeLabel = (i: CompileIssue) => (i.node ? `${i.node}: ` : '');
    if (!compiled.bundle) {
      issues = compiled.issues.map((i) => `${nodeLabel(i)}${i.message}`);
    } else {
      options.onStatus?.('Compiling and test-rendering');
      const test = await validate(bundleProducer(compiled.bundle));
      if (!test) return { graph, issues: ['The native render core is not running, so the graph could not be test-rendered.'], attempts: attempt };
      if (test.ok) return { graph, issues: [], attempts: attempt, test };
      issues = test.diagnostics.map(issueText);
    }
    ask = `The graph did not compile:\n${issues.map((i) => `- ${i}`).join('\n')}\n\nThe graph was:\n\`\`\`json\n${graphJson(graph)}\n\`\`\`\nFix it and reply with the complete corrected graph.`;
  }
  return { graph: graph ?? undefined, issues, attempts: 1 + MAX_REPAIRS };
}
