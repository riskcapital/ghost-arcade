import { describe, expect, it } from 'vitest';
import { IPAD_BLEND_MODES, IPAD_REPORT_TEMPLATES, type IpadReportItem, type IpadShow } from '../ipadShowSchema';
import { sampleShow } from '../sampleShow';
import { fixtureProject } from '../fixtures/fixtureProject';
import { buildIpadExportPlan } from './plan';
import { buildPreflight, mergeReportItems, type PreflightInput, type PreflightModel } from './preflight';
import { checkShaderSource, prepareShaderForIpad, type ShaderCompiler } from './preflightShaders';
import { DESKTOP_REPORT_TEMPLATES, pluralSentence, preflightText } from './preflightText';
import type { ExportedProject, IpadExportMediaItem, IpadExportPlan } from './types';

/** A compiler that accepts everything, or fails sources containing `BROKEN`. */
const compiler = (opts: { derivatives?: boolean } = {}): ShaderCompiler & { seen: string[] } => {
  const seen: string[] = [];
  return {
    seen,
    derivatives: opts.derivatives ?? true,
    compile(_v, f) {
      seen.push(f);
      return /BROKEN/.test(f) ? { ok: false, log: "ERROR: 0:12: 'BROKEN' : undeclared identifier\nERROR: 1 compilation errors" } : { ok: true };
    },
  };
};

const SHADER = (body: string, header = '{"INPUTS":[]}') => `/*${header}*/\nvoid main(){vec2 uv=isf_FragNormCoord;${body}gl_FragColor=vec4(uv,0.5,1.0);}\n`;

const fixture = () => fixtureProject() as unknown as ExportedProject;

const codes = (m: PreflightModel) => m.report.map((i) => i.code);
const allText = (m: PreflightModel) => m.groups.flatMap((g) => g.lines.map((l) => l.text));

function preflightFor(exported: ExportedProject, opts: { tier?: 'all' | 'high'; prerender?: 'video' | 'leave' } = {}, extra: Partial<PreflightInput> = {}): PreflightModel {
  const plan = buildIpadExportPlan({ exported }, { tier: opts.tier ?? 'all', prerender: opts.prerender ?? 'video' });
  return buildPreflight({ plan, project: exported.project, options: { tier: opts.tier ?? 'all', prerender: opts.prerender ?? 'video', screens: 2 }, compiler: compiler(), ...extra });
}

describe('pre-flight on the fixture project', () => {
  it('produces exactly the expected codes, in screen order', () => {
    const m = preflightFor(fixture());
    expect(codes(m)).toEqual([
      'content.live-input',
      ...Array(7).fill('output.surface-outside'),
      'content.camera', 'effect.missing', 'geometry.mesh-simplified', 'mask.image-dropped', 'output.surface-clamped',
      'content.prerendered',
      'show.left-out', 'show.left-out', 'show.left-out',
    ]);
    expect(m.groups.map((g) => g.title)).toEqual(['Won’t show', 'Looks different', 'Pre-rendered', 'Not on the iPad']);
    expect(m.counts.items).toBe(17);
    expect(m.fallbacks).toEqual([]);
    expect(m.shaders['lib-orbital']).toEqual({ status: 'library' });
  });

  it('reads in plain words: no codes, ids, braces or file paths on screen', () => {
    const m = preflightFor(fixture());
    const text = allText(m);
    for (const t of text) {
      expect(t).not.toMatch(/[{}]|\b[a-z]+\.[a-z-]+\b|[/\\]|unsupported|incompatible|error/i);
    }
    expect(text).toContain('Cam 2 (NDI) can’t come to the iPad. Cam 2 (NDI) stays dark.');
    expect(text).toContain('Logo: the Datamosh effect is left out.');
    // Back wall's hand-made edge stack travels as the plan's custom look: not left out.
    expect(text.some((t) => t.startsWith('Back wall: its edge effects'))).toBe(false);
    expect(m.runsAsDesktop).toMatch(/^\d+ surfaces, \d+ presets, the Show, the Timeline, their sections and the cue list run as on the desktop\.$/);
  });

  it('folds repeats into one line and gives at most one action', () => {
    const m = preflightFor(fixture());
    const outside = m.groups[0].lines.find((l) => l.code === 'output.surface-outside')!;
    expect(outside.subjects).toHaveLength(7);
    expect(outside.text).toMatch(/ and 5 more sit outside the picture\.$/);
    expect(outside.action).toBe('choose-screen');
    expect(outside.actionLabel).toBe('Choose another Screen');
    // Show control left out: one line each.
    expect(m.groups.find((g) => g.category === 'not-on-ipad')!.lines).toHaveLength(3);
    // One Screen: nothing to choose.
    const one = buildPreflight({ plan: buildIpadExportPlan({ exported: fixture() }), options: { screens: 1 }, compiler: compiler() });
    expect(one.groups.flatMap((g) => g.lines).some((l) => l.action === 'choose-screen')).toBe(false);
  });

  it('"Leave it out" offers to pre-render what it leaves out', () => {
    const m = preflightFor(fixture(), { prerender: 'leave' });
    const left = m.groups.flatMap((g) => g.lines).find((l) => l.code === 'show.left-out' && l.subjects.includes('Particles'))!;
    expect(left.category).toBe('wont-show');
    expect(left.action).toBe('pre-render');
    expect(left.actionLabel).toBe('Pre-render it');
  });

  it('merges main’s missing files without repeats', () => {
    const missing: IpadReportItem = { code: 'media.missing', category: 'missing', subject: 'clip.mov' };
    const m = preflightFor(fixture(), {}, { items: [missing, { ...missing }, { code: 'media.unreadable', category: 'missing', subject: 'wall.mov' }] });
    expect(m.groups.at(-1)!.title).toBe('Missing files');
    expect(m.groups.at(-1)!.lines.map((l) => l.text)).toEqual(['clip.mov could not be found when the show was exported.', 'wall.mov is missing from the show file.']);
  });
});

