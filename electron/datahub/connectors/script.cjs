'use strict';

// script:js — the person's own JavaScript turns data into numbers.
//
// The code runs in a sandboxed hidden page in the main process
// (electron/datahub/script-host.cjs): no network, no eval, no storage, a
// watchdog. It gets an input ({ json, signals, time }) and returns
// { field: number }. This connector is the worker's end: a stream whose
// values are pushed in (engine.pushExternal) as the page answers.

const { FeedError } = require('./shared.cjs');

const MAX_CODE = 64 * 1024;

/** A field is a name, optionally `= min, max` (its range for the 0..1 value). */
function declaredFields(config) {
  return Object.entries(config?.fields || {}).slice(0, 32).map(([key, spec]) => {
    const parts = String(spec ?? '').split(',').map((x) => Number(x.trim()));
    const ranged = parts.length === 2 && parts.every(Number.isFinite) && parts[0] !== parts[1];
    return { key, unit: config?.units?.[key] || '', domain: Array.isArray(config?.domains?.[key]) ? config.domains[key] : ranged ? parts : null };
  });
}

/** Only finite numbers for declared fields reach the engine. */
function cleanValues(values, fields) {
  const out = {};
  if (!values || typeof values !== 'object') return out;
  for (const { key } of fields) {
    const v = Number(values[key]);
    if (Number.isFinite(v)) out[key] = v;
  }
  return out;
}

const script = {
  type: 'script:js',
  label: 'Your script (JavaScript)',
  dynamicFields: true,
  fieldsFor: declaredFields,
  defaults: {
    url: '',
    code: [
      '// Turn data into numbers. `input.json` is the URL\'s reply (if you set one),',
      '// `input.signals` every DataHub value by name, `input.time` seconds.',
      '// Return one number per field you list below. `state` keeps between calls.',
      'function update(input, state) {',
      '  state.t = (state.t || 0) + 1;',
      '  return { wave: Math.sin(state.t / 10) * 0.5 + 0.5 };',
      '}',
    ].join('\n'),
    fields: { wave: '0, 1' },
    intervalMs: 2000,
  },
  create(config, env = {}) {
    if (typeof config.code !== 'string' || !config.code.trim()) throw new FeedError('Write a script with an update(input, state) function');
    if (config.code.length > MAX_CODE) throw new FeedError('Scripts are limited to 64 KB');
    const fields = declaredFields(config);
    if (!fields.length) throw new FeedError('List at least one field the script returns');
    const id = String(env.feedId || '');
    return {
      stream: true,
      start(emit, report) {
        env.external?.set(id, (values, error) => {
          if (error) {
            report(new FeedError(error));
            return;
          }
          const clean = cleanValues(values, fields);
          if (Object.keys(clean).length) emit({ values: clean });
        });
      },
      stop() {
        env.external?.delete(id);
      },
    };
  },
};

module.exports = { connector: script, cleanValues, declaredFields, MAX_CODE };
