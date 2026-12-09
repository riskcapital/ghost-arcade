/**
 * The Touch Stage's live input: the Apple Pencil, up to eight fingers and the
 * iPad's tilt, sent to a linked desktop as `studio_live_input` at most about
 * 60 times a second (only when something changed). The desktop puts it on its
 * signal bus (`pencil:*`, `sensor:ipad.*`) and plays its instruments with it.
 */
export type LiveTool = 'smoke' | 'ink' | 'pour' | 'sculpt' | 'vortex' | 'attract' | 'repel' | 'shatter' | 'spotlight' | 'fluid' | 'fire' | 'bus';
export type LivePencil = { x: number; y: number; pressure: number; alt: number; az: number; vx: number; vy: number; down: boolean; hover: boolean };
export type LiveTouch = { id: number; x: number; y: number; vx: number; vy: number; force: number; radius: number };
export type LiveImu = { roll: number; pitch: number; yaw: number; ax: number; ay: number; az: number; shake: number };
/** What the sender needs of a pointer event (a PointerEvent fits). */
export type LivePointer = {
  pointerId: number; pointerType: string; clientX: number; clientY: number; pressure: number;
  altitudeAngle?: number; azimuthAngle?: number; width?: number; height?: number; timeStamp: number;
};

const INTERVAL = 1000 / 60;
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
const unit = (v: number) => Math.max(0, Math.min(1, v));

export class LiveInputSender {
  tool: LiveTool = 'bus';
  targetLayerId: string | null = null;
  color: [number, number, number] | null = null;
  private pencil: (LivePencil & { t: number }) | null = null;
  private touches = new Map<number, LiveTouch & { t: number }>();
  private imu: LiveImu | null = null;
  private dirty = false;
  private last = -Infinity;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private send: (msg: Record<string, unknown>) => boolean, private now: () => number = () => performance.now()) {}

  /** A pointer went down, moved or hovered over `rect` (the desktop's picture on screen). */
  pointer(e: LivePointer, rect: { left: number; top: number; width: number; height: number }, phase: 'down' | 'move' | 'up' | 'hover') {
    if (!(rect.width > 0 && rect.height > 0)) return;
    const x = unit((e.clientX - rect.left) / rect.width), y = unit((e.clientY - rect.top) / rect.height);
    const t = e.timeStamp;
    if (e.pointerType === 'pen') {
      const prev = this.pencil, dt = prev ? Math.max(1, t - prev.t) / 1000 : 0;
      const down = phase === 'down' || (phase === 'move' && (prev?.down ?? false));
      this.pencil = {
        x, y, t, down, hover: phase === 'hover',
        pressure: down ? unit(e.pressure || 0.5) : 0,
        alt: e.altitudeAngle ?? Math.PI / 2, az: e.azimuthAngle ?? 0,
        vx: prev && dt ? (x - prev.x) / dt : 0, vy: prev && dt ? (y - prev.y) / dt : 0,
      };
      if (phase === 'up') this.pencil = { ...this.pencil, down: false, pressure: 0, vx: 0, vy: 0 };
    } else if (phase === 'up') {
      this.touches.delete(e.pointerId);
    } else if (phase !== 'hover') {
      const prev = this.touches.get(e.pointerId);
      if (!prev && this.touches.size >= 8) return;
      const dt = prev ? Math.max(1, t - prev.t) / 1000 : 0;
      const radius = unit(Math.max(e.width ?? 0, e.height ?? 0) / 2 / rect.width) || 0.02;
      this.touches.set(e.pointerId, { id: e.pointerId, x, y, t, vx: prev && dt ? (x - prev.x) / dt : 0, vy: prev && dt ? (y - prev.y) / dt : 0, force: unit(e.pressure || 0.5), radius });
    }
    this.queue();
  }

  /** The iPad's attitude (radians) and how hard it is shaking (0..1). */
  motion(imu: LiveImu) { this.imu = imu; this.queue(); }

  /** Every finger and the Pencil let go (pointercancel, leaving the Touch Stage). */
  release() {
    this.touches.clear();
    if (this.pencil) this.pencil = { ...this.pencil, down: false, hover: false, pressure: 0, vx: 0, vy: 0 };
    this.queue();
  }

  /** The message as it would go now. */
  message(): Record<string, unknown> {
    const p = this.pencil;
    return {
      type: 'studio_live_input',
      tool: this.tool,
      ...(this.targetLayerId ? { targetLayerId: this.targetLayerId } : {}),
      ...(this.color ? { color: this.color.map(r4) } : {}),
      ...(p ? { pencil: { x: r4(p.x), y: r4(p.y), pressure: r4(p.pressure), alt: r4(p.alt), az: r4(p.az), vx: r4(p.vx), vy: r4(p.vy), down: p.down, hover: p.hover } } : {}),
      touches: [...this.touches.values()].map((t) => ({ id: t.id, x: r4(t.x), y: r4(t.y), vx: r4(t.vx), vy: r4(t.vy), force: r4(t.force), radius: r4(t.radius) })),
      ...(this.imu ? { imu: Object.fromEntries(Object.entries(this.imu).map(([k, v]) => [k, r4(v)])) } : {}),
    };
  }

  private queue() {
    this.dirty = true;
    if (this.timer !== undefined) return;
    const wait = Math.max(0, this.last + INTERVAL - this.now());
    this.timer = setTimeout(() => this.flush(), wait);
  }

  /** Send what changed now (the timer calls this). */
  flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.dirty) return;
    this.dirty = false;
    this.last = this.now();
    this.send(this.message());
  }

  stop() { this.release(); this.flush(); }
}

/** Device attitude to roll/pitch/yaw in radians, and shake 0..1 from acceleration beyond gravity. */
export function imuFrom(o: { alpha?: number | null; beta?: number | null; gamma?: number | null }, a?: { x?: number | null; y?: number | null; z?: number | null } | null, zero = { roll: 0, pitch: 0 }): LiveImu {
  const rad = Math.PI / 180;
  const ax = a?.x ?? 0, ay = a?.y ?? 0, az = a?.z ?? 0;
  return {
    roll: (o.gamma ?? 0) * rad - zero.roll,
    pitch: (o.beta ?? 0) * rad - zero.pitch,
    yaw: (o.alpha ?? 0) * rad,
    ax, ay, az,
    shake: unit(Math.hypot(ax, ay, az) / 25),
  };
}
