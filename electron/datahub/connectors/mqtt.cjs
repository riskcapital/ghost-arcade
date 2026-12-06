'use strict';

// mqtt:client — a small subscribe-only MQTT 3.1.1 client on Node's net/tls,
// enough for museum sensor boards (ESP32/Arduino), building systems and
// energy meters that publish numbers or small JSON documents. QoS 0 only
// (the conditioner smooths and the cache covers gaps); no publish, no
// retained-message handling beyond reading it like any other message.

const net = require('net');
const tls = require('tls');
const { compileSelector, num } = require('./shared.cjs');
const { reconnecting } = require('./generic.cjs');

const MAX_PACKET = 256 * 1024;

function encodeLength(length) {
  const bytes = [];
  do {
    let byte = length % 128;
    length = Math.floor(length / 128);
    if (length > 0) byte |= 0x80;
    bytes.push(byte);
  } while (length > 0);
  return Buffer.from(bytes);
}

function encodeString(text) {
  const body = Buffer.from(String(text), 'utf8');
  const head = Buffer.alloc(2);
  head.writeUInt16BE(body.length, 0);
  return Buffer.concat([head, body]);
}

function packet(type, body) {
  return Buffer.concat([Buffer.from([type]), encodeLength(body.length), body]);
}

function connectPacket({ clientId, username, password, keepalive }) {
  let flags = 0x02; // clean session
  const payload = [encodeString(clientId)];
  if (username) { flags |= 0x80; payload.push(encodeString(username)); }
  if (username && password) { flags |= 0x40; payload.push(encodeString(password)); }
  const keep = Buffer.alloc(2);
  keep.writeUInt16BE(keepalive, 0);
  return packet(0x10, Buffer.concat([encodeString('MQTT'), Buffer.from([0x04, flags]), keep, ...payload]));
}

function subscribePacket(packetId, filters) {
  const id = Buffer.alloc(2);
  id.writeUInt16BE(packetId, 0);
  return packet(0x82, Buffer.concat([id, ...filters.map((filter) => Buffer.concat([encodeString(filter), Buffer.from([0])]))]));
}

/**
 * Incremental packet splitter: feed it bytes, get `{ type, flags, body }`
 * packets back. Throws on a packet larger than MAX_PACKET.
 */
function createPacketReader(onPacket) {
  let buffer = Buffer.alloc(0);
  return (chunk) => {
    buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;
    for (;;) {
      if (buffer.length < 2) return;
      let length = 0;
      let multiplier = 1;
      let offset = 1;
      let byte;
      do {
        if (offset >= buffer.length) return;
        byte = buffer[offset++];
        length += (byte & 0x7f) * multiplier;
        multiplier *= 128;
        if (multiplier > 128 ** 4) throw new Error('malformed MQTT length');
      } while (byte & 0x80);
      if (length > MAX_PACKET) throw new Error('MQTT packet too large');
      if (buffer.length < offset + length) return;
      const first = buffer[0];
      const body = buffer.subarray(offset, offset + length);
      buffer = buffer.subarray(offset + length);
      onPacket({ type: first >> 4, flags: first & 0x0f, body });
    }
  };
}

/** Topic and payload of a PUBLISH body (QoS from the fixed-header flags). */
function parsePublish(flags, body) {
  const topicLength = body.readUInt16BE(0);
  const topic = body.subarray(2, 2 + topicLength).toString('utf8');
  const qos = (flags >> 1) & 0x03;
  const start = 2 + topicLength + (qos > 0 ? 2 : 0);
  const packetId = qos > 0 ? body.readUInt16BE(2 + topicLength) : 0;
  return { topic, qos, packetId, payload: body.subarray(start) };
}

/** MQTT wildcard match: `+` one level, `#` the rest. */
function topicMatches(filter, topic) {
  const f = filter.split('/');
  const t = topic.split('/');
  for (let i = 0; i < f.length; i++) {
    if (f[i] === '#') return true;
    if (i >= t.length) return false;
    if (f[i] !== '+' && f[i] !== t[i]) return false;
  }
  return f.length === t.length;
}

