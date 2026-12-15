/**
 * "Generate 3D Apparition": a bundle written by the user's chosen model
 * (Settings > AI: provider, key and model, the same path as the ISF shader
 * generator), checked and test-rendered before anything is saved.
 *
 * Each attempt is parsed, its manifest checked (schema.ts), then the core
 * compiles the WGSL and runs it on the GPU (`apparition_validate` with
 * `test`). Any problem goes back to the model with the exact messages, up
 * to two silent repairs. A follow-up prompt refines the last bundle.
 */
import { completeWithAI, type AIProvider } from '$lib/api/ai-client';
import { validateInCore, type BundleFiles, type CoreValidation } from './api';
import { bundleProducer } from './registry';
import { issueText, parseBundle, type ApparitionBundle, type BundleIssue } from './schema';
import { starterKitText } from './starterKit';

export const MAX_REPAIRS = 2;

export interface GeneratorSettings {
  provider: AIProvider;
  apiKey: string;
  model?: string;
}

export interface GenerateRequest {
  prompt: string;
  /** The bundle to refine, for a follow-up. */
  previous?: BundleFiles;
  /** Ids already installed: the new bundle gets a free one. */
  takenIds?: Iterable<string>;
  onStatus?: (message: string) => void;
}

export interface GenerateResult {
  files?: BundleFiles;
  bundle?: ApparitionBundle;
  issues: BundleIssue[];
  attempts: number;
  /** The core's test render of the accepted bundle. */
  test?: CoreValidation;
}

/** The completion call, replaceable in tests. */
export type Complete = (system: string, prompt: string) => Promise<string>;
/** The core check, replaceable in tests. */
export type Validate = (producer: Record<string, unknown>) => Promise<CoreValidation | null>;

const SYSTEM = () => `You are an expert real-time graphics artist and WGSL programmer. You write Apparition systems for Ghost Arcade, a projection mapping and VJ application: 3D sculptures that move with music, rendered live at 60 FPS. Follow the contract exactly: the bundle is checked by a strict compiler and test-rendered on the GPU before anyone sees it.

${starterKitText()}`;

/** The fenced blocks of a reply: manifest, mesh and field. */
export function readReply(text: string): BundleFiles | null {
  const blocks = [...text.matchAll(/```([\w.-]*)[^\n]*\n([\s\S]*?)```/g)].map((m) => ({ lang: m[1].toLowerCase(), body: m[2] }));
  const manifest = blocks.find((b) => b.lang === 'json' || /^\s*\{[\s\S]*"schemaVersion"/.test(b.body));
  const wgsl = blocks.filter((b) => b !== manifest && (b.lang.includes('wgsl') || /\bfn\s+\w+\s*\(/.test(b.body)));
  const mesh = wgsl.find((b) => /\bfn\s+(weave|block)\s*\(/.test(b.body));
  const field = wgsl.find((b) => b !== mesh && /\bfn\s+apparitionField\s*\(/.test(b.body));
  if (!manifest || !mesh) return null;
  return { manifest: manifest.body.trim(), mesh: mesh.body.trim() + '\n', field: field ? field.body.trim() + '\n' : '' };
}

/** A free id from a label or the model's id. */
export function freeId(wanted: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const base = wanted.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'apparition';
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) if (!used.has(`${base}-${n}`)) return `${base}-${n}`;
}

/** Give the manifest a free id (and keep its JSON readable). */
function withId(files: BundleFiles, taken: Iterable<string>): BundleFiles {
  try {
    const raw = JSON.parse(files.manifest);
    raw.id = freeId(String(raw.id || raw.label || 'apparition'), taken);
    raw.schemaVersion = 1;
    return { ...files, manifest: JSON.stringify(raw, null, 2) };
  } catch {
    return files;
  }
}

function fenced(files: BundleFiles): string {
  return `\`\`\`json\n${files.manifest}\n\`\`\`\n\`\`\`wgsl\n${files.mesh}\`\`\`\n${files.field?.trim() ? `\`\`\`wgsl\n${files.field}\`\`\`\n` : ''}`;
}

export function firstPrompt(request: GenerateRequest): string {
  if (request.previous) {
    return `Here is the current bundle:\n\n${fenced(request.previous)}\nChange it as follows, keeping everything else that works: ${request.prompt}\n\nReply with the complete updated bundle.`;
  }
  return `Create a new Apparition system: ${request.prompt}\n\nReply with the complete bundle.`;
}

export function repairPrompt(files: BundleFiles | null, issues: BundleIssue[], reply: string): string {
  const problems = issues.map((i) => `- ${issueText(i)}`).join('\n');
  const shown = files ? fenced(files) : reply.slice(0, 6000);
  return `Your bundle did not pass the checks:\n${problems}\n\nThe bundle was:\n\n${shown}\nFix every problem and reply with the complete corrected bundle (all files, fenced as before).`;
}

/** Write, check, test-render and repair until the bundle passes or the repairs run out. */
export async function generateBundle(request: GenerateRequest, complete: Complete, validate: Validate = (p) => validateInCore(p, true)): Promise<GenerateResult> {
  const taken = [...(request.takenIds ?? [])];
  let prompt = firstPrompt(request);
  let issues: BundleIssue[] = [];
  let files: BundleFiles | null = null;
  for (let attempt = 1; attempt <= 1 + MAX_REPAIRS; attempt++) {
    request.onStatus?.(attempt === 1 ? 'Writing the system' : `Fixing ${issues.length === 1 ? 'a problem' : `${issues.length} problems`} (attempt ${attempt})`);
    const reply = await complete(SYSTEM(), prompt);
    files = readReply(reply);
    if (!files) {
      issues = [{ file: 'reply', line: 0, column: 0, message: 'did not contain a ```json manifest and a ```wgsl mesh block' }];
      prompt = repairPrompt(null, issues, reply);
      continue;
    }
    files = withId(files, taken);
    const parsed = parseBundle(files);
    if (!parsed.bundle) {
      issues = parsed.issues;
      prompt = repairPrompt(files, issues, reply);
      continue;
    }
    request.onStatus?.('Compiling and test-rendering');
    const test = await validate(bundleProducer(parsed.bundle));
    if (!test) {
      return { files, issues: [{ file: 'engine', line: 0, column: 0, message: 'The native render core is not running, so the system could not be test-rendered. Turn on the native output and try again.' }], attempts: attempt };
    }
    if (test.ok && test.tested !== false) {
      return { files, bundle: parsed.bundle, issues: [], attempts: attempt, test };
    }
    issues = test.diagnostics.length ? test.diagnostics : [{ file: 'engine', line: 0, column: 0, message: 'failed the test render' }];
    prompt = repairPrompt(files, issues, reply);
  }
  return { files: files ?? undefined, issues, attempts: 1 + MAX_REPAIRS };
}

/** The generator with the user's model from Settings > AI. */
export function generateWithModel(request: GenerateRequest, settings: GeneratorSettings): Promise<GenerateResult> {
  const complete: Complete = async (system, prompt) => {
    const reply = await completeWithAI({ provider: settings.provider, apiKey: settings.apiKey, model: settings.model, system, prompt, maxTokens: 24000 });
    if (reply.truncated && !reply.text.includes('```wgsl')) throw new Error('The reply was cut off before it finished. Try a shorter description.');
    return reply.text;
  };
  return generateBundle(request, complete);
}
