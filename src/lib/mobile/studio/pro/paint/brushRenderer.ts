import { playbackProgress } from './sequence';
/**
 * Draws a painting with WebGL 1 (the iPad's compositor context, or the Paint studio's own canvas).
 *
 * Each stroke's stamps live in a static vertex buffer (four corners a stamp, built once by
 * strokeBuilder); the brush shape and the stroke's animation are computed in the shader from
 * uniforms (time, beat), so an animated painting costs draw calls, not rebuilds.
 *
 * Layers: each visible layer is drawn into a scratch target, then composited (opacity, blend) into
 * a cache; when nothing moves and nothing changed, the cache is drawn as it is.
 */
import { brushById, tunedBrush, type BrushDef } from './brushes';
import { docAnimates, symmetryMatrices, type PaintDoc, type PaintLayer, type Stroke, type StrokeAnim } from './paintDoc';
import { buildStamps, STAMP_FLOATS } from './strokeBuilder';

/** Painting px → target px: scale, turn (rad) about the painting's origin, then move. */
export type PaintView = { scale: number; rotate: number; tx: number; ty: number };
export const identityView = (doc: PaintDoc, width: number, height: number): PaintView => ({ scale: Math.min(width / doc.width, height / doc.height), rotate: 0, tx: 0, ty: 0 });

const ANIM_CODE: Record<StrokeAnim, number> = { none: 0, draw: 1, pulse: 2, flow: 3, shimmer: 4, wiggle: 5 };
const VERT_FLOATS = 2 + 2 + 7; // centre, corner, size angle alpha u rnd soft hue

const STAMP_VS = `precision highp float; precision highp int;
attribute vec2 centre; attribute vec2 corner; attribute float size; attribute float angle; attribute float alpha;
attribute float u; attribute float rnd; attribute float soft; attribute float hue;
uniform vec4 view; uniform vec2 target; uniform float aspect; uniform vec4 symM; uniform vec2 symC; uniform int anim; uniform float phase; uniform float time;
uniform vec4 audio; uniform float react;
varying vec2 local; varying vec2 world; varying float vAlpha; varying float vU; varying float vRnd; varying float vSoft; varying float vHue; varying vec2 vShift;
void main(){
  vec2 c=centre;
  if(anim==5){ c+=vec2(sin(time*2.3+u*17.0+rnd*6.0),cos(time*1.9+u*13.0))*size*0.35; }
  float ca=cos(angle), sa=sin(angle);
  // Audio react: the bass swells every stamp a little.
  vec2 k=corner*vec2(1.0,aspect)*size*0.5*(1.0+react*audio.x*0.3);
  vec2 p=c+vec2(k.x*ca-k.y*sa,k.x*sa+k.y*ca);
  p=symC+mat2(symM.x,symM.z,symM.y,symM.w)*(p-symC);
  float cr=cos(view.y), sr=sin(view.y);
  vec2 t=vec2(p.x*cr-p.y*sr,p.x*sr+p.y*cr)*view.x+view.zw;
  gl_Position=vec4(t.x/target.x*2.0-1.0,1.0-t.y/target.y*2.0,0.0,1.0);
  // Smudge: where this stamp pulls paint from (behind it along the stroke), in framebuffer px (y up).
  vec2 back=mat2(symM.x,symM.z,symM.y,symM.w)*vec2(ca,sa)*size*0.9;
  vec2 bt=vec2(back.x*cr-back.y*sr,back.x*sr+back.y*cr)*view.x;
  vShift=vec2(bt.x,-bt.y);
  local=corner; world=p; vAlpha=alpha; vU=u; vRnd=rnd; vSoft=soft; vHue=hue;
}`;

