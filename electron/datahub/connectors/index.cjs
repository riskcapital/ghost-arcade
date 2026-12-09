'use strict';

// Connector registry. A connector is `{ type, label, fields | fieldsFor,
// defaults, create(config, env) }`; create() returns either a poller
// (`{ intervalMs, poll() -> { values, events? } }`) or a stream
// (`{ stream: true, start(emit, report), stop() }`). Stubs declare their
// fields so feeds, signals and the panel can be laid out before they work.

const astro = require('./astro.cjs');
const environment = require('./environment.cjs');
const generic = require('./generic.cjs');
const mqtt = require('./mqtt.cjs');
const earth = require('./earth.cjs');
const script = require('./script.cjs');

function stub(type, label, fields, why) {
  return {
    type,
    label,
    stub: true,
    fields,
    defaults: {},
    create() {
      throw new Error(`${label} is not available yet (${why})`);
    },
  };
}

const STUBS = [
  stub('crowd:text', 'Crowd text (QR)', [
    { key: 'queueLength', unit: '', domain: [0, 50] },
    { key: 'rate', unit: '/min', domain: [0, 30] },
  ], 'planned: phone-server QR submissions + moderation queue'),
  stub('bio:osc-ble', 'Heart rate / EEG (OSC, BLE)', [
    { key: 'heartRate', unit: 'bpm', domain: [40, 180] },
    { key: 'hrv', unit: 'ms', domain: [0, 200] },
    { key: 'alpha', unit: '', domain: [0, 1] },
  ], 'planned: OSC input + BLE heart-rate profile'),
];

const CONNECTORS = new Map(
  [astro.connector, ...environment.connectors, ...earth.connectors, ...generic.connectors, mqtt.connector, script.connector, ...STUBS]
    .map((connector) => [connector.type, connector]),
);

function getConnector(type) {
  return CONNECTORS.get(type) || null;
}

/** Fields a feed of this connector publishes, given its config. */
function fieldsFor(connector, config) {
  if (!connector) return [];
  const fields = connector.dynamicFields ? connector.fieldsFor(config || {}) : connector.fields;
  return fields.slice(0, 64);
}

/** Plain descriptions for the panel's "Add feed" list. */
function describeConnectors() {
  // Planned connectors stay registered (old configs still load and say why)
  // but are not offered until they work.
  return [...CONNECTORS.values()].filter((connector) => !connector.stub).map((connector) => ({
    type: connector.type,
    label: connector.label,
    stub: !!connector.stub,
    offline: !!connector.offline,
    dynamicFields: !!connector.dynamicFields,
    fields: connector.dynamicFields ? [] : connector.fields,
    defaults: connector.defaults,
  }));
}

module.exports = { getConnector, fieldsFor, describeConnectors, CONNECTORS };
