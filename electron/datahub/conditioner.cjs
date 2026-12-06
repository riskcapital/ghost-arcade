'use strict';

// Signal conditioning: turns raw feed values (a wind speed every ten
// minutes, a quake now and then, a sensor at 20 Hz) into steady 0..1
// signals a visual can use at 60 Hz.
//
//   raw -> normalise (fixed domain, or adaptive min/max) -> curve -> invert
//       -> smoothing (spring-damper, exponential slew, or none) at tick rate
//       -> triggers (delta or threshold crossings) as one-tick impulses
//
// Pure and clock-free: callers pass times in, so tests run without timers.

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

const CURVES = {
  linear: (x) => x,
  sqrt: (x) => Math.sqrt(x),
  square: (x) => x * x,
  // log10-ish ramp that keeps 0 -> 0 and 1 -> 1 (good for magnitudes, counts).
  log: (x) => Math.log10(1 + 9 * x),
  smooth: (x) => x * x * (3 - 2 * x),
};

const DEFAULTS = {
  domain: null,          // [min, max] physical range; null = adaptive
  adaptive: { windowMs: 6 * 3600000, minSpan: 1e-6 },
  curve: 'linear',
  invert: false,
  smoothing: { mode: 'spring', stiffness: 18, damping: 1, tauMs: 800, maxRate: 0 },
  trigger: null,         // { mode: 'delta'|'rise'|'fall'|'cross', amount, threshold, hysteresis, cooldownMs }
};

function normaliseOptions(options = {}) {
  const domain = Array.isArray(options.domain) && options.domain.length === 2
    && options.domain.every(Number.isFinite) && options.domain[0] !== options.domain[1]
    ? [Number(options.domain[0]), Number(options.domain[1])]
    : null;
  return {
    domain,
    adaptive: { ...DEFAULTS.adaptive, ...(options.adaptive || {}) },
    curve: CURVES[options.curve] ? options.curve : 'linear',
    invert: options.invert === true,
    smoothing: { ...DEFAULTS.smoothing, ...(options.smoothing || {}) },
    trigger: options.trigger && typeof options.trigger === 'object' ? { cooldownMs: 0, hysteresis: 0.02, ...options.trigger } : null,
  };
}

/**
 * Rolling min/max that forgets slowly: an extreme pulls the bound out at
 * once, then the bound relaxes back towards recent values with the window's
 * time constant, so a heat wave this week does not flatten next month.
 */
function createAdaptiveRange({ windowMs, minSpan }) {
  let lo = null;
  let hi = null;
  let lastMs = null;
  return {
    push(value, ms) {
      if (lo === null) {
        lo = value;
        hi = value;
        lastMs = ms;
        return;
      }
      const dt = Math.max(0, ms - lastMs);
      lastMs = ms;
      const relax = 1 - Math.exp(-dt / Math.max(1, windowMs));
      lo += (value - lo) * relax;
      hi += (value - hi) * relax;
      if (value < lo) lo = value;
      if (value > hi) hi = value;
    },
    normalise(value) {
      if (lo === null) return 0.5;
      const span = hi - lo;
      if (span < minSpan) return 0.5;
      return clamp01((value - lo) / span);
    },
    range: () => (lo === null ? null : [lo, hi]),
  };
}