const STAMP_FS = `precision highp float; precision highp int;
varying vec2 local; varying vec2 world; varying float vAlpha; varying float vU; varying float vRnd; varying float vSoft; varying float vHue; varying vec2 vShift;
uniform vec3 color; uniform int shape; uniform int anim; uniform float phase; uniform float time; uniform float seed; uniform int erase;
uniform int smudge; uniform sampler2D src; uniform vec2 target;
/* bass, mid, high, beat (0..1) and how much this painting follows them */
uniform vec4 audio; uniform float react;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float v=0.0,a=0.5;for(int i=0;i<4;i++){v+=a*noise(p);p*=2.03;a*=0.5;}return v;}
vec3 hsv(vec3 c){vec3 p=abs(fract(c.xxx+vec3(1.0,2.0/3.0,1.0/3.0))*6.0-3.0);return c.z*mix(vec3(1.0),clamp(p-1.0,0.0,1.0),c.y);}
vec3 shiftHue(vec3 c,float h){ if(abs(h)<0.0005) return c;
  float mx=max(c.r,max(c.g,c.b)),mn=min(c.r,min(c.g,c.b)),d=mx-mn; float hh=0.0;
  if(d>0.0){ if(mx==c.r) hh=mod((c.g-c.b)/d,6.0); else if(mx==c.g) hh=(c.b-c.r)/d+2.0; else hh=(c.r-c.g)/d+4.0; hh/=6.0; }
  return hsv(vec3(fract(hh+h),mx>0.0?d/mx:0.0,mx)); }
void main(){
  float d=length(local);
  if(d>1.0) discard;
  float edge=1.0-smoothstep(1.0-max(0.04,vSoft),1.0,d);
  if(smudge>0){
    // Smudge drags the paint behind the stamp forward; blur averages a ring around it.
    vec4 s=vec4(0.0);
    if(smudge==1){ for(int i=1;i<=6;i++){ s+=texture2D(src,(gl_FragCoord.xy-vShift*(float(i)/6.0))/target); } s=mix(texture2D(src,gl_FragCoord.xy/target),s/6.0,0.45)*0.96; }
    else { float r=length(vShift)*0.45; for(int i=0;i<8;i++){ float an=float(i)*0.785398; s+=texture2D(src,(gl_FragCoord.xy+vec2(cos(an),sin(an))*r)/target); } s/=8.0; }
    // Each stamp lays down only part of what it carries, so the paint thins and mixes as it travels.
    float m=clamp(edge*vAlpha*(smudge==1?0.85:0.8),0.0,1.0);
    gl_FragColor=s*m; return;
  }
  float a=edge; vec3 col=shiftHue(color,vHue); float glowAdd=0.0;
  if(shape==2){ float g=noise(world*0.9+seed)*0.6+noise(world*2.7)*0.4; a*=smoothstep(0.25,0.75,g+vAlpha*0.4); }
  else if(shape==3){ float n=fbm(local*2.5+vRnd*31.0); a=1.0-smoothstep(0.55,0.95,d+(n-0.5)*0.55); a*=0.55+0.45*noise(world*0.6+seed); }
  else if(shape==5){ float core=1.0-smoothstep(0.12,0.38,d); float halo=exp(-d*d*5.0); a=max(core,halo*0.75); col=mix(col,vec3(1.0),core*0.75); }
  else if(shape==6){ a=exp(-d*d*(2.0+6.0*(1.0-vSoft))); }
  else if(shape==7){ float n=fbm(vec2(vU*24.0+vRnd*3.0,local.y*1.6-time*2.6)+seed); a=exp(-d*d*2.2)*smoothstep(0.25,0.85,n);
    col=mix(vec3(1.0,0.2,0.02),vec3(1.0,0.85,0.35),smoothstep(0.45,0.95,n))*mix(vec3(1.0),color*1.6,0.35); }
  else if(shape==8){ float band=exp(-local.y*local.y*2.5)*exp(-local.x*local.x*0.8); a=band;
    col=hsv(vec3(fract(vU*0.6+time*0.05+vHue),0.75,1.0))*mix(vec3(1.0),color,0.35); }
  else if(shape==9){ vec2 l=abs(local); float star=max(1.0-smoothstep(0.0,0.12,l.x*l.y*8.0+l.x*0.2+l.y*0.2), exp(-d*d*30.0)); a=star*(1.0-d);
    col=mix(col,vec3(1.0),0.5); }
  else if(shape==10){ a=edge*(0.55+0.45*smoothstep(0.55,0.95,d)); }
  // Animation.
  if(anim==1){ if(vU>phase) discard; float head=smoothstep(0.06,0.0,phase-vU); col=mix(col,vec3(1.0),head*0.7); a*=1.0+head; }
  else if(anim==2){ a*=0.35+0.65*pow(0.5+0.5*cos(6.2831853*phase),2.0); }
  else if(anim==3){ float w=0.5+0.5*sin(6.2831853*(vU*3.0-phase)); col*=0.45+0.75*w; }
  else if(anim==4){ a*=0.15+0.85*pow(0.5+0.5*sin(time*7.0+vRnd*60.0),5.0); }
  // Audio react: light brushes (neon, glow, fire, aurora, glitter) bloom on the bass and beat and flash
  // white on the beat; glitter sparkles on the highs; other brushes follow more gently.
  if(react>0.0&&erase==0){
    float lit=(shape>=5&&shape<=9)?1.0:0.5;
    a*=1.0+react*lit*(audio.x*0.7+audio.w*0.9+audio.y*0.3);
    col=mix(col,vec3(1.0),clamp(react*lit*audio.w*0.35,0.0,1.0));
    if(shape==9) a*=1.0+react*audio.z*1.5;
  }
  a=clamp(a*vAlpha,0.0,1.0);
  if(erase==1){ gl_FragColor=vec4(0.0,0.0,0.0,a); return; }
  gl_FragColor=vec4(col*a,a);
}`;