describe('shaders', () => {
  const withShader = (code: string) => {
    const exported = fixture();
    const json = JSON.stringify(exported).replaceAll('ISF/01_OrbitalWireframe.fs', code);
    return JSON.parse(json) as ExportedProject;
  };

  it('a custom shader is prepared as the iPad does and compiled', () => {
    const c = compiler();
    const m = preflightFor(fixture(), {}, { compiler: c });
    expect(m.shaders['s-ced28534']).toEqual({ status: 'ok' });
    expect(c.seen.some((f) => /uniform vec4 gaBreath;/.test(f) && /precision highp float;/.test(f))).toBe(true);
  });

  it('one that fails gets a fallback video, or with "Leave it out" shows black with "Pre-render it"', () => {
    const exported = fixture();
    const broken = JSON.parse(JSON.stringify(exported).replaceAll('gl_FragColor=vec4(uv,0.5+0.5*sin(TIME*speed),1.0);', 'gl_FragColor=vec4(uv,BROKEN,1.0);')) as ExportedProject;
    const video = preflightFor(broken);
    expect(video.fallbacks.map((f) => f.reason)).toContain('compile-failed');
    expect(codes(video)).toContain('shader.fallback');
    const leave = preflightFor(broken, { prerender: 'leave' });
    const item = leave.report.find((i) => i.code === 'shader.compile-failed')!;
    expect(item.values?.message).toBe("ERROR: 0:12: 'BROKEN' : undeclared identifier");
    const line = leave.groups[0].lines.find((l) => l.code === 'shader.compile-failed')!;
    expect(line.text).toMatch(/can’t be drawn on this iPad\. It shows black\.$/);
    expect(line.text).not.toContain('BROKEN');
    expect(line.action).toBe('pre-render');
  });

  it('with no compiler a custom shader is unchecked: fallback video by default', () => {
    const m = preflightFor(fixture(), {}, { compiler: null });
    expect(m.shaders['s-ced28534']).toEqual({ status: 'uncertain', reasons: ['not-checked'] });
    expect(m.fallbacks).toEqual([expect.objectContaining({ media: 's-ced28534', reason: 'uncertain' })]);
  });

  it('a heavy library shader gets a fallback on Every iPad and nothing on M-series', () => {
    const exported = withShader('ISF/15_NeuralNetwork.fs');
    const all = preflightFor(exported, { tier: 'all' });
    expect(all.shaders['lib-orbital']).toEqual({ status: 'heavy' });
    expect(all.fallbacks).toEqual([expect.objectContaining({ media: 'lib-orbital', reason: 'heavy' })]);
    const leave = preflightFor(exported, { tier: 'all', prerender: 'leave' });
    expect(leave.groups.find((g) => g.category === 'limit')!.lines[0].code).toBe('shader.heavy');
    const high = preflightFor(exported, { tier: 'high' });
    expect(high.fallbacks).toEqual([]);
    expect(codes(high).filter((c) => c.startsWith('shader.'))).toEqual([]);
  });

  it('a shader the iPad removed from its library is compiled from its source', () => {
    const m = preflightFor(withShader('ISF/AnotherGridThingy.fs'));
    expect(m.shaders['lib-orbital']).toEqual({ status: 'ok' });
  });

  it('prepares multi-pass buffers, derivatives and audio breathing like the iPad renderer', () => {
    const header = '{"INPUTS":[],"PASSES":[{"TARGET":"bufA","PERSISTENT":true},{}]}';
    const p = prepareShaderForIpad(SHADER('vec4 a=IMG_THIS_PIXEL(bufA);float w=fwidth(uv.x);', header));
    expect(p.fragment.startsWith('#extension GL_OES_standard_derivatives : enable\n')).toBe(true);
    expect(p.fragment).toMatch(/uniform int PASSINDEX;/);
    expect(p.fragment).toMatch(/uniform sampler2D bufA;/);
    expect(p.fragment).toMatch(/texture2D\(bufA, isf_FragNormCoord\)/);
    expect(p.fragment).toMatch(/ga_FragCoord/);
    expect(p.doubts).toEqual([]);
    expect(checkShaderSource(SHADER('float w=fwidth(uv.x);'), compiler({ derivatives: false }))).toEqual({ status: 'uncertain', reasons: ['derivatives'] });
  });

  it('float buffers and very long loops compile but stay uncertain', () => {
    const c = compiler();
    expect(checkShaderSource(SHADER('', '{"INPUTS":[],"PASSES":[{"TARGET":"s","FLOAT":true},{}]}'), c).reasons).toEqual(['float-buffers']);
    expect(checkShaderSource(SHADER('float a=0.0;for(int i=0;i<4096;i++){a+=0.0001;}'), c).reasons).toEqual(['long-loop']);
    expect(checkShaderSource(SHADER('float a=0.0;for(int i=0;i<64;i++){a+=0.01;}'), c)).toEqual({ status: 'ok' });
  });
});

