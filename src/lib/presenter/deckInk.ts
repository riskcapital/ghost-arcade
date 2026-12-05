/**
 * Pointing and drawing on the slides while presenting. The laser pointer is
 * a glowing dot with a short trail; the pen draws on the slide until the
 * slide changes or the drawing is cleared. Both show on every audience screen
 * and on the speaker view.
 *
 * Positions are in slide units (0..1 across and down the whole slide, all
 * screens of a stage together), so each screen's page places them itself.
 * The pages get small steps ("ink ops"), gathered and sent once a frame.
 */

export type DeckInkMode = 'off' | 'point' | 'draw';

export type DeckInkOp =
  | { op: 'point'; x: number; y: number }
  | { op: 'hide' }
  | { op: 'start'; x: number; y: number }
  | { op: 'to'; x: number; y: number }
  | { op: 'end' }
  | { op: 'clear' };

const OPS = new Set(['point', 'hide', 'start', 'to', 'end', 'clear']);
const clamp = (v: number) => Math.max(-0.1, Math.min(1.1, v));

/** An ink step from outside (a phone): only known steps, with sane numbers. */
export function parseInkOp(raw: unknown): DeckInkOp | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.op !== 'string' || !OPS.has(r.op)) return null;
  if (r.op === 'point' || r.op === 'start' || r.op === 'to') {
    const x = Number(r.x), y = Number(r.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { op: r.op, x: clamp(x), y: clamp(y) };
  }
  return { op: r.op } as DeckInkOp;
}

/**
 * Turns pointer input into ink steps, sent once a frame. A pen stroke's
 * points closer together than a hair are dropped.
 */
export function createInkSender(send: (ops: DeckInkOp[]) => void, schedule: (fn: () => void) => void = (fn) => requestAnimationFrame(() => fn())) {
  let queue: DeckInkOp[] = [];
  let pending = false;
  let drawing = false;
  let last: { x: number; y: number } | null = null;
  function flush() {
    pending = false;
    if (!queue.length) return;
    const ops = queue;
    queue = [];
    send(ops);
  }
  function push(op: DeckInkOp) {
    // Only the latest pointer position matters within a frame.
    if (op.op === 'point' && queue.length && queue[queue.length - 1].op === 'point') queue[queue.length - 1] = op;
    else queue.push(op);
    if (!pending) { pending = true; schedule(flush); }
  }
  return {
    apply(op: DeckInkOp) {
      if (op.op === 'start') { drawing = true; last = { x: op.x, y: op.y }; push(op); return; }
      if (op.op === 'to') {
        if (!drawing) { drawing = true; last = { x: op.x, y: op.y }; push({ op: 'start', x: op.x, y: op.y }); return; }
        if (last && Math.hypot(op.x - last.x, op.y - last.y) < 0.0015) return;
        last = { x: op.x, y: op.y };
        push(op);
        return;
      }
      if (op.op === 'end') { if (drawing) push(op); drawing = false; last = null; return; }
      if (op.op === 'clear') { drawing = false; last = null; }
      push(op);
    },
    /** Sends what is waiting now (before a slide change, say). */
    flush,
  };
}
