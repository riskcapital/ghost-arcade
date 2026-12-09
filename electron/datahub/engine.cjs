'use strict';

// The DataHub engine: runs the feeds, keeps their caches and failover, and
// conditions every field into a 0..1 signal at the tick rate. It owns no
// process or timers of its own beyond what `env` gives it, so worker.cjs runs
// it for real and the tests run it on a fake clock with a mocked network.
//
// Signals are named `data:<feed>.<field>` (the signal bus reads them later).

const nodePath = require('path');
const { getConnector, fieldsFor } = require('./connectors/index.cjs');
const { createConditioner } = require('./conditioner.cjs');
const { createFeedCache, createFailover } = require('./cache.cjs');
const { packTable, createHistory, TABLE_COLUMNS, MAX_ROWS } = require('./texture.cjs');

const MAX_FEEDS = 32;
const TRIG_DECAY_SEC = 0.25;
const FEED_ID = /^[a-z][a-z0-9_-]{0,31}$/i;

function signalName(feedId, field) {
  return `data:${feedId}.${field}`;
}

/** Checks and tidies a feed list from the panel or a project. Throws on the first bad feed. */
function validateFeeds(feeds) {
  if (!Array.isArray(feeds)) throw new Error('feeds must be a list');
  if (feeds.length > MAX_FEEDS) throw new Error(`at most ${MAX_FEEDS} feeds`);
  const seen = new Set();
  return feeds.map((feed, index) => {
    const id = String(feed?.id || '');
    if (!FEED_ID.test(id)) throw new Error(`feed ${index + 1}: id must be letters, digits, - or _ (start with a letter)`);
    if (seen.has(id)) throw new Error(`feed id "${id}" is used twice`);
    seen.add(id);
    const connector = getConnector(feed.type);
    if (!connector) throw new Error(`feed ${id}: unknown type "${feed.type}"`);
    return {
      id,
      type: connector.type,
      label: String(feed.label || connector.label).slice(0, 64),
      enabled: feed.enabled !== false,
      config: { ...(connector.defaults || {}), ...(feed.config && typeof feed.config === 'object' ? feed.config : {}) },
      fields: feed.fields && typeof feed.fields === 'object' ? feed.fields : {},
      staleAfterMs: Number(feed.staleAfterMs) > 0 ? Number(feed.staleAfterMs) : undefined,
    };
  });
}

