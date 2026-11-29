/**
 * The projector's own correction, last thing before the screen (Ghost Arcade Pro, from a desktop
 * show's output): a turn, a four-corner warp, brightness / contrast / gamma, edge blend and a
 * black-level lift. The maths are the desktop's output renderer's (blendRenderer.ts), so a show
 * looks the same on the wall from either machine:
 *   - the corners are where the picture's corners LAND on the output (outside them is black);
 *   - grading is in linear light: brightness, then contrast about 0.5, then 1 / gamma;
 *   - each blended edge fades along the desktop's S-curve, with the edge-blend gamma;
 *   - the black lift is added where the picture is not blended away (feathered at 0.5).
 * Coordinates are 0..1 with y down, as the surfaces' are.
 */
type Pt = { x: number; y: number };

export type ShowOutput = {
  rotation?: 0 | 90 | 180 | 270;
  /** Top-left, top-right, bottom-right, bottom-left. */
  corners?: [Pt, Pt, Pt, Pt];
  grade?: { brightness: number; gamma: number; contrast: number; black: [number, number, number] };
  edgeBlend?: { left: number; right: number; top: number; bottom: number; gamma: number };
};

const clamp = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const pt = (v: unknown): Pt | null => (v && typeof v === 'object' ? { x: clamp((v as Pt).x, -1, 2, 0), y: clamp((v as Pt).y, -1, 2, 0) } : null);

/** As saved with a set: only what does something; undefined when nothing does. */
export function normalizeShowOutput(raw: unknown): ShowOutput | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const out: ShowOutput = {};
  const rotation = ([90, 180, 270] as const).find((x) => x === r.rotation);
  if (rotation) out.rotation = rotation;
  if (Array.isArray(r.corners) && r.corners.length === 4) {
    const c = r.corners.map(pt);
    const identity = [[0, 0], [1, 0], [1, 1], [0, 1]];
    if (c.every(Boolean) && c.some((p, i) => Math.abs(p!.x - identity[i][0]) > 1e-4 || Math.abs(p!.y - identity[i][1]) > 1e-4)) out.corners = c as ShowOutput['corners'];
  }
  if (r.grade && typeof r.grade === 'object') {
    const g = r.grade as Record<string, unknown>;
    const black = (Array.isArray(g.black) ? g.black : []).slice(0, 3).map((v) => clamp(v, 0, 0.5, 0));
    while (black.length < 3) black.push(0);
    const grade = { brightness: clamp(g.brightness, 0, 4, 1), gamma: clamp(g.gamma, 0.1, 4, 1), contrast: clamp(g.contrast, 0, 4, 1), black: black as [number, number, number] };
    if (grade.brightness !== 1 || grade.gamma !== 1 || grade.contrast !== 1 || black.some((v) => v > 0)) out.grade = grade;
  }
  if (r.edgeBlend && typeof r.edgeBlend === 'object') {
    const e = r.edgeBlend as Record<string, unknown>;
    const blend = { left: clamp(e.left, 0, 0.5, 0), right: clamp(e.right, 0, 0.5, 0), top: clamp(e.top, 0, 0.5, 0), bottom: clamp(e.bottom, 0, 0.5, 0), gamma: clamp(e.gamma, 0.1, 4, 1) };
    if (blend.left || blend.right || blend.top || blend.bottom) out.edgeBlend = blend;
  }
  return Object.keys(out).length ? out : undefined;
}

