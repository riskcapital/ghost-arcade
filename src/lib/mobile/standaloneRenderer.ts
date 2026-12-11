// Minimal WebGL2 ISF runner for the Ghost Arcade Mobile standalone path.
// Loads an ISF shader, compiles it onto a fullscreen quad, drives the
// audio + TIME + RENDERSIZE uniforms each frame. No Three.js — keeps the
// mobile bundle lean.
//
// The shader pipeline reuses `parseISF` from src/lib/isf/parser.ts, which
// auto-injects the standard ISF uniform set including audio scalars
// (audioBass/Mid/High/Level/Beat) plus audioFFT/audioWaveform samplers
// and helper functions. The renderer's job is just to bind values.

import { parseISF, getInputDefault, type ParsedISF, type ISFInput } from '../isf/parser';
import type { AudioUniforms } from './standaloneAudio';
import { SILENT_AUDIO } from './standaloneAudio';
import { effectMix, findMobileEffect, type MobileEffectInstance } from './standaloneEffects';
import { declarePasses, passSize, passSpecs, passTargets, rewriteBufferMacros, type PassSpec } from './isfPasses';

/** Wedge audio reactivity into shaders that don't already reference audio
 *  uniforms. Inserts a brightness/color-tilt patch right before main()'s
 *  closing brace. ISF shaders are guaranteed to put main() last in the
 *  file (the parser appends nothing after), so the last `}` is main's. */
/** Per-shader audio reactivity patches. Each item runs a regex
 *  match/replace on the parsed fragment shader source. The match
 *  targets a specific GLSL hook in the shader's body (e.g. the line
 *  that uses `speed`, the line that computes `hueOffset`); the
 *  replacement weaves audio uniforms into that line.
 *
 *  This is qualitatively better than `injectUniversalAudioPatch`
 *  because it modulates the shader's actual motion/colour
 *  parameters rather than just multiplying the output `gl_FragColor`
 *  at the end. Speed-modulated shaders feel like they're moving with
 *  the music; brightness-modulated ones just pulse.
 *
 *  Each pattern is independent — if a regex doesn't match (shader
 *  rewritten upstream, parseISF moved a line), we skip silently
 *  rather than corrupt the GLSL and break compile. */
function applyShaderInjectPatches(
  glsl: string,
  patches: { match: RegExp; replace: string }[],
): string {
  let out = glsl;
  for (const p of patches) {
    if (p.match.test(out)) {
      out = out.replace(p.match, p.replace);
    }
  }
  return out;
}

/** The band clocks a patch may use: each band's value integrated over shader time. */
const BAND_CLOCKS = ['audioBassTime', 'audioMidTime', 'audioHighTime', 'audioLevelTime', 'audioBeatTime'] as const;

/** How much the music moves a shader beyond its own audio code. */
export type AudioMotion = { flow: number; breath: number; glow: boolean };
/** Shaders without audio of their own breathe fully; ones with it get a lighter touch on top. */
export function audioMotionFor(audioNative: boolean, motion?: { flow?: number; breath?: number; glow?: boolean }): AudioMotion {
  const base = audioNative ? { flow: 0.3, breath: 0.45, glow: false } : { flow: 0.65, breath: 1, glow: true };
  return { flow: motion?.flow ?? base.flow, breath: motion?.breath ?? base.breath, glow: motion?.glow ?? base.glow };
}

/**
 * Smooth audio breathing for any shader, added at load. Every read of the
 * pixel position goes through a coordinate that zooms in a touch with the
 * bass and sways with the mids (`gaBreath.xy`, set each frame from the
 * spring-smoothed bands), so the whole picture breathes with the music; with
 * `glow`, brightness lifts with the level and a beat blooms softly
 * (`gaBreath.z`) and the colour leans warm with bass, cool with highs
 * (`gaTint`). Nothing here can jump: every input is a spring.
 *
 * The parser defines isf_FragNormCoord from gl_FragCoord, so replacing
 * gl_FragCoord covers both. Shaders without a recognisable main() are left as
 * they are.
 */
