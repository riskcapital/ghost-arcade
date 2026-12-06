'use strict';

// 24-hour offline failover.
//
// Every feed keeps its last day of readings on disk as a ring of 24 hourly
// segment files: userData/datahub-cache/<feed>/h00.jsonl .. h23.jsonl. A
// reading goes into the segment for its hour; a segment still holding an
// older day's hour is truncated first. Disk use is bounded by construction
// (at most one reading per `minIntervalMs` per feed) and nothing ever needs
// a sweep.
//
// When a feed goes down (failed polls, a closed stream, or silence past its
// stale limit) the failover crossfades from the last live value to the
// recorded value from the same time yesterday, loops that day while the
// outage lasts, and crossfades back once data returns. The screen never goes
// dark or freezes on a hard step; the status carries a warning instead.

const nodeFs = require('fs');
const nodePath = require('path');

const HOUR_MS = 3600000;
const DAY_MS = 24 * HOUR_MS;
const SEGMENTS = 24;

/** Feed id -> folder name that cannot escape the cache folder. */
function safeFeedDir(feedId) {
  const clean = String(feedId || '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
  if (!clean || /^_+$/.test(clean)) throw new Error('feed id has no usable characters');
  return clean;
}

function segmentName(index) {
  return `h${String(index).padStart(2, '0')}.jsonl`;
}

/** Index of the sample closest in time to `ms` in a time-sorted array. */
function nearestIndex(samples, ms) {
  let lo = 0;
  let hi = samples.length - 1;
  if (hi < 0) return -1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].t < ms) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && Math.abs(samples[lo - 1].t - ms) <= Math.abs(samples[lo].t - ms)) return lo - 1;
  return lo;
}

function createFeedCache({ dir, feedId, fs = nodeFs, now = Date.now, minIntervalMs = 10000, onError = () => {} }) {
  const folder = nodePath.join(dir, safeFeedDir(feedId));
  /** In-memory copy of the last day, oldest first: { t, v: { field: number } }. */
  let samples = [];
  /** Which absolute hour each segment file currently holds (-1 unknown/empty). */
  const segmentHour = new Array(SEGMENTS).fill(-1);
  let lastRecordMs = -Infinity;
  let queue = Promise.resolve();
  let loaded = false;

  const prune = (ms) => {
    const cutoff = ms - DAY_MS;
    let drop = 0;
    while (drop < samples.length && samples[drop].t < cutoff) drop++;
    if (drop) samples = samples.slice(drop);
  };

  /** Reads what the ring holds (skipping anything torn or older than a day). */
  async function load() {
    const ms = now();
    const found = [];
    for (let index = 0; index < SEGMENTS; index++) {
      let text;
      try {
        text = await fs.promises.readFile(nodePath.join(folder, segmentName(index)), 'utf8');
      } catch {
        continue;
      }
      const lines = text.split('\n');
      let header = null;
      try { header = JSON.parse(lines[0]); } catch { /* torn header: ignore segment */ }
      if (!header || !Number.isInteger(header.hour)) continue;
      segmentHour[index] = header.hour;
      for (let line = 1; line < lines.length; line++) {
        if (!lines[line]) continue;
        try {
          const sample = JSON.parse(lines[line]);
          if (Number.isFinite(sample?.t) && sample.v && typeof sample.v === 'object' && sample.t > ms - DAY_MS && sample.t <= ms) {
            found.push({ t: sample.t, v: sample.v });
          }
        } catch { /* a line cut short by a power loss */ }
      }
    }
    found.sort((a, b) => a.t - b.t);
    samples = found.concat(samples.filter((s) => !found.length || s.t > found[found.length - 1].t));
    loaded = true;
    return samples.length;
  }

  function write(sample) {
    const hour = Math.floor(sample.t / HOUR_MS);
    const index = hour % SEGMENTS;
    const file = nodePath.join(folder, segmentName(index));
    const line = `${JSON.stringify(sample)}\n`;
    queue = queue.then(async () => {
      await fs.promises.mkdir(folder, { recursive: true });
      if (segmentHour[index] !== hour) {
        // New hour for this slot: start the segment over.
        await fs.promises.writeFile(file, `${JSON.stringify({ hour })}\n${line}`);
        segmentHour[index] = hour;
      } else {
        await fs.promises.appendFile(file, line);
      }
    }).catch((err) => onError(err));
    return queue;
  }

  return {
    load,
    get loaded() { return loaded; },
    /** Records live values (throttled). Returns the write's promise, or null if skipped. */
    record(values, ms = now()) {
      if (ms - lastRecordMs < minIntervalMs) return null;
      const v = {};
      for (const [key, value] of Object.entries(values || {})) {
        if (Number.isFinite(value)) v[key] = Math.round(value * 1e6) / 1e6;
      }
      if (!Object.keys(v).length) return null;
      lastRecordMs = ms;
      const sample = { t: ms, v };
      samples.push(sample);
      prune(ms);
      return write(sample);
    },
    /** The recorded sample nearest `ms`, if one lies within `toleranceMs`. */
    sampleAt(ms, toleranceMs = HOUR_MS) {
      const index = nearestIndex(samples, ms);
      if (index < 0) return null;
      const sample = samples[index];
      return Math.abs(sample.t - ms) <= toleranceMs ? sample : null;
    },
    latest: () => samples[samples.length - 1] || null,
    size: () => samples.length,
    flush: () => queue,
    span() {
      if (!samples.length) return 0;
      return samples[samples.length - 1].t - samples[0].t;
    },
    /** Copy of the samples for one field across the last `hours`, for the panel's sparkline. */
    history(field, hours = 24, ms = now()) {
      const from = ms - hours * HOUR_MS;
      return samples.filter((s) => s.t >= from && Number.isFinite(s.v[field])).map((s) => [s.t, s.v[field]]);
    },
  };
}