const PAPER_VS = `precision highp float; attribute vec2 pos; uniform vec2 target; void main(){gl_Position=vec4(pos.x/target.x*2.0-1.0,1.0-pos.y/target.y*2.0,0.0,1.0);}`;
const PAPER_FS = `precision highp float; uniform vec4 paper; uniform sampler2D tex; uniform vec2 target; uniform int withTex;
void main(){ if(withTex==1){ gl_FragColor=texture2D(tex,gl_FragCoord.xy/target); } else { gl_FragColor=paper; } }`;
const QUAD_VS = `attribute vec2 pos; varying vec2 uv; void main(){uv=pos*0.5+0.5;gl_Position=vec4(pos,0.0,1.0);}`;
const QUAD_FS = `precision mediump float; varying vec2 uv; uniform sampler2D tex; uniform float opacity; void main(){gl_FragColor=texture2D(tex,uv)*opacity;}`;

type Built = { stroke: Stroke; width: number; height: number; buffer: WebGLBuffer; stamps: number; /** Smudge and blur: stamp centres and sizes (painting px), for their copy rectangles. */ boxes?: Float32Array };
type Target = { tex: WebGLTexture; fb: WebGLFramebuffer; w: number; h: number };
export type LiveStroke = { layerId: string; stroke: Stroke };
export type RenderOptions = {
  doc: PaintDoc;
  view: PaintView;
  /** The framebuffer to draw into (null: the canvas) and its size in px. */
  target: WebGLFramebuffer | null;
  width: number;
  height: number;
  time: number;
  beat: number;
  live?: LiveStroke | null;
  /** The music now (0..1 each), for a painting with Audio react. */
  audio?: { bass: number; mid: number; high: number; beat: number };
  /** Fill the target with the painting's paper first (the studio); the output leaves it transparent. */
  paper?: boolean;
  /** The studio: this colour around the painting, the paper (black when it has none) inside it. */
  surround?: [number, number, number];
};

export class BrushRenderer {
  private stamp: WebGLProgram;
  private quad: WebGLProgram;
  private paperProgram: WebGLProgram;
  private paperBuffer: WebGLBuffer;
  private quadBuffer: WebGLBuffer;
  private index: WebGLBuffer;
  private indexCount = 0;
  private uint: boolean;
  private built = new Map<string, Built>();
  private scratch?: Target;
  /** The paint of the layer clipped layers rest on. */
  private base?: Target;
  /** The layer as painted so far, for smudge and blur strokes to read. */
  private snap?: Target;
  private cache?: Target;
  private cacheKey = '';
  private sa: Record<string, number> = {};
  private su: Record<string, WebGLUniformLocation | null> = {};
  private qu: Record<string, WebGLUniformLocation | null> = {};

  constructor(private gl: WebGLRenderingContext) {
    this.uint = !!gl.getExtension('OES_element_index_uint');
    this.stamp = this.program(STAMP_VS, STAMP_FS);
    this.quad = this.program(QUAD_VS, QUAD_FS);
    this.paperProgram = this.program(PAPER_VS, PAPER_FS);
    this.paperBuffer = gl.createBuffer()!;
    for (const n of ['centre', 'corner', 'size', 'angle', 'alpha', 'u', 'rnd', 'soft', 'hue']) this.sa[n] = gl.getAttribLocation(this.stamp, n);
    for (const n of ['smudge', 'src', 'symM', 'symC', 'view', 'target', 'aspect', 'anim', 'phase', 'time', 'color', 'shape', 'seed', 'erase', 'audio', 'react']) this.su[n] = gl.getUniformLocation(this.stamp, n);
    for (const n of ['tex', 'opacity']) this.qu[n] = gl.getUniformLocation(this.quad, n);
    this.quadBuffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.index = gl.createBuffer()!;
  }

