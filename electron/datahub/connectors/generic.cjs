'use strict';

// Generic connectors: any JSON REST/GraphQL endpoint, WebSocket and SSE
// streams, and a watched CSV/JSON file. Fields come from JSONPath-lite
// selectors (see shared.cjs) the operator writes per feed.

const fs = require('fs');
const nodePath = require('path');
const {
  FeedError, checkUrl, fetchJson, num, compileSelectors, expandEnv, intervalMs,
} = require('./shared.cjs');

const MAX_HEADERS = 16;

function cleanHeaders(headers, env) {
  const out = {};
  const entries = Object.entries(headers && typeof headers === 'object' ? headers : {});
  if (entries.length > MAX_HEADERS) throw new Error(`at most ${MAX_HEADERS} headers`);
  for (const [name, value] of entries) {
    if (!/^[A-Za-z0-9-]{1,64}$/.test(name)) throw new Error(`bad header name "${name}"`);
    if (/^(host|content-length|connection|cookie)$/i.test(name)) throw new Error(`header "${name}" cannot be set`);
    out[name] = expandEnv(value, env.processEnv || process.env).slice(0, 4096);
  }
  return out;
}

/** Fields the operator declared, with optional domains: `{ key, domain }`. */
function declaredFields(config) {
  return Object.keys(config?.fields || {}).map((key) => ({
    key,
    unit: config?.units?.[key] || '',
    domain: Array.isArray(config?.domains?.[key]) ? config.domains[key] : null,
  }));
}

// --- http:json ---------------------------------------------------------------

const httpJson = {
  type: 'http:json',
  label: 'HTTP JSON',
  dynamicFields: true,
  defaults: { url: '', method: 'GET', headers: {}, fields: {}, intervalMs: 60000 },
  fieldsFor: declaredFields,
  create(config, env = {}) {
    const url = checkUrl(config.url);
    const method = String(config.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'POST') throw new Error('method must be GET or POST');
    const headers = cleanHeaders(config.headers, env);
    const select = compileSelectors(config.fields);
    // A GraphQL query rides as a POST body: { query, variables }.
    const body = method === 'POST'
      ? (config.graphql ? { query: String(config.graphql), variables: config.variables || {} } : config.body)
      : undefined;
    if (method === 'POST' && !headers['content-type'] && !headers['Content-Type']) headers['content-type'] = 'application/json';
    return {
      intervalMs: intervalMs(config, 60000, 2000),
      async poll() {
        const document = await fetchJson(env, url, { headers, method, body, timeoutMs: Math.min(30000, Number(config.timeoutMs) || 10000) });
        const values = select(document);
        if (!Object.keys(values).length) throw new FeedError('no selector matched a number');
        return { values };
      },
    };
  },
};

// --- Streams -----------------------------------------------------------------

/**
 * Shared reconnect loop for socket-like streams. `open(onMessage, onClose)`
 * returns a closer. Backs off 1 s, 2 s, 4 s ... 60 s while the far end is
 * down; a healthy minute resets the backoff.
 */
function reconnecting(env, open, report) {
  const setT = env.setTimeout || setTimeout;
  const clearT = env.clearTimeout || clearTimeout;
  let closer = null;
  let timer = null;
  let stopped = false;
  let delay = 1000;
  let openedAt = 0;
  const now = env.now || Date.now;
  const connect = () => {
    if (stopped) return;
    openedAt = now();
    try {
      closer = open((reason) => {
        closer = null;
        if (stopped) return;
        if (now() - openedAt > 60000) delay = 1000;
        report(new FeedError(`stream closed${reason ? `: ${reason}` : ''}; retrying in ${Math.round(delay / 1000)} s`));
        timer = setT(connect, delay);
        delay = Math.min(60000, delay * 2);
      });
    } catch (err) {
      report(err);
      timer = setT(connect, delay);
      delay = Math.min(60000, delay * 2);
    }
  };
  return {
    start: connect,
    stop() {
      stopped = true;
      if (timer) clearT(timer);
      try { closer?.(); } catch { /* already closed */ }
    },
  };
}

