import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * scripts/i18n-extract.mjs collects the interface text the language packs
 * translate. It used to drop every template literal with a `${...}` in it
 * (the `$` filter ran before the placeholders were replaced), app-wide, and
 * never looked at labels kept in tables (`const END_ACTION_LABELS = {...}`)
 * or in variables named for text (`const audioTitle = ...`).
 */
type Extractor = { extractFrom(source: string, file?: string): string[]; templateText(body: string): string; extractAll(): string[] };
const script = pathToFileURL(join(process.cwd(), 'scripts', 'i18n-extract.mjs')).href;
const load = () => import(/* @vite-ignore */ script) as Promise<Extractor>;

describe('i18n extractor', () => {
  it('keeps template strings, with their placeholders numbered', async () => {
    const { extractFrom } = await load();
    const ts = [
      "showToast(`Could not load ${name}: ${err}.`);",
      'const x = { title: `Crossfade ${d.toFixed(2)}s. Drag an edge to change its length.` };',
      // Strings and templates inside a placeholder do not end the literal.
      "const y = { hint: `Marker at ${fmt(t)}${cue ? `: fires ${label(cue)}` : ' (no cue)'}. Drag to move.` };",
    ].join('\n');
    expect(extractFrom(ts, 'a.ts').sort()).toEqual([
      'Could not load {0}: {1}.',
      'Crossfade {0}s. Drag an edge to change its length.',
      'Marker at {0}{1}. Drag to move.',
    ]);
  });

  it('reads template attributes in markup', async () => {
    const { extractFrom } = await load();
    const svelte = '<div title={`Crossfade ${w.duration.toFixed(2)}s. Drag an edge to change its length, double-click to remove.`}></div>';
    expect(extractFrom(svelte, 'a.svelte')).toContain('Crossfade {0}s. Drag an edge to change its length, double-click to remove.');
  });

  it('reads menu group headings and option labels', async () => {
    const { extractFrom } = await load();
    const found = extractFrom('<select><optgroup label="Lit finishes"><option value="a" label="Chrome look">x</option></optgroup></select>', 'Panel.svelte');
    expect(found).toEqual(expect.arrayContaining(['Lit finishes', 'Chrome look']));
  });

  it('reads label tables and text variables', async () => {
    const { extractFrom } = await load();
    const svelte = `<script lang="ts">
  const END_ACTION_LABELS: Record<ShowEndAction, string> = {
    hold: 'At end: hold last look',
    rewind: 'At end: back to start',
  };
  const BEAT_LOCK_TEXT: Record<string, Record<string, string>> = {
    link: { searching: 'Link searching', locked: 'Link' },
  };
  export const RELEASE_MODE_LABELS = { instant: 'Cut', beat: 'Next beat' };
  const PARTICLE_PICKS = { pConnectors: [['glow', 'Line glow', 5]] };
  export const SPLAT_FORGE_SLICE_AXES = ['Upward', 'Across', 'Front to back'] as const;
  const tcMismatchText = $derived(a ? \`\${name} is at \${bpm} BPM, the show's map at \${show} BPM.\` : '');
  const headers = { 'Content-Type': 'application/json', Authorization: \`Bearer \${key}\` };
</script>`;
    const out = extractFrom(svelte, 'a.svelte');
    expect(out).toEqual(expect.arrayContaining([
      'At end: hold last look', 'At end: back to start', 'Link searching', 'Link', 'Cut', 'Next beat', 'Line glow',
      'Upward', 'Across', 'Front to back',
      "{0} is at {1} BPM, the show's map at {2} BPM.",
    ]));
    expect(out).not.toContain('Authorization');
    expect(out).not.toContain('Bearer {0}');
  });

  it('reads text props by name, in markup and as defaults', async () => {
    const { extractFrom } = await load();
    const svelte = `<script lang="ts">
  let { emptyHint = 'Drop a preset card here.', size = 'large' }: Props = $props();
  el.style.cssText = 'position:absolute; top:-9px; width:';
</script>
<Pad playHint="Drag to play" emptyHint="Pick effects" mode="compact" />`;
    const out = extractFrom(svelte, 'a.svelte');
    expect(out).toEqual(expect.arrayContaining(['Drop a preset card here.', 'Drag to play', 'Pick effects']));
    expect(out).not.toContain('large');
    expect(out).not.toContain('compact');
    expect(out.some((s) => s.startsWith('position:'))).toBe(false);
  });

  it('reads text set on an element from code', async () => {
    const { extractFrom } = await load();
    const ts = [
      "link.textContent = 'Read documentation ↗';",
      "card.setAttribute('aria-label', 'Control help');",
      "card.setAttribute('role', 'dialog');",
      "el.className = 'ga-context-help';",
    ].join('\n');
    expect(extractFrom(ts, 'a.ts').sort()).toEqual(['Control help', 'Read documentation ↗']);
  });

  it('reads every UI-looking string in a module marked @ui-text', async () => {
    const { extractFrom } = await load();
    const body = "export function words(k: string) {\n  if (k === 'cue') return `Fires ${k}`;\n  return 'Moves the list along';\n}";
    expect(extractFrom(body, 'a.ts')).toEqual([]);
    expect(extractFrom(`/** @ui-text */\n${body}`, 'a.ts').sort()).toEqual(['Fires {0}', 'Moves the list along']);
  });

  it('still leaves code alone', async () => {
    const { extractFrom } = await load();
    const ts = [
      'const a = { label: `${base}/assets/${file}.png` };',
      "const b = { name: 'myId' };",
      'const PATH_LABELS = { icon: `M${x} ${y}h${w}v${h}Z` };',
      "// const old = { title: 'In a comment' };",
      'showToast(`line\\nbreak ${x}`);',
    ].join('\n');
    expect(extractFrom(ts, 'a.ts')).toEqual([]);
  });

  it('numbers placeholders the way the runtime matches them', async () => {
    const { templateText } = await load();
    expect(templateText('A ${x} and ${y ? `z ${w}` : "q"} end')).toBe('A {0} and {1} end');
    expect(templateText('cost \\${5}')).toBe('cost ${5}');
  });

  it('source.json is the list the extractor writes (one-space indent)', () => {
    const raw = readFileSync(join(process.cwd(), 'src', 'lib', 'i18n', 'source.json'), 'utf8');
    const list = JSON.parse(raw) as string[];
    expect(Array.isArray(list)).toBe(true);
    expect(raw).toBe(JSON.stringify(list, null, 1) + '\n');
    expect(list).toContain('Crossfade {0}s. Drag an edge to change its length, double-click to remove.');
    expect(list).toContain('Hold the last look');
  });

  // The language packs are checked against source.json (packCoverage.test.ts),
  // so a stale source.json hides interface text no pack translates.
  it('source.json lists exactly the interface text in the code (run npm run i18n:extract)', async () => {
    const { extractAll } = await load();
    const code = new Set(extractAll());
    const listed = new Set(JSON.parse(readFileSync(join(process.cwd(), 'src', 'lib', 'i18n', 'source.json'), 'utf8')) as string[]);
    expect([...code].filter((s) => !listed.has(s)), 'in the code, not in source.json').toEqual([]);
    expect([...listed].filter((s) => !code.has(s)), 'in source.json, no longer in the code').toEqual([]);
  }, 30_000);
});