function createConditioner(options) {
  const opts = normaliseOptions(options);
  const adaptive = opts.domain ? null : createAdaptiveRange(opts.adaptive);
  let raw = null;
  let target = null;
  let value = null;
  let velocity = 0;
  let pendingTrig = 0;
  let lastTrigMs = -Infinity;
  let armed = true;
  let lastPushed = null;

  const normalise = (x) => {
    let n = opts.domain
      ? clamp01((x - opts.domain[0]) / (opts.domain[1] - opts.domain[0]))
      : adaptive.normalise(x);
    n = clamp01(CURVES[opts.curve](n));
    return opts.invert ? 1 - n : n;
  };

  const checkTrigger = (next, ms) => {
    const trig = opts.trigger;
    if (!trig) return false;
    if (ms - lastTrigMs < trig.cooldownMs) {
      // Still re-arm through the cooldown so a crossing is not lost forever.
      if (trig.mode !== 'delta' && trig.threshold !== undefined) {
        const t = Number(trig.threshold);
        if (trig.mode === 'fall' ? next > t + trig.hysteresis : next < t - trig.hysteresis) armed = true;
      }
      return false;
    }
    if (trig.mode === 'delta') {
      return lastPushed !== null && Math.abs(next - lastPushed) >= Number(trig.amount ?? 0.1);
    }
    const t = Number(trig.threshold ?? 0.5);
    const h = Number(trig.hysteresis) || 0;
    const rises = trig.mode === 'rise' || trig.mode === 'cross' || !trig.mode;
    const falls = trig.mode === 'fall' || trig.mode === 'cross';
    let fired = false;
    if (armed) {
      if (rises && next >= t && (lastPushed === null || lastPushed < t)) fired = true;
      if (falls && next <= t && lastPushed !== null && lastPushed > t) fired = true;
      if (fired) armed = false;
    } else if ((rises && next < t - h) || (falls && next > t + h) || (rises && falls)) {
      armed = true;
    }
    return fired;
  };

  return {
    options: opts,
    /** A new raw reading at `ms`. Returns true when it fired a trigger. */
    push(x, ms) {
      const n = Number(x);
      if (!Number.isFinite(n)) return false;
      raw = n;
      if (adaptive) adaptive.push(n, ms);
      const next = normalise(n);
      target = next;
      if (value === null) value = next;
      const fired = checkTrigger(next, ms);
      lastPushed = next;
      if (fired) {
        lastTrigMs = ms;
        pendingTrig = 1;
      }
      return fired;
    },
    /** An event from the connector itself (a new quake): an impulse now. */
    impulse(ms) {
      lastTrigMs = ms;
      pendingTrig = 1;
    },
    /** Advance smoothing by `dtSec`. Returns the signal state for this tick. */
    tick(dtSec) {
      const dt = Math.min(0.25, Math.max(0, dtSec));
      if (target !== null && value !== null) {
        const s = opts.smoothing;
        if (s.mode === 'none') {
          value = target;
          velocity = 0;
        } else if (s.mode === 'slew') {
          const k = 1 - Math.exp(-dt / Math.max(0.001, s.tauMs / 1000));
          let step = (target - value) * k;
          if (s.maxRate > 0) step = Math.max(-s.maxRate * dt, Math.min(s.maxRate * dt, step));
          value += step;
          velocity = dt > 0 ? step / dt : 0;
        } else {
          // Spring-damper, semi-implicit Euler in substeps of at most 1/240 s
          // so a long frame cannot make a stiff spring blow up.
          const k = Math.max(0.01, s.stiffness);
          const c = 2 * Math.sqrt(k) * Math.max(0, s.damping);
          let left = dt;
          while (left > 1e-9) {
            const h = Math.min(left, 1 / 240);
            velocity += (k * (target - value) - c * velocity) * h;
            value += velocity * h;
            left -= h;
          }
          if (s.maxRate > 0) velocity = Math.max(-s.maxRate, Math.min(s.maxRate, velocity));
        }
      }
      const trig = pendingTrig;
      pendingTrig = 0;
      return {
        value: value === null ? 0 : clamp01(value),
        target: target === null ? 0 : target,
        raw: raw === null ? 0 : raw,
        velocity,
        trig,
        valid: value !== null,
      };
    },
    range: () => (opts.domain ? opts.domain.slice() : adaptive.range()),
    /** Restore from the cache: jump straight to a stored raw value. */
    seed(x, ms) {
      const n = Number(x);
      if (!Number.isFinite(n)) return;
      raw = n;
      if (adaptive) adaptive.push(n, ms);
      target = normalise(n);
      value = target;
      velocity = 0;
      lastPushed = target;
    },
  };
}

module.exports = { createConditioner, createAdaptiveRange, normaliseOptions, CURVES };