describe('target: Every iPad → M-series', () => {
  const limitItems: IpadReportItem[] = [
    { code: 'limit.pictures-at-once', category: 'limit', subject: 'Booth', where: { time: [134, 160] }, values: { count: 8, max: 6 }, fix: 'target-high' },
    { code: 'limit.pictures-at-once', category: 'limit', subject: 'Floor', where: { time: [200, 210] }, values: { count: 14, max: 6 }, fix: 'target-high' },
    { code: 'limit.videos-at-once', category: 'limit', subject: 'Wall', where: { time: [10, 20] }, values: { count: 5, max: 4 }, fix: 'target-high' },
    { code: 'limit.surfaces', category: 'limit', subject: 'Surfaces', values: { count: 70, max: 64 }, fix: 'target-high' },
  ];

  it('removes the limit items M-series plays, keeps the rest at its limit', () => {
    const all = mergeReportItems([limitItems], 'all');
    expect(all.map((i) => i.code)).toEqual(['limit.pictures-at-once', 'limit.pictures-at-once', 'limit.surfaces', 'limit.videos-at-once']);
    const high = mergeReportItems([limitItems], 'high');
    expect(high).toEqual([{ code: 'limit.pictures-at-once', category: 'limit', subject: 'Floor', where: { time: [200, 210] }, values: { count: 14, max: 12 } }]);
  });

  it('the dialog model follows: the limit group goes, the plan’s own items stay', () => {
    const exported = fixture();
    const allPlan = buildIpadExportPlan({ exported }, { tier: 'all' });
    const all = buildPreflight({ plan: allPlan, items: limitItems.slice(0, 1), project: exported.project, options: { tier: 'all', screens: 2 }, compiler: compiler() });
    expect(all.groups.find((g) => g.category === 'limit')!.lines[0].text).toBe('At 2:14 the show plays 8 different pictures at once. This iPad plays 6: Booth shows black.');
    const highPlan = buildIpadExportPlan({ exported }, { tier: 'high' });
    const high = buildPreflight({ plan: highPlan, items: limitItems.slice(0, 1), project: exported.project, options: { tier: 'high', screens: 2 }, compiler: compiler() });
    expect(high.groups.some((g) => g.category === 'limit')).toBe(false);
    expect(codes(high)).toEqual(codes(all).filter((c) => !c.startsWith('limit.')));
  });
});