/** A number from a payload: plain text, or JSON read with an optional selector. */
function payloadValue(payload, select) {
  const text = payload.toString('utf8').trim();
  if (!select) {
    const direct = num(text);
    if (direct !== undefined) return direct;
  }
  try {
    const document = JSON.parse(text);
    return select ? select(document) : num(document);
  } catch {
    return undefined;
  }
}

const mqtt = {
  type: 'mqtt:client',
  label: 'MQTT sensors',
  dynamicFields: true,
  // fields: { co2: { topic: 'museum/room1/co2' }, temp: { topic: 'museum/+/env', selector: '$.t' } }
  defaults: { url: 'mqtt://localhost:1883', username: '', password: '', fields: {} },
  fieldsFor(config) {
    return Object.keys(config?.fields || {}).map((key) => ({
      key,
      unit: config?.units?.[key] || '',
      domain: Array.isArray(config?.domains?.[key]) ? config.domains[key] : null,
    }));
  },
  create(config, env = {}) {
    let url;
    try { url = new URL(String(config.url || '')); } catch { throw new Error('MQTT needs a broker URL like mqtt://host:1883'); }
    if (url.protocol !== 'mqtt:' && url.protocol !== 'mqtts:') throw new Error('MQTT URLs start with mqtt:// or mqtts://');
    const secure = url.protocol === 'mqtts:';
    const port = Number(url.port) || (secure ? 8883 : 1883);
    const routes = Object.entries(config.fields || {}).map(([field, spec]) => {
      if (!/^[A-Za-z_][\w]{0,31}$/.test(field)) throw new Error(`field name "${field}" must be a short identifier`);
      const topic = typeof spec === 'string' ? spec : spec?.topic;
      if (!topic || topic.length > 256) throw new Error(`field ${field} needs a topic`);
      return { field, topic, select: spec?.selector ? compileSelector(spec.selector) : null };
    });
    if (!routes.length) throw new Error('add at least one field with a topic');
    const filters = [...new Set(routes.map((route) => route.topic))];
    const keepalive = 30;
    const connectImpl = env.connect || ((options) => (secure ? tls.connect({ ...options, servername: url.hostname }) : net.connect(options)));
    let loop = null;
    return {
      stream: true,
      start(emit, report) {
        loop = reconnecting(env, (onClose) => {
          const socket = connectImpl({ host: url.hostname, port });
          let ping = null;
          let closed = false;
          const close = (reason) => {
            if (closed) return;
            closed = true;
            clearInterval(ping);
            socket.destroy();
            onClose(reason);
          };
          const read = createPacketReader(({ type, flags, body }) => {
            if (type === 2) { // CONNACK
              if (body[1] !== 0) { close(`broker refused the connection (code ${body[1]})`); return; }
              socket.write(subscribePacket(1, filters));
              ping = setInterval(() => socket.write(Buffer.from([0xc0, 0x00])), keepalive * 750);
            } else if (type === 3) { // PUBLISH
              const message = parsePublish(flags, body);
              if (message.qos === 1) {
                const ack = Buffer.alloc(2);
                ack.writeUInt16BE(message.packetId, 0);
                socket.write(packet(0x40, ack));
              }
              const values = {};
              for (const route of routes) {
                if (!topicMatches(route.topic, message.topic)) continue;
                const value = payloadValue(message.payload, route.select);
                if (value !== undefined) values[route.field] = value;
              }
              if (Object.keys(values).length) emit({ values });
            }
          });
          socket.on(secure ? 'secureConnect' : 'connect', () => socket.write(connectPacket({
            clientId: `ghost-arcade-${Math.random().toString(16).slice(2, 10)}`,
            username: decodeURIComponent(url.username || config.username || ''),
            password: decodeURIComponent(url.password || config.password || ''),
            keepalive,
          })));
          socket.on('data', (chunk) => {
            try { read(chunk); } catch (err) { close(err.message); }
          });
          socket.on('error', (err) => close(err.message));
          socket.on('close', () => close(''));
          return () => close('stopped');
        }, report);
        loop.start();
      },
      stop() { loop?.stop(); },
    };
  },
};

module.exports = {
  connector: mqtt,
  connectPacket,
  subscribePacket,
  createPacketReader,
  parsePublish,
  topicMatches,
  encodeLength,
  packet,
};