function createDataHubEngine({
  cacheDir,
  env = {},
  now = env.now || Date.now,
  setTimer = env.setTimeout || setTimeout,
  clearTimer = env.clearTimeout || clearTimeout,
  onStatus = () => {},
  onEvent = () => {},
  onLayout = () => {},
  log = () => {},
  crossfadeMs = 20000,
  historyEveryMs = 2000,
}) {
  let feeds = [];        // running feed records
  let signals = [];      // flat list in table order: { name, feed, field, index }
  let layoutVersion = 0;
  const history = createHistory();
  let lastHistoryMs = -Infinity;
  let statusDirty = true;

  function stopFeed(record) {
    record.stopped = true;
    if (record.timer) clearTimer(record.timer);
    try { record.runner?.stop?.(); } catch { /* stream already down */ }
  }

  function setStatus(record, patch) {
    Object.assign(record.status, patch);
    statusDirty = true;
  }

  function schedule(record, delayMs) {
    if (record.stopped) return;
    record.timer = setTimer(() => runPoll(record), Math.max(0, delayMs));
  }

  async function runPoll(record) {
    if (record.stopped) return;
    const started = now();
    const hardLimit = Math.max(15000, (record.runner.intervalMs || 0) * 2);
    let guard;
    try {
      // A poll that never settles (a fetch stuck below the abort) cannot hold
      // the feed: after the hard limit it counts as failed and polling goes on.
      const result = await Promise.race([
        record.runner.poll(),
        new Promise((_, reject) => { guard = setTimer(() => reject(new Error('poll did not finish')), hardLimit); }),
      ]);
      clearTimer(guard);
      if (record.stopped) return;
      accept(record, result, now());
      record.backoff = 0;
      schedule(record, record.runner.intervalMs - (now() - started));
    } catch (err) {
      clearTimer(guard);
      if (record.stopped) return;
      fail(record, err);
      record.backoff = Math.min(6, (record.backoff || 0) + 1);
      const interval = record.runner.intervalMs || 60000;
      // Retry sooner than the poll interval for slow feeds, but never hammer:
      // 5 s, 10 s, 20 s ... capped at the interval (or what the server asked).
      const retry = Math.max(err?.retryAfterMs || 0, Math.min(interval, 5000 * 2 ** (record.backoff - 1)));
      schedule(record, retry);
    }
  }

  function accept(record, result, ms) {
    const values = result?.values && typeof result.values === 'object' ? result.values : {};
    const clean = {};
    for (const field of record.fields) {
      const value = values[field.key];
      if (Number.isFinite(value)) clean[field.key] = value;
    }
    record.failover.live(clean, ms);
    if (!result?.unchanged) record.cache.record(clean, ms);
    for (const event of Array.isArray(result?.events) ? result.events : []) {
      const signal = record.signals.find((s) => s.field === event.field) || record.signals[0];
      if (!signal) continue;
      record.impulses.add(signal.field);
      onEvent({ signal: signal.name, kind: event.kind || 'event', value: Number(event.value) || 0, label: event.label || '', t: ms });
    }
    setStatus(record, { lastOkMs: ms, error: null, polls: record.status.polls + 1 });
  }

  function fail(record, err) {
    record.failover.failed();
    setStatus(record, { lastErrorMs: now(), error: String(err?.message || err).slice(0, 200), failures: record.status.failures + 1 });
  }

  function buildConditioners(record) {
    record.conditioners = new Map();
    for (const field of record.fields) {
      const opts = record.spec.fields[field.key] || {};
      const conditioner = createConditioner({
        domain: opts.domain === null ? null : (opts.domain || field.domain || null),
        curve: opts.curve,
        invert: opts.invert,
        smoothing: opts.smoothing,
        trigger: opts.trigger,
        adaptive: opts.adaptive,
      });
      // Re-tuning a running feed starts from its current reading.
      const last = record.lastPushed[field.key];
      if (Number.isFinite(last)) conditioner.seed(last, now());
      record.conditioners.set(field.key, conditioner);
      if (!record.trigEnv.has(field.key)) record.trigEnv.set(field.key, 0);
    }
  }

  /** Same source, only conditioning or the label changed: no need to fetch again. */
  function sameSource(a, b) {
    return a.id === b.id && a.type === b.type && a.enabled === b.enabled
      && a.staleAfterMs === b.staleAfterMs && JSON.stringify(a.config) === JSON.stringify(b.config);
  }

  function startFeed(spec) {
    const connector = getConnector(spec.type);
    const fields = fieldsFor(connector, spec.config);
    const record = {
      spec,
      fields,
      signals: [],
      conditioners: new Map(),
      impulses: new Set(),
      trigEnv: new Map(),
      backoff: 0,
      stopped: false,
      timer: null,
      runner: null,
      status: { id: spec.id, type: spec.type, label: spec.label, state: spec.enabled ? 'waiting' : 'off', error: null, warning: null, lastOkMs: null, lastErrorMs: null, polls: 0, failures: 0, mix: 0, cached: 0 },
      lastPushed: {},
    };
    buildConditioners(record);
    record.cache = createFeedCache({
      dir: cacheDir,
      feedId: spec.id,
      fs: env.fs,
      now,
      minIntervalMs: Math.max(1000, Number(spec.config.cacheEveryMs) || 10000),
      onError: (err) => log(`[DataHub] cache ${spec.id}: ${err.message}`),
    });
    const staleAfterMs = spec.staleAfterMs || Math.max(60000, 3 * (Number(spec.config.intervalMs) || 60000));
    record.failover = createFailover({
      cache: record.cache,
      staleAfterMs,
      crossfadeMs,
      label: spec.label,
    });
    if (!spec.enabled) return record;
    if (connector.stub) {
      setStatus(record, { state: 'error', error: `${connector.label} is not available yet` });
      return record;
    }
    try {
      record.runner = connector.create(spec.config, { ...env, feedId: spec.id, external });
    } catch (err) {
      setStatus(record, { state: 'error', error: String(err.message || err) });
      return record;
    }
    // Whatever the cache holds seeds the signals at once, so a restart
    // during an outage shows yesterday's data instead of nothing.
    record.cache.load().then((count) => {
      // A reading recent enough to still count as live (an app restart)
      // carries on as live data rather than starting a replay.
      const latest = record.cache.latest();
      if (latest && !record.status.lastOkMs && now() - latest.t <= staleAfterMs) record.failover.live(latest.v, latest.t);
      setStatus(record, { cached: count });
    }).catch(() => {});
    if (record.runner.stream) {
      record.runner.start(
        (result) => { if (!record.stopped) accept(record, result, now()); },
        (err) => { if (!record.stopped) fail(record, err); },
      );
    } else {
      schedule(record, 0);
    }
    return record;
  }

  /** Values pushed in from outside the worker (script feeds), by feed id. */
  const external = new Map();
  function pushExternal(id, values, error) {
    const emit = external.get(String(id));
    if (emit) emit(values, error);
  }

  function rebuildLayout() {
    signals = [];
    let row = 0;
    for (const record of feeds) {
      record.signals = [];
      if (!record.spec.enabled) continue;
      record.row = row < MAX_ROWS ? row : -1;
      row += 1;
      record.fields.forEach((field, column) => {
        const signal = {
          name: signalName(record.spec.id, field.key),
          feed: record.spec.id,
          field: field.key,
          unit: field.unit || '',
          domain: record.conditioners.get(field.key).range(),
          row: record.row,
          column: column < TABLE_COLUMNS ? column : -1,
          index: signals.length,
        };
        record.signals.push(signal);
        signals.push(signal);
      });
    }
    layoutVersion += 1;
    history.reset(signals.length);
    onLayout({ version: layoutVersion, signals: signals.map(({ name, feed, field, unit, row: r, column, index }) => ({ name, feed, field, unit, row: r, column, index })) });
  }

  /** Replace the running feeds. Feeds whose spec did not change keep running. */
  function configure(list) {
    const next = validateFeeds(list);
    const keep = new Map();
    for (const record of feeds) {
      const same = next.find((spec) => spec.id === record.spec.id);
      if (same && JSON.stringify(same) === JSON.stringify(record.spec)) keep.set(record.spec.id, record);
      else if (same && sameSource(same, record.spec)) {
        record.spec = same;
        record.status.label = same.label;
        buildConditioners(record);
        keep.set(record.spec.id, record);
      } else stopFeed(record);
    }
    feeds = next.map((spec) => keep.get(spec.id) || startFeed(spec));
    rebuildLayout();
    statusDirty = true;
    return { feeds: feeds.length, signals: signals.length };
  }

  /**
   * One conditioning step. Returns the frame: per-signal values in table
   * order plus the packed table texture (and the history one when due).
   */
  function tick(dtSec) {
    const ms = now();
    const values = new Float32Array(signals.length);
    const trig = new Uint8Array(signals.length);
    const rawValues = new Float32Array(signals.length).fill(NaN);
    const rows = [];
    for (const record of feeds) {
      if (!record.spec.enabled) continue;
      const shown = record.failover.update(ms);
      if (record.status.state !== 'error' || shown.values) {
        const state = shown.state;
        if (state !== record.status.state || Math.abs(shown.mix - record.status.mix) > 0.05 || shown.warning !== record.status.warning) {
          setStatus(record, { state, mix: Math.round(shown.mix * 100) / 100, warning: shown.warning });
        }
      }
      const rowSignals = [];
      for (const signal of record.signals) {
        const conditioner = record.conditioners.get(signal.field);
        const raw = shown.values?.[signal.field];
        if (Number.isFinite(raw) && raw !== record.lastPushed[signal.field]) {
          record.lastPushed[signal.field] = raw;
          conditioner.push(raw, ms);
        }
        if (record.impulses.has(signal.field)) conditioner.impulse(ms);
        const out = conditioner.tick(dtSec);
        let env = record.trigEnv.get(signal.field) * Math.exp(-dtSec / TRIG_DECAY_SEC);
        if (out.trig) {
          env = 1;
          if (!record.impulses.has(signal.field)) {
            onEvent({ signal: signal.name, kind: 'trigger', value: out.raw, label: '', t: ms });
          }
        }
        record.trigEnv.set(signal.field, env);
        values[signal.index] = out.value;
        trig[signal.index] = out.trig;
        if (out.valid) rawValues[signal.index] = out.raw;
        rowSignals.push({ value: out.value, raw: out.raw, trigEnv: env, valid: out.valid });
      }
      record.impulses.clear();
      if (record.row >= 0) rows.push({ state: record.status.state, signals: rowSignals });
    }
    const table = packTable(rows);
    let historyTexture = null;
    if (ms - lastHistoryMs >= historyEveryMs && signals.length) {
      lastHistoryMs = ms;
      const samples = [];
      for (const row of rows) {
        const code = { live: 1, replay: 0.5, stale: 0.25 }[row.state] || 0;
        for (const s of row.signals) samples.push({ ...s, state: s.valid ? code : 0 });
      }
      history.push(samples);
      historyTexture = history.pack();
    }
    if (statusDirty) {
      statusDirty = false;
      onStatus(status());
    }
    return { t: ms, layoutVersion, values, raw: rawValues, trig, textures: historyTexture ? [table, historyTexture] : [table] };
  }

  function status() {
    return feeds.map((record) => ({ ...record.status, cached: record.cache.size() }));
  }

  /** One poll of a feed spec without keeping it: the panel's "Test" button. */
  async function testFeed(feedSpec) {
    const [spec] = validateFeeds([feedSpec]);
    const connector = getConnector(spec.type);
    if (connector.stub) throw new Error(`${connector.label} is not available yet`);
    const runner = connector.create(spec.config, env);
    if (runner.stream) {
      return await new Promise((resolve, reject) => {
        const timer = setTimer(() => { runner.stop(); reject(new Error('no message within 10 s')); }, 10000);
        runner.start((result) => { clearTimer(timer); runner.stop(); resolve(result); }, () => {});
      });
    }
    return runner.poll();
  }

  function history24(feedId, field, hours) {
    const record = feeds.find((r) => r.spec.id === feedId);
    return record ? record.cache.history(field, hours, now()) : [];
  }

  function stop() {
    for (const record of feeds) stopFeed(record);
    feeds = [];
  }

  async function flush() {
    await Promise.all(feeds.map((record) => record.cache.flush()));
  }

  return {
    pushExternal,
    configure,
    tick,
    status,
    testFeed,
    history: history24,
    stop,
    flush,
    get signals() { return signals; },
    get layoutVersion() { return layoutVersion; },
  };
}

module.exports = { createDataHubEngine, validateFeeds, signalName, MAX_FEEDS, defaultCacheDir: (userData) => nodePath.join(userData, 'datahub-cache') };