describe('what the iPad runs now is never flagged', () => {
  function runsEverything(): { plan: Pick<IpadExportPlan, 'show' | 'report' | 'media'>; project: ExportedProject['project'] } {
    const show: IpadShow = sampleShow();
    show.output = {
      rotation: 90,
      warp: { corners: [{ x: 0.01, y: 0.02 }, { x: 0.98, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 0.97 }] },
      grade: { brightness: 1.1, gamma: 0.9, contrast: 1.05, black: [0.01, 0.01, 0.02] },
      edgeBlend: { left: 0.1, right: 0, top: 0, bottom: 0, gamma: 2.2 },
      effects: [{ type: 'bloom', enabled: true, params: { amount: 0.5, threshold: 0.4 } }],
    };
    show.media.push({ id: 'vx', kind: 'voice', name: 'Aperture', libraryPath: 'ISF/VX-Aperture.fs' });
    // Every blend mode, effects the iPad has, a gallery Look, colour layers, crossfades.
    show.presets.push({
      id: 'p-blends', name: 'Blends',
      states: IPAD_BLEND_MODES.map((blend, i) => ({ surface: show.surfaces[i % 4].id, visible: true, z: i, content: { media: i % 2 ? 'coral' : 'custom-waves' }, opacity: 0.8, blend, fit: 'fill' as const,
        effects: [{ type: 'bloom', enabled: true, params: { amount: 0.5 }, blend: 'screen' }], look: { id: 'neon-pulse', palette: 'default', enabled: true, amount: 1, speed: 1, width: 0.2 } })),
    });
    const program = show.programs[0];
    program.audio = [{ file: 'media/audio/show.m4a', start: 0, gain: 1 }];
    program.sections.push({ id: 's-live', name: 'Encore', color: '#ffffff', start: 110, end: 120, action: 'live', livePieces: 'all' });
    const media: IpadExportMediaItem[] = show.media.map((m) => ({
      id: m.id, kind: m.kind, name: m.name, action: m.kind === 'shader' ? 'write-shader' : 'none', need: { width: 1920, height: 1080 }, usedBy: ['centre'],
      ...(m.kind === 'shader' && !m.libraryPath ? { text: SHADER('') } : {}),
    }));
    media.push({ id: 'show', kind: 'audio', name: 'Show music', action: 'soundtrack', file: 'media/audio/show.m4a', need: { width: 0, height: 0 }, usedBy: [] });
    const look = { enabled: true, effects: [{ enabled: true, stroke: { type: 'neon' }, fill: { type: 'none' } }], look: { id: 'neon-pulse' } };
    const project = { layers: [{ id: 'l1', name: 'Left wall', surfaceId: 'left-wall', edgeEffects: look }, { id: 'l2', name: 'Colour wash', type: 'color' }] } as unknown as ExportedProject['project'];
    return { plan: { show, report: [], media }, project };
  }

  it('output corners, grade, edge blend, rotation, output effects, colour, own shaders, voices, soundtrack, crossfades, Live sections, all blends, Looks: no items', () => {
    const { plan, project } = runsEverything();
    const m = buildPreflight({ plan, project, options: { tier: 'all' }, compiler: compiler() });
    expect(m.report).toEqual([]);
    expect(m.groups).toEqual([]);
    expect(m.fallbacks).toEqual([]);
    expect(m.runsAsDesktop).toBe('4 surfaces, 4 presets, the Show, its sections and the cue list run as on the desktop.');
  });

  it('stale items about those, from any source, are dropped', () => {
    const { plan, project } = runsEverything();
    const stale: IpadReportItem[] = [
      { code: 'content.color', category: 'looks-different', subject: 'Colour wash' },
      { code: 'show.left-out', category: 'not-on-ipad', subject: 'Soundtrack', values: { count: 1 } },
      { code: 'show.left-out', category: 'not-on-ipad', subject: 'Crossfades', values: { count: 3 } },
      { code: 'show.left-out', category: 'not-on-ipad', subject: 'Live sections', values: { count: 1 } },
      { code: 'output.grade', category: 'looks-different', subject: 'Left projector' },
    ];
    const m = buildPreflight({ plan: { ...plan, report: stale }, project, compiler: compiler() });
    expect(m.report).toEqual([]);
  });
});