const VERT = `attribute vec2 position; void main(){gl_Position=vec4(position,0.,1.);}`;
const FRAG = `precision highp float;
uniform sampler2D source; uniform vec2 size; uniform int rotation;
uniform bool warped; uniform vec2 tl; uniform vec2 tr; uniform vec2 br; uniform vec2 bl;
uniform float brightness; uniform float contrast; uniform float gamma; uniform vec3 black;
uniform vec4 blendW; uniform float blendG;
float cross2D(vec2 a, vec2 b){return a.x*b.y-a.y*b.x;}
vec2 invBilinear(vec2 p, vec2 a, vec2 b, vec2 c, vec2 d){
  vec2 e=b-a, f=d-a, g=a-b+c-d, h=p-a;
  float k2=cross2D(g,f), k1=cross2D(e,f)+cross2D(h,g), k0=cross2D(h,e);
  if(abs(k2)<0.0001){float v=-k0/k1;float du=e.x+g.x*v;return vec2(abs(du)>0.0001?(h.x-f.x*v)/du:(h.y-f.y*v)/(e.y+g.y*v),v);}
  float w=k1*k1-4.0*k0*k2; if(w<0.0) return vec2(-1.0); w=sqrt(w);
  float v1=(-k1-w)/(2.0*k2), v2=(-k1+w)/(2.0*k2); float v=(v1>=0.0&&v1<=1.0)?v1:v2;
  float du=e.x+g.x*v; return vec2(abs(du)>0.0001?(h.x-f.x*v)/du:(h.y-f.y*v)/(e.y+g.y*v),v);
}
vec3 toLinear(vec3 c){return mix(c/12.92,pow((c+0.055)/1.055,vec3(2.4)),step(0.04045,c));}
vec3 toSrgb(vec3 c){return mix(c*12.92,1.055*pow(c,vec3(1.0/2.4))-0.055,step(0.0031308,c));}
float curve(float x,float p){return x<0.5?0.5*pow(2.0*x,p):1.0-0.5*pow(2.0*(1.0-x),p);}
void main(){
  vec2 out_uv=vec2(gl_FragCoord.x/size.x,1.0-gl_FragCoord.y/size.y);
  vec2 uv=out_uv;
  if(warped){uv=invBilinear(out_uv,tl,tr,br,bl);if(uv.x<0.0||uv.x>1.0||uv.y<0.0||uv.y>1.0){gl_FragColor=vec4(0.,0.,0.,1.);return;}}
  if(rotation==1) uv=vec2(uv.y,1.0-uv.x); else if(rotation==2) uv=vec2(1.0-uv.x,1.0-uv.y); else if(rotation==3) uv=vec2(1.0-uv.y,uv.x);
  vec3 col=toLinear(texture2D(source,vec2(uv.x,1.0-uv.y)).rgb);
  col*=brightness; col=(col-0.5)*contrast+0.5; col=pow(max(col,0.0),vec3(1.0/gamma));
  float aL=blendW.x>0.0?curve(clamp(out_uv.x/blendW.x,0.0,1.0),blendG):1.0;
  float aR=blendW.y>0.0?curve(clamp((1.0-out_uv.x)/blendW.y,0.0,1.0),blendG):1.0;
  float aT=blendW.z>0.0?curve(clamp(out_uv.y/blendW.z,0.0,1.0),blendG):1.0;
  float aB=blendW.w>0.0?curve(clamp((1.0-out_uv.y)/blendW.w,0.0,1.0),blendG):1.0;
  float alpha=aL*aR*aT*aB;
  col+=black*mix(alpha,smoothstep(0.0,1.0,alpha),0.5);
  col*=alpha;
  gl_FragColor=vec4(toSrgb(clamp(col,0.0,1.0)),1.0);
}`;

const NAMES = ['source', 'size', 'rotation', 'warped', 'tl', 'tr', 'br', 'bl', 'brightness', 'contrast', 'gamma', 'black', 'blendW', 'blendG'] as const;

export class OutputPass {
  private program: WebGLProgram;
  private buffer: WebGLBuffer;
  private position: number;
  private at: Record<(typeof NAMES)[number], WebGLUniformLocation | null>;
  constructor(private gl: WebGLRenderingContext) {
    const compile = (type: number, code: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, code);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'The output correction could not start.');
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('The output correction could not start.');
    this.program = p;
    this.position = gl.getAttribLocation(p, 'position');
    this.at = Object.fromEntries(NAMES.map((n) => [n, gl.getUniformLocation(p, n)])) as OutputPass['at'];
    this.buffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  }
  /** Draw `texture` (the stage, y down as drawn) to the bound framebuffer, corrected. */
  draw(texture: WebGLTexture, output: ShowOutput, width: number, height: number) {
    const g = this.gl, u = this.at;
    g.useProgram(this.program);
    g.bindBuffer(g.ARRAY_BUFFER, this.buffer);
    g.enableVertexAttribArray(this.position);
    g.vertexAttribPointer(this.position, 2, g.FLOAT, false, 0, 0);
    g.activeTexture(g.TEXTURE0);
    g.bindTexture(g.TEXTURE_2D, texture);
    g.uniform1i(u.source, 0);
    g.uniform2f(u.size, width, height);
    g.uniform1i(u.rotation, (output.rotation ?? 0) / 90);
    const c = output.corners;
    g.uniform1i(u.warped, c ? 1 : 0);
    if (c) { g.uniform2f(u.tl, c[0].x, c[0].y); g.uniform2f(u.tr, c[1].x, c[1].y); g.uniform2f(u.br, c[2].x, c[2].y); g.uniform2f(u.bl, c[3].x, c[3].y); }
    const gr = output.grade;
    g.uniform1f(u.brightness, gr?.brightness ?? 1);
    g.uniform1f(u.contrast, gr?.contrast ?? 1);
    g.uniform1f(u.gamma, gr?.gamma ?? 1);
    g.uniform3f(u.black, ...(gr?.black ?? [0, 0, 0]));
    const e = output.edgeBlend;
    g.uniform4f(u.blendW, e?.left ?? 0, e?.right ?? 0, e?.top ?? 0, e?.bottom ?? 0);
    g.uniform1f(u.blendG, e?.gamma ?? 1);
    g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
  }
}
