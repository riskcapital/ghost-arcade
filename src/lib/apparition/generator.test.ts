import { describe, expect, it } from 'vitest';
import { freeId, generateBundle, readReply } from './generator';
import { SAMPLE_FILES } from './starterKit';
import { starterKitText } from './starterKit';

const sample = SAMPLE_FILES['halo-choir'];
const reply = (manifest: string, mesh: string) => `Here it is.\n\n\`\`\`json\n${manifest}\n\`\`\`\n\n\`\`\`wgsl\n${mesh}\n\`\`\`\n`;

describe('the Apparition generator', () => {
  it('reads the bundle out of a reply', () => {
    const files = readReply(reply(sample.manifest, sample.mesh) + '```wgsl\nfn apparitionField(v: vec3f, core: vec4f) -> f32 { return 1.0; }\n```');
    expect(files?.mesh).toContain('fn weave');
    expect(files?.field).toContain('apparitionField');
    expect(readReply('no code here')).toBeNull();
  });

  it('gives a new bundle a free id', () => {
    expect(freeId('Halo Choir', ['halo-choir', 'halo-choir-2'])).toBe('halo-choir-3');
    expect(freeId('!!!', [])).toBe('apparition');
  });

  it('feeds compiler errors back and saves only a bundle that passed the test render', async () => {
    const prompts: string[] = [];
    const replies = [
      'I could not decide.',
      reply(sample.manifest, sample.mesh.replace('return Strand(p, radius, glow, param(3u));', 'return Strand(p, radius, glow);')),
      reply(sample.manifest, sample.mesh),
    ];
    const validations: unknown[] = [];
    const result = await generateBundle(
      { prompt: 'golden ribbons', takenIds: ['halo-choir'] },
      async (_system, prompt) => { prompts.push(prompt); return replies[prompts.length - 1]; },
      async (producer) => {
        validations.push(producer);
        return String(producer.mesh).includes('param(3u)')
          ? { ok: true, diagnostics: [], tested: true }
          : { ok: false, diagnostics: [{ file: 'mesh.wgsl', line: 37, column: 12, message: 'too few arguments' }], tested: true };
      },
    );
    expect(result.attempts).toBe(3);
    expect(result.issues).toEqual([]);
    expect(result.bundle?.manifest.id).toBe('halo-choir-2');
    expect(prompts[1]).toContain('did not contain a ```json manifest');
    expect(prompts[2]).toContain('mesh.wgsl:37:12: too few arguments');
    expect(validations).toHaveLength(2);
  });

  it('gives up after two repairs and never reports a failed bundle as done', async () => {
    let calls = 0;
    const result = await generateBundle({ prompt: 'x' }, async () => { calls++; return reply(sample.manifest, sample.mesh); },
      async () => ({ ok: false, diagnostics: [{ file: 'mesh.wgsl', line: 0, column: 0, message: 'draws nothing visible' }], tested: true }));
    expect(calls).toBe(3);
    expect(result.bundle).toBeUndefined();
    expect(result.issues[0].message).toContain('nothing visible');
  });

  it('refuses to save when the core cannot test-render', async () => {
    const result = await generateBundle({ prompt: 'x' }, async () => reply(sample.manifest, sample.mesh), async () => null);
    expect(result.bundle).toBeUndefined();
    expect(result.issues[0].message).toContain('not running');
  });

  it('refines the previous bundle', async () => {
    let seen = '';
    await generateBundle({ prompt: 'make it gold', previous: sample }, async (_s, p) => { seen = p; return reply(sample.manifest, sample.mesh); }, async () => ({ ok: true, diagnostics: [], tested: true }));
    expect(seen).toContain('make it gold');
    expect(seen).toContain('fn weave');
  });

  it('ships a starter kit with the contract and both references', () => {
    const kit = starterKitText();
    for (const needle of ['fn weave(strip: u32, u: f32) -> Strand', 'fn block(index: u32) -> Block', 'apparitionField', 'Halo Choir', 'Brick Tide', 'anchorToField']) {
      expect(kit).toContain(needle);
    }
  });
});
