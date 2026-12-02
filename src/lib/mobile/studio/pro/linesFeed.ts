/**
 * Stage lines as a picture on the desktop: the iPad draws the lines painting with its own brush
 * engine (draw-on timing, pulses, shader brushes, all as on the iPad) on a canvas of its own, and
 * sends it over WebRTC as a live source the desktop puts on a layer. The socket carries only the
 * set-up (the desktop's live-camera messages); the pixels go peer to peer on the Wi-Fi.
 */
import { BrushRenderer, type LiveStroke } from './paint/brushRenderer';
import type { PaintDoc } from './paint/paintDoc';

export const LINES_FEED_NAME = 'iPad stage lines';
/** The desktop's name for a live source from this session (its media library's src). */
export const feedSourceSrc = (sessionId: string) => `live://phone-camera/${sessionId}`;
export type FeedStatus = 'off' | 'connecting' | 'live' | 'failed';

type Send = (msg: Record<string, unknown>) => boolean;

export class LinesFeed {
  readonly sessionId = crypto.randomUUID();
  status: FeedStatus = 'connecting';
  private canvas = document.createElement('canvas');
  private gl: WebGLRenderingContext;
  private renderer: BrushRenderer;
  private peer: RTCPeerConnection | null = null;
  private stream: MediaStream | null = null;
  private pendingIce: RTCIceCandidateInit[] = [];
  private raf = 0;
  private t0 = performance.now();
  doc: PaintDoc | null;
  live: LiveStroke | null = null;
  bpm: number;

  constructor(private send: Send, doc: PaintDoc | null, bpm: number, private onstatus: (s: FeedStatus, error?: string) => void, width = 1280) {
    this.doc = doc;
    this.bpm = bpm;
    const aspect = doc ? doc.height / doc.width : 9 / 16;
    this.canvas.width = width;
    this.canvas.height = Math.round((width * aspect) / 2) * 2;
    const gl = this.canvas.getContext('webgl', { alpha: false, premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false });
    if (!gl) throw new Error('This iPad could not draw the lines for the desktop.');
    this.gl = gl;
    this.renderer = new BrushRenderer(gl);
  }

  async start() {
    this.frame();
    if (typeof this.canvas.captureStream !== 'function') throw new Error('This iPad cannot stream a picture.');
    const peer = new RTCPeerConnection();
    this.peer = peer;
    this.stream = this.canvas.captureStream(30);
    for (const t of this.stream.getTracks()) peer.addTrack(t, this.stream);
    peer.onicecandidate = (e) => { if (e.candidate) this.send({ type: 'phone_camera_ice', sessionId: this.sessionId, candidate: e.candidate.toJSON() }); };
    peer.onconnectionstatechange = () => {
      if (this.peer !== peer) return;
      if (peer.connectionState === 'failed') this.set('failed', 'The picture could not reach the desktop.');
    };
    await peer.setLocalDescription(await peer.createOffer());
    this.send({
      type: 'phone_camera_offer', sessionId: this.sessionId, sdp: peer.localDescription,
      studioFeed: { schema: 'ghost-mobile-feed', version: 1, kind: 'stage-lines', name: LINES_FEED_NAME },
      capabilities: { width: this.canvas.width, height: this.canvas.height, frameRate: 30, depth: false, nativeDepth: false },
    });
  }

  /** The desktop's answers for this session (others are not ours). */
  async receive(msg: { type?: string; sessionId?: unknown; sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit; status?: unknown; error?: unknown }) {
    if (msg.sessionId !== this.sessionId || !this.peer) return;
    if (msg.type === 'phone_camera_answer' && msg.sdp) {
      await this.peer.setRemoteDescription(msg.sdp);
      for (const c of this.pendingIce.splice(0)) await this.peer.addIceCandidate(c).catch(() => undefined);
    } else if (msg.type === 'phone_camera_ice' && msg.candidate) {
      if (this.peer.remoteDescription) await this.peer.addIceCandidate(msg.candidate).catch(() => undefined);
      else this.pendingIce.push(msg.candidate);
    } else if (msg.type === 'phone_vision_status') {
      if (msg.status === 'live') this.set('live');
      else if (msg.status === 'failed' || msg.status === 'error') this.set('failed', typeof msg.error === 'string' ? msg.error.slice(0, 200) : 'The desktop could not take the picture.');
    }
  }

  private set(s: FeedStatus, error?: string) { this.status = s; this.onstatus(s, error); }

  private frame = () => {
    this.raf = requestAnimationFrame(this.frame);
    const gl = this.gl, w = this.canvas.width, h = this.canvas.height;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!this.doc) return;
    const t = (performance.now() - this.t0) / 1000;
    this.renderer.render({ doc: this.doc, view: { scale: w / this.doc.width, rotate: 0, tx: 0, ty: 0 }, target: null, width: w, height: h, time: t, beat: (t * this.bpm) / 60, live: this.live });
  };

  stop(tell = true) {
    cancelAnimationFrame(this.raf);
    if (tell && this.peer) this.send({ type: 'phone_camera_stop', sessionId: this.sessionId });
    try { this.peer?.close(); } catch { /* */ }
    this.peer = null;
    for (const t of this.stream?.getTracks() ?? []) t.stop();
    this.stream = null;
    this.renderer.dispose();
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
    this.status = 'off';
  }
}