/**
 * Picks what a feed shows: live values, or a crossfade to the cache's replay
 * during an outage. `update(ms, live)` returns `{ values, state, mix, warning }`.
 *  - live:    data is fresh
 *  - stale:   no fresh data past `staleAfterMs`; holding the last values while
 *             the cache has nothing to replay
 *  - replay:  replaying yesterday's recording at this time of day
 *  - waiting: nothing yet, live or cached
 */
function createFailover({ cache, staleAfterMs = 15 * 60000, crossfadeMs = 20000, failuresToOutage = 2, label = 'Feed' }) {
  let lastLive = null;
  let lastLiveMs = -Infinity;
  let failures = 0;
  let mix = 0;
  let lastMs = null;
  let state = 'waiting';
  // How far behind "now" replay reads. A day keeps the time of day; if the
  // cache holds less than that (a fresh install), it loops what it has.
  const replayAt = (ms) => {
    const span = cache.span();
    if (span >= DAY_MS - HOUR_MS) return ms - DAY_MS;
    if (span <= 0) return null;
    const latest = cache.latest();
    const first = latest.t - span;
    return first + ((ms - first) % Math.max(1, span));
  };

  return {
    live(values, ms) {
      lastLive = { ...(lastLive || {}), ...values };
      lastLiveMs = ms;
      failures = 0;
    },
    failed() {
      failures += 1;
    },
    update(ms) {
      const dt = lastMs === null ? 0 : Math.max(0, ms - lastMs);
      lastMs = ms;
      const fresh = lastLive && ms - lastLiveMs <= staleAfterMs;
      const outage = !fresh || failures >= failuresToOutage;
      let replay = null;
      if (outage || mix > 0) {
        // Also while fading back, so recovery crossfades instead of stepping.
        const at = replayAt(ms);
        replay = at === null ? null : cache.sampleAt(at)?.v || null;
      }
      const step = crossfadeMs > 0 ? dt / crossfadeMs : 1;
      const wantMix = outage && replay ? 1 : 0;
      mix = wantMix > mix ? Math.min(1, mix + step) : Math.max(0, mix - step);
      if (!lastLive && !replay) {
        state = 'waiting';
        return { values: null, state, mix: 0, warning: null };
      }
      let values;
      if (!lastLive) {
        mix = 1;
        values = { ...replay };
      } else if (!replay || mix === 0) {
        values = { ...lastLive };
      } else {
        values = {};
        for (const key of new Set([...Object.keys(lastLive), ...Object.keys(replay)])) {
          const a = lastLive[key];
          const b = replay[key];
          values[key] = a === undefined ? b : b === undefined ? a : a * (1 - mix) + b * mix;
        }
      }
      state = !outage ? 'live' : replay ? 'replay' : 'stale';
      const warning = state === 'replay'
        ? `${label} is offline: replaying cached data`
        : state === 'stale'
          ? `${label} is offline: holding the last values`
          : null;
      return { values, state, mix, warning };
    },
    get state() { return state; },
  };
}

module.exports = { createFeedCache, createFailover, safeFeedDir, nearestIndex, HOUR_MS, DAY_MS };
