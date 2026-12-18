/**
 * The core's output texture, shared straight into a sim window (zero copy).
 *
 * Main imports the core's GPU surface (IOSurface on macOS, NT handle on
 * Windows) and hands it to this window; the preload keeps it and gives out a
 * VideoFrame of it per draw (`window.simSharedTexture`). Uploading that
 * frame is a GPU-to-GPU copy: no readback, no JPEG, full resolution, every
 * frame the core draws.
 *
 * `texture()` returns null until the texture is attached, or for good when
 * this build or platform cannot share it; callers keep the readback mirror
 * for that case.
 */
import * as THREE from 'three';

interface SimSharedTextureBridge {
  available: boolean;
  error(): string;
  attach(force?: boolean): Promise<{ ok: boolean; unchanged?: boolean; reason?: string; width?: number; height?: number }>;
  info(): { key: string; width: number; height: number; flipped: boolean } | null;
  frame(): VideoFrame | null;
  detach(): void;
}

function bridge(): SimSharedTextureBridge | null {
  if (typeof window === 'undefined') return null;
  const b = (window as unknown as { simSharedTexture?: SimSharedTextureBridge }).simSharedTexture;
  return b && b.available ? b : null;
}

/** Who in this window is using the imported texture (a feed, the mapping
 *  loupe). It is released only when the last of them lets go, so one closing
 *  never pulls the texture out from under another. */
const owners = new Set<object>();

export function claimSimSharedTexture(owner: object): void {
  owners.add(owner);
}

/** Let go of the texture for `owner`; the import is released after the last owner. */
export function releaseSimSharedTexture(owner: object): void {
  if (!owners.delete(owner)) return;
  if (owners.size === 0) bridge()?.detach();
}

/** Attach attempts before giving up for this window (the mirror stays). */
const MAX_FAILURES = 5;
/** How often a live feed asks main whether the core replaced its texture. */
const RECHECK_MS = 2000;

export class SimSharedTextureFeed {
  private tex: THREE.VideoFrameTexture | null = null;
  private frame: VideoFrame | null = null;
  private size = '';
  private live = false;
  private attaching = false;
  private failures = 0;
  private lastAttach = -Infinity;
  /** Why the feed is not live (for diagnostics), empty while live. */
  reason = '';

  /** Frames handed out (diagnostics: window.__gaSimSharedFeeds). */
  frames = 0;

  constructor(private readonly flipY: boolean) {
    if (typeof window !== 'undefined') {
      const w = window as unknown as { __gaSimSharedFeeds?: SimSharedTextureFeed[] };
      (w.__gaSimSharedFeeds ??= []).push(this);
    }
  }

  /** Whether this window can ever use the shared texture. */
  get supported(): boolean {
    return !!bridge() && this.failures < MAX_FAILURES;
  }

  get isLive(): boolean {
    return this.live;
  }

  /** The core's current picture as a texture, or null (use the mirror). Call once per draw. */
  texture(): THREE.Texture | null {
    const b = bridge();
    if (!b || this.failures >= MAX_FAILURES) return null;
    claimSimSharedTexture(this);
    const now = performance.now();
    if (!this.attaching && now - this.lastAttach > (this.live ? RECHECK_MS : 1000)) {
      this.lastAttach = now;
      this.attaching = true;
      const force = !this.live;
      void b.attach(force).then((r) => {
        this.attaching = false;
        if (r?.ok) { this.live = true; this.reason = ''; this.failures = 0; return; }
        this.live = false;
        this.failures += 1;
        this.reason = r?.reason || 'attach failed';
      }, (err) => {
        this.attaching = false;
        this.live = false;
        this.failures += 1;
        this.reason = String(err?.message || err);
      });
    }
    if (!this.live) return null;
    const next = b.frame();
    if (!next) return null;
    const size = `${next.displayWidth}x${next.displayHeight}`;
    if (!this.tex || size !== this.size) {
      this.tex?.dispose();
      this.size = size;
      const t = new THREE.VideoFrameTexture();
      t.colorSpace = THREE.SRGBColorSpace;
      t.minFilter = THREE.LinearFilter;
      t.magFilter = THREE.LinearFilter;
      t.wrapS = THREE.ClampToEdgeWrapping;
      t.wrapT = THREE.ClampToEdgeWrapping;
      t.generateMipmaps = false;
      t.flipY = this.flipY;
      this.tex = t;
    }
    this.tex.setFrame(next);
    this.frames += 1;
    // The previous frame was uploaded on the last draw; this one is uploaded on this draw.
    this.frame?.close();
    this.frame = next;
    return this.tex;
  }

  dispose(): void {
    this.frame?.close();
    this.frame = null;
    this.tex?.dispose();
    this.tex = null;
    this.live = false;
    releaseSimSharedTexture(this);
  }
}