  private program(vs: string, fs: string) {
    const gl = this.gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`Paint brushes could not start: ${gl.getShaderInfoLog(s)}`);
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`Paint brushes could not start: ${gl.getProgramInfoLog(p)}`);
    return p;
  }

  /** Enough indices for `stamps` quads (0,1,2, 2,1,3 per stamp). */
  private ensureIndex(stamps: number) {
    if (stamps <= this.indexCount) return;
    const n = Math.max(stamps, Math.min(this.uint ? 60000 : 16383, this.indexCount * 2 || 4096));
    const idx = this.uint ? new Uint32Array(n * 6) : new Uint16Array(n * 6);
    for (let i = 0; i < n; i++) { const v = i * 4, o = i * 6; idx[o] = v; idx[o + 1] = v + 1; idx[o + 2] = v + 2; idx[o + 3] = v + 2; idx[o + 4] = v + 1; idx[o + 5] = v + 3; }
    this.gl.bindBuffer(this.gl.ELEMENT_ARRAY_BUFFER, this.index);
    this.gl.bufferData(this.gl.ELEMENT_ARRAY_BUFFER, idx, this.gl.STATIC_DRAW);
    this.indexCount = n;
  }

  /** A stroke's vertex buffer at a painting size, built once (the live stroke is rebuilt as it grows). */
  private buildStroke(stroke: Stroke, brush: BrushDef, width: number, height: number, live: boolean): Built {
    const old = this.built.get(stroke.id);
    if (old && !live && old.stroke === stroke && old.width === width && old.height === height) return old;
    const st = buildStamps(stroke, brush, width, height);
    const stamps = Math.min(st.length / STAMP_FLOATS, this.uint ? 60000 : 16383);
    const v = new Float32Array(stamps * 4 * VERT_FLOATS);
    const corners = [-1, -1, 1, -1, -1, 1, 1, 1];
    for (let i = 0; i < stamps; i++) {
      const s = i * STAMP_FLOATS;
      for (let c = 0; c < 4; c++) {
        const o = (i * 4 + c) * VERT_FLOATS;
        v[o] = st[s]; v[o + 1] = st[s + 1]; v[o + 2] = corners[c * 2]; v[o + 3] = corners[c * 2 + 1];
        for (let k = 0; k < 7; k++) v[o + 4 + k] = st[s + 2 + k];
      }
    }
    const gl = this.gl;
    const buffer = old?.buffer ?? gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, v, live ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
    let boxes: Float32Array | undefined;
    if (brush.blend === 'smudge' || brush.blend === 'blur') {
      boxes = new Float32Array(stamps * 3);
      for (let i = 0; i < stamps; i++) { boxes[i * 3] = st[i * STAMP_FLOATS]; boxes[i * 3 + 1] = st[i * STAMP_FLOATS + 1]; boxes[i * 3 + 2] = st[i * STAMP_FLOATS + 2]; }
    }
    const b: Built = { stroke, width, height, buffer, stamps, boxes };
    this.built.set(stroke.id, b);
    return b;
  }

  /** Drop buffers of strokes no longer in the painting. */
  forgetMissing(doc: PaintDoc) {
    const keep = new Set(doc.layers.flatMap((l) => l.strokes.map((s) => s.id)));
    for (const [id, b] of this.built) if (!keep.has(id)) { this.gl.deleteBuffer(b.buffer); this.built.delete(id); }
  }

  private targetOf(t: Target | undefined, w: number, h: number): Target {
    const gl = this.gl;
    if (t && t.w === w && t.h === h) return t;
    const tex = t?.tex ?? gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fb = t?.fb ?? gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fb, w, h };
  }

  private drawStrokes(layer: PaintLayer, o: RenderOptions) {
    const gl = this.gl, sa = this.sa, su = this.su;
    gl.useProgram(this.stamp);
    // Unit 1 is the smudge source: never a texture being drawn into (WebGL refuses feedback loops).
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    // The smudge sampler always reads unit 1: left at its default (unit 0) it would point at whatever
    // texture unit 0 holds, possibly the one being drawn into.
    gl.uniform1i(su.src, 1);
    gl.uniform4f(su.view, o.view.scale, o.view.rotate, o.view.tx, o.view.ty);
    gl.uniform2f(su.target, o.width, o.height);
    gl.uniform1f(su.time, o.time);
    const react = o.audio ? (o.doc.audioReact ?? 0) : 0;
    gl.uniform1f(su.react, react);
    gl.uniform4f(su.audio, o.audio?.bass ?? 0, o.audio?.mid ?? 0, o.audio?.high ?? 0, o.audio?.beat ?? 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.index);
    const strokes = o.live && o.live.layerId === layer.id ? [...layer.strokes, o.live.stroke] : layer.strokes;
    for (const stroke of strokes) {
      const brush = tunedBrush(brushById(stroke.brush), stroke.tune);
      const b = this.buildStroke(stroke, brush, o.doc.width, o.doc.height, stroke === o.live?.stroke);
      if (!b.stamps) continue;
      this.ensureIndex(b.stamps);
      gl.bindBuffer(gl.ARRAY_BUFFER, b.buffer);
      const attr = (name: string, n: number, off: number) => {
        const loc = sa[name];
        if (loc < 0) return;
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, n, gl.FLOAT, false, VERT_FLOATS * 4, off * 4);
      };
      attr('centre', 2, 0); attr('corner', 2, 2);
      ['size', 'angle', 'alpha', 'u', 'rnd', 'soft', 'hue'].forEach((n, k) => attr(n, 1, 4 + k));
      const beats = Math.max(0.25, stroke.beats);
      // Draw on: draws over `beats`, holds for `beats` (a cycle of twice its beats, so loops come out even),
      // unless the painting has a draw mode: then the strokes play together (sequence.ts), and the one
      // being drawn now shows whole.
      const cycle = stroke.anim === 'draw' ? (o.beat % (beats * 2)) / beats : (o.beat % beats) / beats;
      const played = stroke.anim === 'draw' && this.progress ? (stroke === o.live?.stroke ? 1 : this.progress.get(stroke.id)) : undefined;
      gl.uniform1i(su.anim, ANIM_CODE[stroke.anim]);
      gl.uniform1f(su.phase, played !== undefined ? (played >= 1 ? 1.02 : played) : stroke.anim === 'draw' ? Math.min(1.02, cycle) : cycle);
      gl.uniform3f(su.color, stroke.color[0], stroke.color[1], stroke.color[2]);
      gl.uniform1i(su.shape, brush.shape);
      gl.uniform1f(su.aspect, brush.aspect);
      gl.uniform1f(su.seed, (stroke.seed % 997) * 0.37);
      gl.uniform1i(su.erase, brush.blend === 'erase' ? 1 : 0);
      const smudge = brush.blend === 'smudge' ? 1 : brush.blend === 'blur' ? 2 : 0;
      gl.uniform1i(su.smudge, smudge);
      if (smudge) {
        this.snap = this.targetOf(this.snap, o.width, o.height);
        if (this.scratch) gl.bindFramebuffer(gl.FRAMEBUFFER, this.scratch.fb);
        gl.uniform1i(su.src, 1);
      }
      // Alpha locked (source-atop): colour only where the layer has paint; its coverage stays as it was.
      if (stroke.atop && brush.blend === 'add') gl.blendFuncSeparate(gl.DST_ALPHA, gl.ONE, gl.ZERO, gl.ONE);
      else if (stroke.atop && brush.blend === 'normal') gl.blendFuncSeparate(gl.DST_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      else if (brush.blend === 'erase') gl.blendFuncSeparate(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
      else if (brush.blend === 'add') gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      else gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      const mats = symmetryMatrices(stroke.sym);
      gl.uniform2f(su.symC, o.doc.width / 2, o.doc.height / 2);
      if (smudge && b.boxes) this.drawSmudge(b, mats, o);
      else for (const m of mats) {
        gl.uniform4f(su.symM, m[0], m[1], m[2], m[3]);
        gl.drawElements(gl.TRIANGLES, b.stamps * 6, this.uint ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, 0);
      }
    }
    for (const n of Object.keys(sa)) if (sa[n] >= 0) gl.disableVertexAttribArray(sa[n]);
  }

  /**
   * Smudge and blur in short runs: before each run, the part of the layer it covers is copied, so
   * paint picked up early in the stroke is carried along it (one copy for the whole stroke would
   * only drag paint one brush length).
   */
  private drawSmudge(b: Built, mats: [number, number, number, number][], o: RenderOptions) {
    const gl = this.gl, su = this.su, v = o.view, cr = Math.cos(v.rotate), sr = Math.sin(v.rotate);
    const cx = o.doc.width / 2, cy = o.doc.height / 2, RUN = 4;
    const bytes = this.uint ? 4 : 2;
    for (let start = 0; start < b.stamps; start += RUN) {
      const end = Math.min(b.stamps, start + RUN);
      for (const m of mats) {
        // The run's box on the target, through this symmetry copy and the view.
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (let i = start; i < end; i++) {
          const px = b.boxes![i * 3] - cx, py = b.boxes![i * 3 + 1] - cy, r = b.boxes![i * 3 + 2] * 1.6;
          const qx = cx + m[0] * px + m[1] * py, qy = cy + m[2] * px + m[3] * py;
          const tx = (qx * cr - qy * sr) * v.scale + v.tx, ty = (qx * sr + qy * cr) * v.scale + v.ty, tr = r * v.scale;
          x0 = Math.min(x0, tx - tr); y0 = Math.min(y0, ty - tr); x1 = Math.max(x1, tx + tr); y1 = Math.max(y1, ty + tr);
        }
        const rx = Math.max(0, Math.floor(x0)), ry = Math.max(0, Math.floor(o.height - y1));
        const rw = Math.min(o.width, Math.ceil(x1)) - rx, rh = Math.min(o.height, Math.ceil(o.height - y0)) - ry;
        if (rw <= 0 || rh <= 0) continue;
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.snap!.tex);
        gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, rx, ry, rx, ry, rw, rh);
        gl.activeTexture(gl.TEXTURE0);
        gl.uniform4f(su.symM, m[0], m[1], m[2], m[3]);
        gl.drawElements(gl.TRIANGLES, (end - start) * 6, this.uint ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, start * 6 * bytes);
      }
    }
    // Unit 1 back to nothing, so no later draw reads the copy by accident.
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
  }

  private blit(tex: WebGLTexture, opacity: number) {
    const gl = this.gl;
    gl.useProgram(this.quad);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(this.qu.tex, 0);
    gl.uniform1f(this.qu.opacity, opacity);
    const loc = gl.getAttribLocation(this.quad, 'pos');
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.disableVertexAttribArray(loc);
  }

  /** The painting's rectangle, where the view puts it, in its paper colour (black: no light). */
  private drawPaper(o: RenderOptions, tex: WebGLTexture | null = null) {
    const gl = this.gl, v = o.view, c = Math.cos(v.rotate), s = Math.sin(v.rotate);
    const at = (x: number, y: number) => [(x * c - y * s) * v.scale + v.tx, (x * s + y * c) * v.scale + v.ty];
    const { width: w, height: h } = o.doc;
    gl.useProgram(this.paperProgram);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.paperBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([...at(0, 0), ...at(w, 0), ...at(0, h), ...at(w, h)]), gl.DYNAMIC_DRAW);
    const loc = gl.getAttribLocation(this.paperProgram, 'pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.uniform2f(gl.getUniformLocation(this.paperProgram, 'target'), o.width, o.height);
    const [r, g, b, a] = o.doc.background;
    gl.uniform4f(gl.getUniformLocation(this.paperProgram, 'paper'), r * a, g * a, b * a, 1);
    gl.uniform1i(gl.getUniformLocation(this.paperProgram, 'withTex'), tex ? 1 : 0);
    if (tex) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(gl.getUniformLocation(this.paperProgram, 'tex'), 0);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    } else gl.disable(gl.BLEND);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.disableVertexAttribArray(loc);
  }

  /** Draw the painting into the target. Returns true while it moves (call again next frame). */
  /** Each stroke list a number of its own: a painting changes by new lists, so any edit (a moved stroke too) redraws. */
  private lists = new WeakMap<readonly Stroke[], number>();
  private nextList = 1;
  private listId(l: readonly Stroke[]) {
    let n = this.lists.get(l);
    if (!n) { n = this.nextList++; this.lists.set(l, n); }
    return n;
  }

  /** Draw-on progress by stroke id for this frame, when the painting has a draw mode. */
  private progress: Map<string, number> | null = null;

  render(o: RenderOptions): boolean {
    const gl = this.gl;
    this.progress = o.doc.playback
      ? playbackProgress(o.doc.layers.filter((l) => l.visible).flatMap((l) => l.strokes.filter((s) => s.anim === 'draw')), o.doc.playback, o.beat)
      : null;
    const moving = docAnimates(o.doc) || !!(o.live && o.live.stroke.anim !== 'none') || (!!o.audio && (o.doc.audioReact ?? 0) > 0);
    const key = `${o.width}x${o.height}|${o.view.scale},${o.view.rotate},${o.view.tx},${o.view.ty}|${o.doc.layers.map((l) => `${l.id}:${l.visible}:${l.opacity}:${l.blend}:${l.clip ? 'c' : ''}:${this.listId(l.strokes)}`).join(',')}|${o.doc.background.join(',')}`;
    this.cache = this.targetOf(this.cache, o.width, o.height);
    if (moving || o.live || key !== this.cacheKey) {
      this.scratch = this.targetOf(this.scratch, o.width, o.height);
      gl.viewport(0, 0, o.width, o.height);
      gl.enable(gl.BLEND);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.cache.fb);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      const clips = o.doc.layers.some((l, i) => l.clip && i > 0);
      if (clips) this.base = this.targetOf(this.base, o.width, o.height);
      /** Whether the layer clipped layers rest on has anything to show (they show nothing otherwise). */
      let baseShown = false;
      o.doc.layers.forEach((layer, i) => {
        const clipped = !!layer.clip && i > 0;
        const empty = !layer.visible || (!layer.strokes.length && o.live?.layerId !== layer.id);
        if (!clipped) baseShown = !empty;
        if (empty || (clipped && !baseShown)) return;
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.scratch!.fb);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        this.drawStrokes(layer, o);
        if (clips && !clipped) {
          // Keep this layer's paint for the clipped layers above it.
          gl.bindFramebuffer(gl.FRAMEBUFFER, this.base!.fb);
          gl.disable(gl.BLEND);
          this.blit(this.scratch!.tex, 1);
          gl.enable(gl.BLEND);
        } else if (clipped) {
          // Only where the base has paint: the clipped layer times the base's coverage.
          gl.bindFramebuffer(gl.FRAMEBUFFER, this.scratch!.fb);
          gl.blendFunc(gl.ZERO, gl.SRC_ALPHA);
          this.blit(this.base!.tex, 1);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.cache!.fb);
        if (layer.blend === 'add') gl.blendFunc(gl.ONE, gl.ONE);
        else if (layer.blend === 'screen') gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);
        else if (layer.blend === 'multiply') gl.blendFunc(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA);
        else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        this.blit(this.scratch!.tex, layer.opacity);
      });
      this.cacheKey = moving || o.live ? '' : key;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, o.target);
    gl.viewport(0, 0, o.width, o.height);
    if (o.surround) {
      gl.clearColor(o.surround[0], o.surround[1], o.surround[2], 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      this.drawPaper(o);
    } else if (o.paper) {
      const [r, g, b, a] = o.doc.background;
      gl.clearColor(r * a, g * a, b * a, a);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    // In the studio the painting shows only on its paper (mirrored copies stop at its edge).
    if (o.surround) this.drawPaper(o, this.cache.tex);
    else this.blit(this.cache.tex, 1);
    gl.disable(gl.BLEND);
    return moving;
  }

  dispose() {
    const gl = this.gl;
    for (const b of this.built.values()) gl.deleteBuffer(b.buffer);
    this.built.clear();
    for (const t of [this.scratch, this.cache, this.snap, this.base]) if (t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); }
    gl.deleteBuffer(this.quadBuffer);
    gl.deleteBuffer(this.index);
    gl.deleteProgram(this.stamp);
    gl.deleteProgram(this.quad);
    gl.deleteProgram(this.paperProgram);
    gl.deleteBuffer(this.paperBuffer);
  }
}