export function injectBreath(glsl: string, glow: boolean): string {
  if (!/void\s+main\s*\(\s*(?:void)?\s*\)\s*\{/.test(glsl)) return glsl;
  let out = glsl.replace(/\bgl_FragCoord\b/g, 'ga_FragCoord');
  const declarations = '\nuniform vec4 gaBreath;\nuniform vec3 gaTint;\nvec4 ga_FragCoord;\n';
  const precision = /precision\s+(?:highp|mediump|lowp)\s+float\s*;/.exec(out);
  if (precision) out = out.slice(0, precision.index + precision[0].length) + declarations + out.slice(precision.index + precision[0].length);
  else {
    const directives = /^(?:\s*#(?:version|extension)[^\n]*\n)*/.exec(out)![0];
    out = directives + declarations + out.slice(directives.length);
  }
  const main = /void\s+main\s*\(\s*(?:void)?\s*\)\s*\{/.exec(out)!;
  const setup = `
  {
    vec2 gaC = RENDERSIZE * 0.5;
    vec2 gaP = gl_FragCoord.xy - gaC;
    float gaS = sin(gaBreath.y), gaK = cos(gaBreath.y);
    gaP = vec2(gaK * gaP.x - gaS * gaP.y, gaS * gaP.x + gaK * gaP.y) / (1.0 + gaBreath.x);
    ga_FragCoord = vec4(gaC + gaP, gl_FragCoord.zw);
  }
`;
  out = out.slice(0, main.index + main[0].length) + setup + out.slice(main.index + main[0].length);
  if (glow) {
    // ISF puts main() last, so the last brace closes it.
    const last = out.lastIndexOf('}');
    out = out.slice(0, last) + '\n  gl_FragColor.rgb *= (1.0 + gaBreath.z) * gaTint;\n' + out.slice(last);
  }
  return out;
}

/**
 * How fast shader time runs against real time: 1 at a song's usual energy,
 * faster in loud passages and slower in quiet ones, within 0.55..2.
 * `depth` is the shader's flow, `moved` the Audio response (0 with no live source).
 */
export function flowRate(depth: number, moved: number, audioFlow = 0.5): number {
  return Math.max(0.55, Math.min(2, 1 + depth * moved * 2 * (audioFlow - 0.5)));
}

/** Declares any band clock a patch uses (the parser does not know them). */
export function declareBandClocks(glsl: string): string {
  const used = BAND_CLOCKS.filter(name => new RegExp(`\\b${name}\\b`).test(glsl) && !new RegExp(`uniform\\s+float\\s+${name}\\b`).test(glsl));
  if (!used.length) return glsl;
  const declarations = used.map(name => `uniform float ${name};`).join('\n') + '\n';
  const precision = /precision\s+(?:highp|mediump|lowp)\s+float\s*;/.exec(glsl);
  if (!precision) return declarations + glsl;
  const at = precision.index + precision[0].length;
  return glsl.slice(0, at) + '\n' + declarations + glsl.slice(at);
}

const VERTEX_SHADER = `
precision highp float;
attribute vec3 position;
attribute vec2 uv;
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position, 1.0);
}
`;

const MEDIA_FRAGMENT_SHADER = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uMedia;
uniform vec2 uResolution;
uniform vec2 uMediaResolution;
uniform bool uMirror;
uniform bool uStacked;

void main() {
  vec2 outAspect = vec2(uResolution.x / max(uResolution.y, 1.0), 1.0);
  vec2 mediaAspect = vec2(uMediaResolution.x / max(uMediaResolution.y, 1.0), 1.0);
  vec2 uv = vUv;
  vec2 scale = vec2(1.0);
  if (outAspect.x > mediaAspect.x) {
    scale.y = mediaAspect.x / outAspect.x;
  } else {
    scale.x = outAspect.x / mediaAspect.x;
  }
  uv = (uv - 0.5) * scale + 0.5;
  if(uMirror) uv.x=1.0-uv.x;
  uv = clamp(uv, 0.0, 1.0);
  if (uStacked) {
    // A stacked matte (Ghost Arcade Pro shows): colour in the top half, alpha as grey below.
    // The texture is flipped on upload, so the top half is v 0.5..1.
    vec3 colour = texture2D(uMedia, vec2(uv.x, 0.5 + uv.y * 0.5)).rgb;
    float matte = texture2D(uMedia, vec2(uv.x, uv.y * 0.5)).g;
    gl_FragColor = vec4(colour, matte);
  } else gl_FragColor = texture2D(uMedia, uv);
}
`;

interface UniformLoc {
  TIME: WebGLUniformLocation | null;
  TIMEDELTA: WebGLUniformLocation | null;
  FRAMEINDEX: WebGLUniformLocation | null;
  RENDERSIZE: WebGLUniformLocation | null;
  DATE: WebGLUniformLocation | null;
  audioBass: WebGLUniformLocation | null;
  audioMid: WebGLUniformLocation | null;
  audioHigh: WebGLUniformLocation | null;
  audioLevel: WebGLUniformLocation | null;
  audioBeat: WebGLUniformLocation | null;
  audioBeatPhase: WebGLUniformLocation | null;
  audioBPM: WebGLUniformLocation | null;
  audioSpectralCentroid: WebGLUniformLocation | null;
  bandClocks: (WebGLUniformLocation | null)[];
  gaBreath: WebGLUniformLocation | null;
  gaTint: WebGLUniformLocation | null;
  audioFFT: WebGLUniformLocation | null;
  audioWaveform: WebGLUniformLocation | null;
  inputs: Map<string, WebGLUniformLocation | null>;
}

interface MediaLoc {
  uMirror: WebGLUniformLocation | null;
  uMedia: WebGLUniformLocation | null;
  uResolution: WebGLUniformLocation | null;
  uMediaResolution: WebGLUniformLocation | null;
  uStacked: WebGLUniformLocation | null;
}

/** Compiled effect program + its uniform locations, cached so we don't
 *  re-link a 1-pass shader every frame. */
interface CompiledEffect {
  program: WebGLProgram;
  uInput: WebGLUniformLocation | null;
  uResolution: WebGLUniformLocation | null;
  uTime: WebGLUniformLocation | null;
  params: Map<string, WebGLUniformLocation | null>;
}

/** Framebuffer + colour texture pair, sized to the canvas. */
interface FBO {
  fb: WebGLFramebuffer;
  tex: WebGLTexture;
  w: number;
  h: number;
}

/** A multi-pass shader's buffer: drawn into one texture while passes read the other. */
interface PassBuffer {
  spec: PassSpec;
  name: string;
  read: FBO | null;
  write: FBO | null;
  sampler: WebGLUniformLocation | null;
  size: WebGLUniformLocation | null;
  unit: number;
}

/** How a buffer that holds values beyond 0..1 is stored on this GPU. */
type FloatFormat = { type: number; linear: boolean } | null;
const HALF_FLOAT_OES = 0x8d61;
/** Buffers up to this many pixels hold state (clocks, counters): full float precision when the GPU has it. */
const STATE_BUFFER_PIXELS = 256 * 256;
/** The first texture unit buffers use (0-1 audio, 2 a shader's image input). */
const FIRST_BUFFER_UNIT = 3;

export class StandaloneRenderer {
  onEffectError: (message: string) => void = () => {};
  private gl: WebGLRenderingContext;
  private quadBuffer: WebGLBuffer;
  private program: WebGLProgram | null = null;
  private locs: UniformLoc | null = null;
  private mediaLocs: MediaLoc | null = null;
  private inputs: ISFInput[] = [];
  private mediaMirror=false;
  /** The media is a stacked matte (colour over alpha, twice as tall). */
  private mediaStacked=false;
  private mediaElement: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement | null = null;
  private shaderImage: HTMLImageElement | HTMLVideoElement | null = null;
  private shaderImageTexture: WebGLTexture | null = null;
  private shaderImageUploaded = false;
  private mediaTexture: WebGLTexture | null = null;
  private spectrumPixels = new Uint8Array(256 * 4);
  private waveformPixels = new Uint8Array(256 * 4);
  private audioFFTTex: WebGLTexture;
  private audioWaveformTex: WebGLTexture;
  private startTime = performance.now();
  private lastFrameTime = this.startTime;
  private frameIndex = 0;
  private rafId: number | null = null;
  private audio: AudioUniforms = { ...SILENT_AUDIO };
  // Per-clip params. The host (StandaloneApp) sets these whenever a
  // slot is launched onto this deck; they ride alongside the audio
  // uniforms and bake in at render time, so no shader patching is
  // needed — `clipSpeed` scales the TIME value we publish (frozen at
  // 0, normal at 1, fast at 2+) and `clipIntensity` scales the audio
  // band values (0 = no reactivity, 1 = normal, >1 = exaggerated).
  // Time is accumulated separately so changing speed mid-clip doesn't
  // jump the shader's phase.
  private clipSpeed = 1;
  private clipIntensity = 1;
  private scaledTime = 0;
  // The music's hold on this shader (see audioMotionFor) and the band clocks:
  // each band integrated over shader time, so music can speed motion up
  // without ever moving its phase backwards or by a jump.
  private motion: AudioMotion = audioMotionFor(false);
  private bandTimes = new Float64Array(BAND_CLOCKS.length);
  // Effect chain — passes applied after the layer's source shader runs.
  // The renderer ping-pongs two FBOs sized to the canvas, so adding /
  // removing effects mid-frame is cheap (no reallocation unless the
  // canvas resizes).
  private effectChain: MobileEffectInstance[] = [];
  private sourcePrograms = new Map<string, WebGLProgram>();
  private outputFbo: FBO | null = null;
  private renderWidth = 1;
  private renderHeight = 1;
  private fixedSize: [number, number] | null = null;
  private inputValues: Record<string, number | boolean | number[]> = {};
  private effectCache = new Map<string, CompiledEffect>();
  private fbos: [FBO | null, FBO | null] = [null, null];
  // Multi-pass shaders: the passes in order, the buffers they draw, PASSINDEX.
  private passes: PassSpec[] = [];
  private passBuffers: PassBuffer[] = [];
  private passIndexLoc: WebGLUniformLocation | null = null;
  private copyProgram: WebGLProgram | null = null;
  private floatFormats: { state?: FloatFormat; picture?: FloatFormat } = {};

  constructor(private canvas: HTMLCanvasElement, private sharedContext?: WebGLRenderingContext) {
    const gl = sharedContext ?? canvas.getContext('webgl', { premultipliedAlpha: false, antialias: false });
    if (!gl) throw new Error('WebGL not available');
    this.gl = gl;
    this.quadBuffer = this.createQuad();
    this.audioFFTTex = this.createScratchTexture(256);
    this.audioWaveformTex = this.createScratchTexture(256);
    this.resize();
  }

  /** Bind a parsed ISF: compiles + links + caches uniform locations.
   *
   *  `audioNative=false` triggers automatic audio reactivity injection:
   *    1. If the shader's catalog entry includes `audioInject` (regex
   *       match/replace pairs targeting specific GLSL hooks like
   *       `float t = TIME * speed;`), those run first — they hook the
   *       shader's actual motion/colour params for nuanced reactivity.
   *    2. If no per-shader patches are present, the universal patch
   *       runs as a fallback — a generic brightness/colour tilt
   *       applied at end-of-main, so the shader still "feels alive"
   *       with audio.
   *
   *  Per-shader patches are the higher-quality path (they make the
   *  shader's existing motion react instead of just modulating its
   *  output colour) — see `standaloneShaderList.ts` for the regex
   *  pairs. Native shaders (those already reading audioBass/Mid/etc.
   *  in their .fs source) bypass both paths. */
  async loadShaderSource(
    source: string,
    audioNative = true,
    audioInject?: { match: RegExp; replace: string }[],
    motion?: { flow?: number; breath?: number; glow?: boolean },
  ): Promise<void> {
    // Multi-pass shaders (PASSES) draw into named buffers; ordinary shaders are untouched.
    const header = source.match(/\/\*\s*(\{[\s\S]*?\})\s*\*\//);
    let specs: PassSpec[] = [];
    try { specs = header ? passSpecs(JSON.parse(header[1])) : []; } catch { specs = []; }
    const targets = passTargets(specs);
    if (targets.length) source = rewriteBufferMacros(source, targets.map((t) => t.target!));
    const parsed: ParsedISF = parseISF(source);
    let frag = parsed.fragmentShader;
    if (specs.length) frag = declarePasses(frag, targets.map((t) => t.target!));
    // WebGL1 requires enabling derivatives on the context and putting extension
    // directives before precision/uniform declarations injected by the parser.
    if (/\b(fwidth|dFdx|dFdy)\s*\(/.test(frag)) {
      if (!this.gl.getExtension('OES_standard_derivatives')) throw new Error('This shader needs derivatives, unavailable on this device.');
      frag = frag.replace(/^\s*#extension GL_OES_standard_derivatives[^\n]*\n/gm, '');
      frag = '#extension GL_OES_standard_derivatives : enable\n' + frag;
    }
    // Per-shader patches hook the shader's own motion; every shader then breathes with the music.
    this.motion = audioMotionFor(audioNative, motion);
    if (audioInject && audioInject.length > 0) frag = applyShaderInjectPatches(frag, audioInject);
    frag = declareBandClocks(injectBreath(frag, this.motion.glow));
    let program = this.sourcePrograms.get(frag);
    if (!program) {
      program = this.compile(VERTEX_SHADER, frag);
      this.sourcePrograms.set(frag, program);
    } else {
      this.sourcePrograms.delete(frag);
      this.sourcePrograms.set(frag, program);
    }
    if (this.program && this.mediaElement) this.gl.deleteProgram(this.program);
    while (this.sourcePrograms.size > 8) {
      const key = this.sourcePrograms.keys().next().value!;
      this.gl.deleteProgram(this.sourcePrograms.get(key)!);
      this.sourcePrograms.delete(key);
    }
    this.program = program;
    this.shaderImage = null;
    this.shaderImageUploaded = false;
    this.mediaElement = null;
    this.mediaLocs = null;
    this.inputs = parsed.metadata.INPUTS ?? [];
    this.locs = this.cacheLocations(program, this.inputs);
    this.setPasses(program, specs, targets);
    this.startTime = performance.now();
    this.frameIndex = 0;
    this.scaledTime = 0;
    this.bandTimes.fill(0);
  }

  setShaderImage(source: HTMLImageElement | HTMLVideoElement | null) {
    this.shaderImage = source;
    this.shaderImageUploaded = false;
    if (!this.shaderImageTexture) this.shaderImageTexture = this.createMediaTexture();
  }

  /** Use an image/video/canvas element as the layer source. It still
   *  runs through the same post-process effect chain as shader layers. */
  loadMediaSource(source: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement, mirror=false, stacked=false): void {
    this.mediaMirror=mirror;
    this.mediaStacked=stacked;
    const program = this.compile(VERTEX_SHADER, MEDIA_FRAGMENT_SHADER);
    if (this.program && this.mediaElement) this.gl.deleteProgram(this.program);
    this.program = program;
    this.locs = null;
    this.inputs = [];
    this.releasePasses();
    this.mediaElement = source;
    if (!this.mediaTexture) this.mediaTexture = this.createMediaTexture();
    this.mediaLocs = {
      uMirror: this.gl.getUniformLocation(program, 'uMirror'),
      uMedia: this.gl.getUniformLocation(program, 'uMedia'),
      uResolution: this.gl.getUniformLocation(program, 'uResolution'),
      uMediaResolution: this.gl.getUniformLocation(program, 'uMediaResolution'),
      uStacked: this.gl.getUniformLocation(program, 'uStacked'),
    };
    this.startTime = performance.now();
    this.lastFrameTime = this.startTime;
    this.frameIndex = 0;
    this.scaledTime = 0;
    this.bandTimes.fill(0);
  }

  clearSource(): void {
    if (this.program && this.mediaElement) this.gl.deleteProgram(this.program);
    this.program = null;
    this.locs = null;
    this.mediaLocs = null;
    this.mediaElement = null;
    this.inputs = [];
    this.releasePasses();
  }

  /** Move the shader's clock on by `seconds` (a show's further use of a shader starts elsewhere in it). */
  offsetTime(seconds: number) { if (Number.isFinite(seconds) && seconds > 0) this.scaledTime += seconds; }

  /** Updated each frame by the host (StandaloneApp) before render. */
  setAudio(u: AudioUniforms) { this.audio = u; }

  /** Per-clip params from the host. `speed` 0..3 (1 = normal) scales
   *  the published TIME value; `intensity` 0..2 scales the audio
   *  uniforms. Mid-clip changes are continuous — speed adjusts the
   *  rate at which `scaledTime` accumulates, so the shader's animation
   *  phase doesn't jump. */
  setClipParams(p: { speed?: number; intensity?: number }) {
    if (typeof p.speed === 'number')     this.clipSpeed = Math.max(0, Math.min(3, p.speed));
    if (typeof p.intensity === 'number') this.clipIntensity = Math.max(0, Math.min(2, p.intensity));
  }

  /** Set the post-process effect chain for this layer. Pass an empty
   *  array to bypass. Effects with `enabled: false` are skipped. */
  setEffectChain(chain: MobileEffectInstance[]): void {
    this.effectChain = chain.filter(e => e.enabled);
  }

  /** Start the render loop. Idempotent — calling twice is a no-op. */
  start() {
    if (this.rafId !== null) return;
    const loop = () => {
      this.rafId = requestAnimationFrame(loop);
      this.render();
    };
    this.rafId = requestAnimationFrame(loop);
  }

  stop() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  /** The standalone studio schedules every layer and the output in one frame. */
  drawFrame(width: number, height: number): void {
    this.fixedSize = [Math.max(1, width), Math.max(1, height)];
    this.render();
  }

  /** Post-process an existing GPU texture without decoding or copying it to the CPU. */
  processTexture(input: {texture:WebGLTexture;width:number;height:number}, chain:MobileEffectInstance[],time:number) {
    const gl=this.gl;
    this.fixedSize=[input.width,input.height];this.resize();this.setEffectChain(chain);
    if(!this.effectChain.length)return input;
    if(!this.outputFbo || this.outputFbo.w!==input.width || this.outputFbo.h!==input.height){
      if(this.outputFbo){gl.deleteFramebuffer(this.outputFbo.fb);gl.deleteTexture(this.outputFbo.tex);}
      this.outputFbo=this.createFBO(input.width,input.height);
    }
    this.ensureFBOs(input.width,input.height);gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER,this.fbos[0]!.fb);
    this.applyEffectPass({type:'_copy',params:{},enabled:true},input.texture,time);
    this.runEffectChain(time);return this.textureOutput!;
  }

  setShaderInputs(values: Record<string, number | boolean | number[]>): void {
    this.inputValues = values;
  }

  get textureOutput(): { texture: WebGLTexture; width: number; height: number } | null {
    return this.outputFbo ? { texture: this.outputFbo.tex, width: this.outputFbo.w, height: this.outputFbo.h } : null;
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = this.fixedSize?.[0] ?? Math.floor(this.canvas.clientWidth * dpr);
    const h = this.fixedSize?.[1] ?? Math.floor(this.canvas.clientHeight * dpr);
    this.renderWidth = w; this.renderHeight = h;
    if (!this.sharedContext && (this.canvas.width !== w || this.canvas.height !== h)) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.gl.viewport(0, 0, this.renderWidth, this.renderHeight);
  }

  destroy() {
    this.stop();
    const gl = this.gl;
    gl.deleteBuffer(this.quadBuffer);
    gl.deleteTexture(this.audioFFTTex);
    if (this.shaderImageTexture) gl.deleteTexture(this.shaderImageTexture);
    gl.deleteTexture(this.audioWaveformTex);
    if (this.mediaTexture) gl.deleteTexture(this.mediaTexture);
    if (this.program && this.mediaElement) gl.deleteProgram(this.program);
    for (const program of this.sourcePrograms.values()) gl.deleteProgram(program);
    this.sourcePrograms.clear();
    for (const fbo of this.fbos) {
      if (!fbo) continue;
      gl.deleteFramebuffer(fbo.fb);
      gl.deleteTexture(fbo.tex);
    }
    this.fbos = [null, null];
    if (this.outputFbo) { gl.deleteFramebuffer(this.outputFbo.fb); gl.deleteTexture(this.outputFbo.tex); this.outputFbo = null; }
    for (const compiled of this.effectCache.values()) {
      gl.deleteProgram(compiled.program);
    }
    this.effectCache.clear();
    this.releasePasses();
    if (this.copyProgram) { gl.deleteProgram(this.copyProgram); this.copyProgram = null; }
  }

  private render() {
    const gl = this.gl;
    if (!this.program) return;

    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastFrameTime) / 1000);
    this.lastFrameTime = now;
    // Accumulate scaled time — multiplying real elapsed seconds by
    // clipSpeed lets the user freeze (0), slow-mo (0.5), or rocket (2+)
    // the shader without jumping its animation phase when they twiddle
    // the slider mid-set.
    // The flow clock: loud passages run the animation faster and quiet ones
    // slower, from a very slow energy spring. Speed changes, phase never jumps.
    const a = this.audio;
    const ai = this.clipIntensity;
    // Only a live source moves the picture; with audio off every shader runs exactly as written.
    const moved = a.listening ? ai : 0;
    const flow = flowRate(this.motion.flow, moved, a.audioFlow ?? 0.5);
    const step = dt * this.clipSpeed;
    this.scaledTime += step * flow;
    const bands = [a.audioBass, a.audioMid, a.audioHigh, a.audioLevel, a.audioBeat];
    for (let i = 0; i < bands.length; i++) this.bandTimes[i] += step * Math.max(0, bands[i]) * ai;
    const time = this.scaledTime;

    this.resize();
    if (this.sharedContext && (!this.outputFbo || this.outputFbo.w !== this.renderWidth || this.outputFbo.h !== this.renderHeight)) {
      if (this.outputFbo) { gl.deleteFramebuffer(this.outputFbo.fb); gl.deleteTexture(this.outputFbo.tex); }
      this.outputFbo = this.createFBO(this.renderWidth, this.renderHeight);
    }
    gl.disable(gl.BLEND);
    // A multi-pass shader's buffers follow the picture's size (made before any program is set up).
    if (this.passes.length && !this.mediaElement) this.ensurePassBuffers();

    // Effect chain present? Render the source shader into FBO 0, then
    // ping-pong each effect, last writes to the default framebuffer
    // (the canvas). When the chain is empty we skip the FBO dance and
    // render straight to canvas — same hot path as before.
    const usingChain = this.effectChain.length > 0;
    if (usingChain) {
      this.ensureFBOs(this.renderWidth, this.renderHeight);
      const target = this.fbos[0]!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb);
      gl.viewport(0, 0, target.w, target.h);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.outputFbo?.fb ?? null);
    }

    if (this.mediaElement) {
      this.renderMediaSource();
      if (usingChain) this.runEffectChain(time);
      return;
    }

    if (!this.locs) return;
    gl.useProgram(this.program);

    // Quad
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
    const posLoc = gl.getAttribLocation(this.program, 'position');
    const uvLoc = gl.getAttribLocation(this.program, 'uv');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 3, gl.FLOAT, false, 5 * 4, 0);
    if (uvLoc >= 0) {
      gl.enableVertexAttribArray(uvLoc);
      gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 5 * 4, 3 * 4);
    }

    // Standard ISF uniforms
    const L = this.locs;
    if (L.TIME) gl.uniform1f(L.TIME, time);
    if (L.TIMEDELTA) gl.uniform1f(L.TIMEDELTA, dt);
    if (L.FRAMEINDEX) gl.uniform1i(L.FRAMEINDEX, this.frameIndex);
    if (L.RENDERSIZE) gl.uniform2f(L.RENDERSIZE, this.renderWidth, this.renderHeight);

    if (L.DATE) { const date = new Date(); gl.uniform4f(L.DATE, date.getFullYear(), date.getMonth()+1, date.getDate(), date.getHours()*3600 + date.getMinutes()*60 + date.getSeconds() + date.getMilliseconds()/1000); }

    // Audio scalars (matched to desktop's uniform set per shader-curation audit).
    // clipIntensity scales each one — 0 freezes reactivity, 1 = normal,
    // up to 2 for an exaggerated mix. Beat keeps its 0..1 clamp so an
    // intensity boost can't push it above the threshold shaders test
    // against.
    if (L.audioBass) gl.uniform1f(L.audioBass, a.audioBass * ai);
    if (L.audioMid) gl.uniform1f(L.audioMid, a.audioMid * ai);
    if (L.audioHigh) gl.uniform1f(L.audioHigh, a.audioHigh * ai);
    if (L.audioLevel) gl.uniform1f(L.audioLevel, a.audioLevel * ai);
    if (L.audioBeat) gl.uniform1f(L.audioBeat, Math.min(1, a.audioBeat * ai));
    // Timing and timbre are facts about the music, not amounts, so Audio response does not scale them.
    if (L.audioBeatPhase) gl.uniform1f(L.audioBeatPhase, ai > 0 ? a.audioBeatPhase ?? 0 : 0);
    if (L.audioBPM) gl.uniform1f(L.audioBPM, ai > 0 ? a.audioBPM ?? 0 : 0);
    if (L.audioSpectralCentroid) gl.uniform1f(L.audioSpectralCentroid, ai > 0 ? a.audioSpectralCentroid ?? 0 : 0);
    L.bandClocks.forEach((location, i) => { if (location) gl.uniform1f(location, this.bandTimes[i]); });
    // Breathing (injectBreath): zoom with bass and a beat, sway with the mids
    // around their usual level, glow with the level; tint warm/cool.
    const breath = this.motion.breath * moved;
    if (L.gaBreath) gl.uniform4f(L.gaBreath,
      breath * (0.035 * a.audioBass + 0.018 * a.audioBeat),
      breath * 0.03 * (a.audioMid - 0.45),
      this.motion.glow ? moved * (0.3 * (a.audioLevel - 0.3) + 0.12 * a.audioBeat) : 0,
      0);
    if (L.gaTint) gl.uniform3f(L.gaTint, 1 + 0.07 * moved * a.audioBass, 1, 1 + 0.07 * moved * a.audioHigh);

    // Audio samplers — stub textures bound on slots 0/1. The picked
    // ship-as-is shaders don't read these (they use scalars), but the
    // parser declares the uniforms unconditionally, so we bind something
    // to avoid driver complaints about unbound samplers.
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.audioFFTTex);
    if (L.audioFFT) {
      for (let i = 0; i < 256; i++) { const v = a.spectrum?.[Math.floor(i * a.spectrum.length / 256)] ?? 0; this.spectrumPixels.fill(v, i * 4, i * 4 + 3); this.spectrumPixels[i * 4 + 3] = 255; }
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.spectrumPixels);
      gl.uniform1i(L.audioFFT, 0);
    }
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.audioWaveformTex);
    if (L.audioWaveform) {
      for (let i = 0; i < 256; i++) { const v = a.waveform?.[Math.floor(i * a.waveform.length / 256)] ?? 128; this.waveformPixels.fill(v, i * 4, i * 4 + 3); this.waveformPixels[i * 4 + 3] = 255; }
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.waveformPixels);
      gl.uniform1i(L.audioWaveform, 1);
    }

    if (this.inputs.some(input => input.TYPE === 'image')) {
      if (!this.shaderImageTexture) this.shaderImageTexture = this.createMediaTexture();
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.shaderImageTexture);
      const source = this.shaderImage;
      if (source && (!this.shaderImageUploaded || source instanceof HTMLVideoElement)
        && (!(source instanceof HTMLVideoElement) || source.readyState >= 2)) {
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        this.shaderImageUploaded = true;
      }
    }
    // Per-shader INPUTS: just push the default value. Sliders / preset
    // recall come in a later phase.
    for (const input of this.inputs) {
      const loc = L.inputs.get(input.NAME);
      if (!loc) continue;
      const def = this.inputValues[input.NAME] ?? getInputDefault(input);
      switch (input.TYPE) {
        case 'image':
          gl.uniform1i(loc, 2);
          break;
        case 'float':
        case 'event':
          gl.uniform1f(loc, typeof def === 'number' ? def : 0);
          break;
        case 'bool':
          gl.uniform1i(loc, def ? 1 : 0);
          break;
        case 'long':
          gl.uniform1i(loc, typeof def === 'number' ? def : 0);
          break;
        case 'point2D':
          if (Array.isArray(def)) gl.uniform2f(loc, def[0] ?? 0, def[1] ?? 0);
          break;
        case 'color':
          if (Array.isArray(def)) gl.uniform4f(loc, def[0] ?? 0, def[1] ?? 0, def[2] ?? 0, def[3] ?? 1);
          break;
      }
    }

    if (this.passes.length) this.drawPasses(L, usingChain ? this.fbos[0]!.fb : (this.outputFbo?.fb ?? null));
    else gl.drawArrays(gl.TRIANGLES, 0, 6);
    this.frameIndex++;

    if (usingChain) this.runEffectChain(time);
  }

  /** A multi-pass shader's frame: each pass in order, buffers into their own textures, the last into `output`. */
  private drawPasses(L: UniformLoc, output: WebGLFramebuffer | null): void {
    const gl = this.gl;
    for (let i = 0; i < this.passes.length; i++) {
      const pass = this.passes[i];
      // Every buffer is read from the texture not being drawn, so a pass can read its own last frame.
      for (const b of this.passBuffers) {
        gl.activeTexture(gl.TEXTURE0 + b.unit);
        gl.bindTexture(gl.TEXTURE_2D, b.read!.tex);
        if (b.sampler) gl.uniform1i(b.sampler, b.unit);
        if (b.size) gl.uniform2f(b.size, b.read!.w, b.read!.h);
      }
      const buffer = pass.target ? this.passBuffers.find((b) => b.name === pass.target) : undefined;
      const w = buffer ? buffer.write!.w : this.renderWidth, h = buffer ? buffer.write!.h : this.renderHeight;
      gl.bindFramebuffer(gl.FRAMEBUFFER, buffer ? buffer.write!.fb : output);
      gl.viewport(0, 0, w, h);
      if (L.RENDERSIZE) gl.uniform2f(L.RENDERSIZE, w, h);
      if (this.passIndexLoc) gl.uniform1i(this.passIndexLoc, i);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      if (buffer) [buffer.read, buffer.write] = [buffer.write, buffer.read];
    }
    gl.viewport(0, 0, this.renderWidth, this.renderHeight);
  }

  /** Takes on a newly loaded shader's passes; buffers are made at the first frame, at its size. */
  private setPasses(program: WebGLProgram, specs: PassSpec[], targets: PassSpec[]): void {
    this.releasePasses();
    if (!specs.length) return;
    const units = this.gl.getParameter(this.gl.MAX_TEXTURE_IMAGE_UNITS) as number;
    if (FIRST_BUFFER_UNIT + targets.length > units) throw new Error('This visual needs more GPU texture units than this device has.');
    this.passes = specs;
    this.passIndexLoc = this.gl.getUniformLocation(program, 'PASSINDEX');
    this.passBuffers = targets.map((spec, i) => ({
      spec,
      name: spec.target!,
      read: null,
      write: null,
      sampler: this.gl.getUniformLocation(program, spec.target!),
      size: this.gl.getUniformLocation(program, `_${spec.target}_imgSize`),
      unit: FIRST_BUFFER_UNIT + i,
    }));
  }

  /** Makes, or remakes at a new picture size, each pass buffer. A persistent one keeps its picture, scaled. */
  private ensurePassBuffers(): void {
    let clearColor: Float32Array | null = null;
    for (const b of this.passBuffers) {
      const w = passSize(b.spec.width, this.renderWidth, this.renderHeight, this.renderWidth);
      const h = passSize(b.spec.height, this.renderWidth, this.renderHeight, this.renderHeight);
      if (b.read && b.read.w === w && b.read.h === h) continue;
      const format = b.spec.float ? this.floatFormat(w * h <= STATE_BUFFER_PIXELS ? 'state' : 'picture') : null;
      const read = this.createFBO(w, h, format), write = this.createFBO(w, h, format);
      clearColor ??= this.gl.getParameter(this.gl.COLOR_CLEAR_VALUE) as Float32Array;
      for (const target of [read, write]) {
        this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, target.fb);
        this.gl.viewport(0, 0, w, h);
        this.gl.clearColor(0, 0, 0, 0);
        this.gl.clear(this.gl.COLOR_BUFFER_BIT);
        if (b.spec.persistent && b.read) this.copyInto(b.read.tex);
      }
      this.freeFBO(b.read); this.freeFBO(b.write);
      b.read = read; b.write = write;
    }
    if (clearColor) this.gl.clearColor(clearColor[0], clearColor[1], clearColor[2], clearColor[3]);
  }

  /** Draws `texture` over the bound framebuffer, stretched to it. */
  private copyInto(texture: WebGLTexture): void {
    const gl = this.gl;
    this.copyProgram ??= this.compile(VERTEX_SHADER, 'precision highp float; varying vec2 vUv; uniform sampler2D uInput; void main(){gl_FragColor=texture2D(uInput,vUv);}');
    gl.useProgram(this.copyProgram);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
    const pos = gl.getAttribLocation(this.copyProgram, 'position'), uv = gl.getAttribLocation(this.copyProgram, 'uv');
    gl.enableVertexAttribArray(pos);
    gl.vertexAttribPointer(pos, 3, gl.FLOAT, false, 5 * 4, 0);
    if (uv >= 0) { gl.enableVertexAttribArray(uv); gl.vertexAttribPointer(uv, 2, gl.FLOAT, false, 5 * 4, 3 * 4); }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(gl.getUniformLocation(this.copyProgram, 'uInput'), 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.useProgram(this.program);
  }

  private releasePasses(): void {
    for (const b of this.passBuffers) { this.freeFBO(b.read); this.freeFBO(b.write); }
    this.passBuffers = [];
    this.passes = [];
    this.passIndexLoc = null;
  }

  private freeFBO(fbo: FBO | null): void {
    if (!fbo) return;
    this.gl.deleteFramebuffer(fbo.fb);
    this.gl.deleteTexture(fbo.tex);
  }

  /**
   * How this GPU stores a float buffer: state buffers (small) want full float precision for their
   * clocks, pictures want half float, which filters smoothly and costs half the memory. Each falls
   * back to the other, then to 8 bits. Tried once per renderer by drawing into a 1x1 target.
   */
  private floatFormat(kind: 'state' | 'picture'): FloatFormat {
    if (kind in this.floatFormats) return this.floatFormats[kind] ?? null;
    const gl = this.gl;
    const full = gl.getExtension('OES_texture_float') ? { type: gl.FLOAT, linear: !!gl.getExtension('OES_texture_float_linear') } : null;
    const half = gl.getExtension('OES_texture_half_float') ? { type: HALF_FLOAT_OES, linear: !!gl.getExtension('OES_texture_half_float_linear') } : null;
    gl.getExtension('WEBGL_color_buffer_float');
    gl.getExtension('EXT_color_buffer_half_float');
    const renders = (format: FloatFormat) => {
      if (!format) return false;
      for (let i = 0; i < 8 && gl.getError() !== gl.NO_ERROR; i++) { /* earlier errors are not this test's */ }
      const tex = gl.createTexture(), fb = gl.createFramebuffer();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, format.type, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      const ok = gl.getError() === gl.NO_ERROR && gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.deleteFramebuffer(fb); gl.deleteTexture(tex);
      return ok;
    };
    const order = kind === 'state' ? [full, half] : [half, full];
    const chosen = order.find(renders) ?? null;
    this.floatFormats[kind] = chosen;
    return chosen;
  }

  private renderMediaSource(): void {
    const gl = this.gl;
    const source = this.mediaElement;
    const loc = this.mediaLocs;
    if (!source || !loc || !this.mediaTexture || !this.program) return;

    const mediaW = (source instanceof HTMLVideoElement ? source.videoWidth : source.width) || 1;
    const fullH = (source instanceof HTMLVideoElement ? source.videoHeight : source.height) || 1;
    const mediaH = this.mediaStacked ? Math.max(1, fullH / 2) : fullH;
    if (source instanceof HTMLVideoElement && source.readyState < 2) return;

    gl.useProgram(this.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
    const posLoc = gl.getAttribLocation(this.program, 'position');
    const uvLoc = gl.getAttribLocation(this.program, 'uv');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 3, gl.FLOAT, false, 5 * 4, 0);
    if (uvLoc >= 0) {
      gl.enableVertexAttribArray(uvLoc);
      gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 5 * 4, 3 * 4);
    }

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.mediaTexture);
    try {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    } catch {
      return;
    } finally {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    }
    if (loc.uMirror) gl.uniform1i(loc.uMirror,this.mediaMirror?1:0);
    if (loc.uStacked) gl.uniform1i(loc.uStacked,this.mediaStacked?1:0);
    if (loc.uMedia) gl.uniform1i(loc.uMedia, 0);
    if (loc.uResolution) gl.uniform2f(loc.uResolution, this.renderWidth, this.renderHeight);
    if (loc.uMediaResolution) gl.uniform2f(loc.uMediaResolution, mediaW, mediaH);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    this.frameIndex++;
  }

  /** Walk the effect chain, ping-ponging between FBO 0 and FBO 1. The
   *  final effect always writes to the default framebuffer (canvas). */
  private runEffectChain(time: number): void {
    const gl = this.gl;
    const chain = this.effectChain;
    if (chain.length === 0) return;

    let src = 0;        // FBO containing the previous pass's output
    let dst = 1;        // FBO to write the current pass into

    for (let i = 0; i < chain.length; i++) {
      const isLast = i === chain.length - 1;
      if (isLast) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.outputFbo?.fb ?? null);
        gl.viewport(0, 0, this.renderWidth, this.renderHeight);
      } else {
        const out = this.fbos[dst]!;
        gl.bindFramebuffer(gl.FRAMEBUFFER, out.fb);
        gl.viewport(0, 0, out.w, out.h);
      }
      this.applyEffectPass(chain[i], this.fbos[src]!.tex, time);
      if (!isLast) {
        const tmp = src; src = dst; dst = tmp;
      }
    }
  }

  private applyEffectPass(inst: MobileEffectInstance, inputTex: WebGLTexture, time: number): void {
    // An effect at part opacity lies over its own input: the input first, then the effect mixed in.
    // Without an opacity (every chain the phone layout makes) the effect replaces its input as before.
    const mix = effectMix(inst);
    if (mix === null) { this.drawEffectPass(inst, inputTex, time); return; }
    const gl = this.gl;
    gl.disable(gl.BLEND);
    this.drawEffectPass({ type: '_copy', params: {}, enabled: true }, inputTex, time);
    if (mix <= 0) return;
    gl.enable(gl.BLEND);
    gl.blendColor(0, 0, 0, mix);
    gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
    this.drawEffectPass(inst, inputTex, time);
    gl.disable(gl.BLEND);
  }

  private drawEffectPass(inst: MobileEffectInstance, inputTex: WebGLTexture, time: number): void {
    const gl = this.gl;
    const compiled = this.getOrCompileEffect(inst.type);
    if (!compiled) return;

    gl.useProgram(compiled.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
    const posLoc = gl.getAttribLocation(compiled.program, 'position');
    const uvLoc = gl.getAttribLocation(compiled.program, 'uv');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 3, gl.FLOAT, false, 5 * 4, 0);
    if (uvLoc >= 0) {
      gl.enableVertexAttribArray(uvLoc);
      gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 5 * 4, 3 * 4);
    }

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, inputTex);
    if (compiled.uInput) gl.uniform1i(compiled.uInput, 0);
    if (compiled.uResolution) gl.uniform2f(compiled.uResolution, this.renderWidth, this.renderHeight);
    if (compiled.uTime) gl.uniform1f(compiled.uTime, time);

    // Push per-effect params. Missing params fall back to the def's
    // default value so a half-configured effect still renders.
    const def = findMobileEffect(inst.type);
    if (def) {
      for (const [name, loc] of compiled.params) {
        if (!loc) continue;
        const v = inst.params[name];
        const value = typeof v === 'number' ? v : (def.defaults[name] ?? 0);
        if (def.integerParams?.includes(name)) gl.uniform1i(loc, Math.round(value));
        else gl.uniform1f(loc, value);
      }
    }

    const audioValues = [this.audio.audioLevel, this.audio.audioBass, this.audio.audioHigh, this.audio.audioBeat];
    ['uAudio', 'uAudioBass', 'uAudioHigh', 'uAudioBeatPulse'].forEach((name, i) => {
      const location = compiled.params.get(name);
      if (location) gl.uniform1f(location, audioValues[i]);
    });
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  private getOrCompileEffect(type: string): CompiledEffect | null {
    const hit = this.effectCache.get(type);
    if (hit) { this.effectCache.delete(type); this.effectCache.set(type, hit); return hit; }
    const def = findMobileEffect(type);
    if (!def) return null;
    const gl = this.gl;
    let program: WebGLProgram;
    try { program = this.compile(VERTEX_SHADER, def.fragment); }
    catch (error) {
      // A device-specific FX compiler limitation must never freeze playback.
      this.onEffectError(`${def.label} is unavailable on this device; playback continues.`);
      program = this.compile(VERTEX_SHADER, 'precision highp float; varying vec2 vUv; uniform sampler2D uInput; void main(){gl_FragColor=texture2D(uInput,vUv);}');
    }
    if (this.effectCache.size >= 24) {
      const oldest = this.effectCache.keys().next().value!;
      gl.deleteProgram(this.effectCache.get(oldest)!.program);
      this.effectCache.delete(oldest);
    }
    const params = new Map<string, WebGLUniformLocation | null>();
    for (const k of [...Object.keys(def.defaults), 'uAudio', 'uAudioBass', 'uAudioHigh', 'uAudioBeatPulse']) {
      params.set(k, gl.getUniformLocation(program, k));
    }
    const compiled: CompiledEffect = {
      program,
      uInput: gl.getUniformLocation(program, 'uInput'),
      uResolution: gl.getUniformLocation(program, 'uResolution'),
      uTime: gl.getUniformLocation(program, 'uTime'),
      params,
    };
    this.effectCache.set(type, compiled);
    return compiled;
  }

  /** Allocate / re-allocate the two ping-pong FBOs so they match the
   *  current canvas size. Cheap to call every frame — only does work
   *  when the canvas actually resized. */
  private ensureFBOs(w: number, h: number): void {
    if (w <= 0 || h <= 0) return;
    for (let i = 0; i < 2; i++) {
      const cur = this.fbos[i];
      if (cur && cur.w === w && cur.h === h) continue;
      if (cur) {
        this.gl.deleteFramebuffer(cur.fb);
        this.gl.deleteTexture(cur.tex);
      }
      this.fbos[i] = this.createFBO(w, h);
    }
  }

  private createFBO(w: number, h: number, format: FloatFormat = null): FBO {
    const gl = this.gl;
    const tex = gl.createTexture();
    const fb = gl.createFramebuffer();
    if (!tex || !fb) throw new Error('FBO alloc failed');
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, format?.type ?? gl.UNSIGNED_BYTE, null);
    const filter = format && !format.linear ? gl.NEAREST : gl.LINEAR;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) { gl.deleteFramebuffer(fb); gl.deleteTexture(tex); throw new Error('Not enough GPU memory for this layer. Choose a lower output quality.'); }
    return { fb, tex, w, h };
  }

  private compile(vert: string, frag: string): WebGLProgram {
    const gl = this.gl;
    const v = this.compileStage(gl.VERTEX_SHADER, vert);
    const f = this.compileStage(gl.FRAGMENT_SHADER, frag);
    const program = gl.createProgram();
    if (!program) throw new Error('createProgram failed');
    gl.attachShader(program, v);
    gl.attachShader(program, f);
    gl.linkProgram(program);
    gl.deleteShader(v);
    gl.deleteShader(f);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const info = gl.getProgramInfoLog(program) || 'unknown link error';
      gl.deleteProgram(program);
      throw new Error(`Shader link failed: ${info}`);
    }
    return program;
  }

  private compileStage(type: number, source: string): WebGLShader {
    const gl = this.gl;
    const shader = gl.createShader(type);
    if (!shader) throw new Error('createShader failed');
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const info = gl.getShaderInfoLog(shader) || 'unknown compile error';
      gl.deleteShader(shader);
      throw new Error(`Shader compile failed: ${info}\n\n${source.slice(0, 600)}`);
    }
    return shader;
  }

  private cacheLocations(program: WebGLProgram, inputs: ISFInput[]): UniformLoc {
    const gl = this.gl;
    const inputLocs = new Map<string, WebGLUniformLocation | null>();
    for (const i of inputs) inputLocs.set(i.NAME, gl.getUniformLocation(program, i.NAME));
    return {
      TIME: gl.getUniformLocation(program, 'TIME'),
      TIMEDELTA: gl.getUniformLocation(program, 'TIMEDELTA'),
      FRAMEINDEX: gl.getUniformLocation(program, 'FRAMEINDEX'),
      RENDERSIZE: gl.getUniformLocation(program, 'RENDERSIZE'),
      DATE: gl.getUniformLocation(program, 'DATE'),
      audioBass: gl.getUniformLocation(program, 'audioBass'),
      audioMid: gl.getUniformLocation(program, 'audioMid'),
      audioHigh: gl.getUniformLocation(program, 'audioHigh'),
      audioLevel: gl.getUniformLocation(program, 'audioLevel'),
      audioBeat: gl.getUniformLocation(program, 'audioBeat'),
      audioBeatPhase: gl.getUniformLocation(program, 'audioBeatPhase'),
      audioBPM: gl.getUniformLocation(program, 'audioBPM'),
      audioSpectralCentroid: gl.getUniformLocation(program, 'audioSpectralCentroid'),
      bandClocks: BAND_CLOCKS.map(name => gl.getUniformLocation(program, name)),
      gaBreath: gl.getUniformLocation(program, 'gaBreath'),
      gaTint: gl.getUniformLocation(program, 'gaTint'),
      audioFFT: gl.getUniformLocation(program, 'audioFFT'),
      audioWaveform: gl.getUniformLocation(program, 'audioWaveform'),
      inputs: inputLocs,
    };
  }

  private createQuad(): WebGLBuffer {
    const gl = this.gl;
    const buf = gl.createBuffer();
    if (!buf) throw new Error('createBuffer failed');
    // Two triangles, interleaved (pos.xyz, uv.xy). NDC fullscreen quad.
    const data = new Float32Array([
      -1, -1, 0,  0, 0,
       1, -1, 0,  1, 0,
      -1,  1, 0,  0, 1,
      -1,  1, 0,  0, 1,
       1, -1, 0,  1, 0,
       1,  1, 0,  1, 1,
    ]);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    return buf;
  }

  private createScratchTexture(size: number): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) throw new Error('createTexture failed');
    gl.bindTexture(gl.TEXTURE_2D, tex);
    const data = new Uint8Array(size * 4);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  private createMediaTexture(): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) throw new Error('createTexture failed');
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }
}