describe('edge looks', () => {
  const stack = (look: string | null, stroke: string) => ({ enabled: true, effects: [{ enabled: true, stroke: { type: stroke }, fill: { type: 'none' } }], ...(look ? { look: { id: look } } : {}) });
  const projectWith = (edgeEffects: unknown) => ({ layers: [{ id: 'l1', name: 'Arch', surfaceId: 'arch', edgeEffects }] }) as unknown as ExportedProject['project'];
  const planWithLook = (look: IpadShow['presets'][number]['states'][number]['look'], report: IpadReportItem[] = []) => {
    const show = sampleShow();
    show.presets[0].states[0] = { ...show.presets[0].states[0], look };
    show.media = show.media.filter((m) => m.kind !== 'shader');
    return { show, report, media: [] as IpadExportMediaItem[] };
  };

  it('a hand-made stack is never predicted as left out; the exporter’s own items are used, once', () => {
    const custom = { id: 'custom', palette: 'custom', enabled: true, amount: 1, speed: 1, width: 0.2, stack: [{}] };
    expect(buildPreflight({ plan: planWithLook(custom), project: projectWith(stack(null, 'neon')), compiler: compiler() }).report).toEqual([]);
    const part: IpadReportItem = { code: 'look.part-dropped', category: 'looks-different', subject: 'Arch' };
    const m = buildPreflight({ plan: planWithLook(custom, [part, { ...part }]), project: projectWith(stack('no-such-look', 'neonTube')), compiler: compiler() });
    expect(m.report).toEqual([part]);
    expect(m.groups[0].lines[0].text).toBe('Arch: part of its edge look is left out.');
  });

  it('a gallery Look keeps its checks: a stroke the iPad doesn’t draw is part-dropped', () => {
    expect(buildPreflight({ project: projectWith(stack('neon-pulse', 'neon')) }).report).toEqual([]);
    expect(buildPreflight({ project: projectWith(stack('neon-pulse', 'neonTube')) }).report.map((i) => i.code)).toEqual(['look.part-dropped']);
  });
});

describe('wording', () => {
  it('the desktop’s own templates fill the shared codes’ gaps only, and read whole', () => {
    for (const code of Object.keys(DESKTOP_REPORT_TEMPLATES)) expect(IPAD_REPORT_TEMPLATES[code]).toBeUndefined();
    const samples: Record<string, IpadReportItem['values']> = {
      'mask.dropped': { count: 2 }, 'output.warp-simplified': { px: 1.4 }, 'output.warp-unsolved': { count: 3 },
      'deck.row-mapped': { row: 6, deck: 2 },
    };
    for (const code of Object.keys(DESKTOP_REPORT_TEMPLATES)) {
      const text = preflightText({ code, subject: 'Left wall', values: samples[code] });
      expect(text).not.toMatch(/[{}]/);
      expect(text.startsWith('Left wall')).toBe(true);
    }
    expect(preflightText({ code: 'deck.row-mapped', subject: 'Booth', values: { row: 6, deck: 2 } })).toBe('Booth shows VJ layer 2 instead of layer 6.');
  });

  it('a folded line reads in the plural', () => {
    expect(pluralSentence('Logo and Floor sits outside the picture.', 'Logo and Floor')).toBe('Logo and Floor sit outside the picture.');
    expect(pluralSentence('Logo and Floor is drawn at a lower detail.', 'Logo and Floor')).toBe('Logo and Floor are drawn at a lower detail.');
    expect(pluralSentence('Logo and Floor reaches past the edge.', 'Logo and Floor')).toBe('Logo and Floor reach past the edge.');
    expect(pluralSentence('Logo and Floor: its painted mask is left out.', 'Logo and Floor')).toBe('Logo and Floor: their painted mask is left out.');
    expect(pluralSentence('Logo and Floor can’t come to the iPad.', 'Logo and Floor')).toBe('Logo and Floor can’t come to the iPad.');
  });
});