/**
 * Parses one text message as JSON and runs the selectors; ignores the rest.
 * Sub-second streams are thinned to one update per `throttleMs` (the
 * conditioner smooths anyway): the first message goes out at once, later
 * ones inside the window merge and go out when it closes.
 */
function messageHandler(select, emit, throttleMs, env) {
  const now = env.now || Date.now;
  const setT = env.setTimeout || setTimeout;
  let last = -Infinity;
  let pending = null;
  let timer = null;
  const flush = () => {
    timer = null;
    if (!pending) return;
    last = now();
    const values = pending;
    pending = null;
    emit({ values });
  };
  return (text) => {
    if (typeof text !== 'string' || text.length > 1024 * 1024) return;
    let document;
    try { document = JSON.parse(text); } catch { return; }
    const values = select(document);
    if (!Object.keys(values).length) return;
    pending = { ...(pending || {}), ...values };
    const wait = throttleMs - (now() - last);
    if (wait <= 0) flush();
    else if (!timer) timer = setT(flush, wait);
  };
}

const wsStream = {
  type: 'ws:stream',
  label: 'WebSocket stream',
  dynamicFields: true,
  defaults: { url: '', subscribe: '', fields: {}, throttleMs: 50 },
  fieldsFor: declaredFields,
  create(config, env = {}) {
    const url = checkUrl(config.url, ['ws:', 'wss:']);
    const select = compileSelectors(config.fields);
    const Socket = env.WebSocket || globalThis.WebSocket;
    if (!Socket) throw new Error('WebSocket is not available in this runtime');
    const throttleMs = Math.max(16, Number(config.throttleMs) || 50);
    let loop = null;
    return {
      stream: true,
      start(emit, report) {
        const onMessage = messageHandler(select, emit, throttleMs, env);
        loop = reconnecting(env, (onClose) => {
          const socket = new Socket(String(url));
          socket.onopen = () => {
            if (config.subscribe) socket.send(typeof config.subscribe === 'string' ? config.subscribe : JSON.stringify(config.subscribe));
          };
          socket.onmessage = (event) => onMessage(typeof event.data === 'string' ? event.data : String(event.data));
          socket.onerror = () => {};
          socket.onclose = (event) => onClose(event?.reason || (event?.code ? `code ${event.code}` : ''));
          return () => socket.close();
        }, report);
        loop.start();
      },
      stop() { loop?.stop(); },
    };
  },
};

/** Splits an SSE byte stream into `data:` payloads (one per event). */
function createSseParser(onData) {
  let buffer = '';
  let data = [];
  return (chunk) => {
    buffer += chunk;
    if (buffer.length > 4 * 1024 * 1024) buffer = '';
    let index;
    while ((index = buffer.search(/\r?\n/)) >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + (buffer[index] === '\r' ? 2 : 1));
      if (line === '') {
        if (data.length) onData(data.join('\n'));
        data = [];
      } else if (line.startsWith('data:')) {
        data.push(line.slice(5).replace(/^ /, ''));
      }
    }
  };
}

const sseStream = {
  type: 'sse:stream',
  label: 'Server-sent events',
  dynamicFields: true,
  defaults: { url: '', headers: {}, fields: {}, throttleMs: 50 },
  fieldsFor: declaredFields,
  create(config, env = {}) {
    const url = checkUrl(config.url);
    const headers = cleanHeaders(config.headers, env);
    const select = compileSelectors(config.fields);
    const doFetch = env.fetch || globalThis.fetch;
    const throttleMs = Math.max(16, Number(config.throttleMs) || 50);
    let loop = null;
    return {
      stream: true,
      start(emit, report) {
        const onMessage = messageHandler(select, emit, throttleMs, env);
        loop = reconnecting(env, (onClose) => {
          const controller = new AbortController();
          (async () => {
            try {
              const response = await doFetch(String(url), { headers: { accept: 'text/event-stream', ...headers }, signal: controller.signal });
              if (!response.ok || !response.body) throw new FeedError(`HTTP ${response.status}`);
              const parse = createSseParser(onMessage);
              const decoder = new TextDecoder();
              for await (const chunk of response.body) parse(decoder.decode(chunk, { stream: true }));
              onClose('ended');
            } catch (err) {
              if (!controller.signal.aborted) onClose(err?.message || 'error');
            }
          })();
          return () => controller.abort();
        }, report);
        loop.start();
      },
      stop() { loop?.stop(); },
    };
  },
};

// --- file:watch --------------------------------------------------------------

/** Splits one CSV line, honouring double quotes. */
function splitCsvLine(line, delimiter = ',') {
  const out = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { field += '"'; i++; } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delimiter) { out.push(field); field = ''; } else field += ch;
  }
  out.push(field);
  return out.map((value) => value.trim());
}

/**
 * Numbers from a CSV with a header row: the last data row (or `row`, counted
 * from 0; negative from the end), each numeric column under its header name.
 */
function parseCsvValues(text, { row = -1, delimiter } = {}) {
  const lines = String(text).split(/\r?\n/).filter((line) => line.trim() !== '');
  if (lines.length < 2) return {};
  const sep = delimiter || (lines[0].includes(';') && !lines[0].includes(',') ? ';' : lines[0].includes('\t') ? '\t' : ',');
  const header = splitCsvLine(lines[0], sep);
  const data = lines.slice(1);
  const index = row < 0 ? data.length + row : row;
  const cells = data[index] ? splitCsvLine(data[index], sep) : [];
  const values = {};
  header.forEach((name, column) => {
    const key = name.replace(/[^\w]/g, '_').replace(/^(\d)/, '_$1').slice(0, 32);
    const value = num(cells[column]);
    if (key && value !== undefined) values[key] = value;
  });
  return values;
}

const fileWatch = {
  type: 'file:watch',
  label: 'Watched file (CSV/JSON)',
  dynamicFields: true,
  defaults: { path: '', format: 'auto', fields: {}, row: -1, pollMs: 2000 },
  fieldsFor: declaredFields,
  create(config, env = {}) {
    const file = String(config.path || '');
    if (!file || !nodePath.isAbsolute(file)) throw new Error('file:watch needs an absolute path (pick the file)');
    const ext = nodePath.extname(file).toLowerCase();
    const format = config.format && config.format !== 'auto' ? config.format : (ext === '.json' ? 'json' : 'csv');
    if (format !== 'csv' && format !== 'json') throw new Error('format must be csv or json');
    const select = format === 'json' ? compileSelectors(config.fields) : null;
    const wanted = Object.keys(config.fields || {});
    const fsApi = env.fs || fs;
    const pollMs = Math.max(500, Number(config.pollMs) || 2000);
    let lastStamp = '';
    const read = async () => {
      const stat = await fsApi.promises.stat(file);
      if (stat.size > 16 * 1024 * 1024) throw new FeedError('file is larger than 16 MB');
      const stamp = `${stat.mtimeMs}:${stat.size}`;
      if (stamp === lastStamp) return null;
      lastStamp = stamp;
      const text = await fsApi.promises.readFile(file, 'utf8');
      if (format === 'json') {
        let document;
        try { document = JSON.parse(text); } catch { throw new FeedError('file is not valid JSON (yet)'); }
        return select(document);
      }
      const all = parseCsvValues(text, { row: Number.isInteger(config.row) ? config.row : -1, delimiter: config.delimiter });
      if (!wanted.length) return all;
      return Object.fromEntries(wanted.filter((key) => all[key] !== undefined).map((key) => [key, all[key]]));
    };
    // Polled stat rather than fs.watch: works the same on network shares and
    // with editors that replace the file, and costs one stat per interval.
    let held = null;
    return {
      intervalMs: pollMs,
      async poll() {
        const values = await read();
        if (values) held = values;
        if (!held || !Object.keys(held).length) throw new FeedError('no numeric fields found in the file');
        return { values: held, unchanged: !values };
      },
    };
  },
};

module.exports = {
  connectors: [httpJson, wsStream, sseStream, fileWatch],
  parseCsvValues,
  splitCsvLine,
  createSseParser,
  messageHandler,
  reconnecting,
};
