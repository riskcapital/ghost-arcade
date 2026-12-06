import { afterEach, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import net from 'node:net';

const require = createRequire(import.meta.url);
const mqtt = require('../../../electron/datahub/connectors/mqtt.cjs');

const servers: net.Server[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise((r) => server.close(r));
});

function publish(topic: string, payload: string, qos = 0, id = 7) {
  const t = Buffer.from(topic);
  const head = Buffer.alloc(2);
  head.writeUInt16BE(t.length);
  const pid = Buffer.alloc(2);
  pid.writeUInt16BE(id);
  const body = Buffer.concat([head, t, ...(qos ? [pid] : []), Buffer.from(payload)]);
  return mqtt.packet(0x30 | (qos << 1), body);
}

/** Smallest broker that checks the client's CONNECT/SUBSCRIBE and pushes PUBLISHes. */
async function fakeBroker(onSubscribe: (socket: net.Socket, filters: string[]) => void) {
  const seen: any = { connect: null, acks: [] as number[] };
  const server = net.createServer((socket) => {
    const read = mqtt.createPacketReader(({ type, body }: any) => {
      if (type === 1) {
        seen.connect = { protocol: body.subarray(2, 6).toString(), level: body[6], flags: body[7], keepalive: body.readUInt16BE(8) };
        socket.write(Buffer.from([0x20, 0x02, 0x00, 0x00]));
      } else if (type === 8) {
        const filters: string[] = [];
        let at = 2;
        while (at < body.length) {
          const len = body.readUInt16BE(at);
          filters.push(body.subarray(at + 2, at + 2 + len).toString());
          at += 2 + len + 1;
        }
        socket.write(Buffer.from([0x90, 0x03, body[0], body[1], 0x00]));
        onSubscribe(socket, filters);
      } else if (type === 4) {
        seen.acks.push(body.readUInt16BE(0));
      }
    });
    socket.on('data', read);
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  return { port: (server.address() as net.AddressInfo).port, seen };
}

describe('mqtt 3.1.1 subscribe-only client', () => {
  it('encodes remaining lengths and matches wildcards', () => {
    expect([...mqtt.encodeLength(0)]).toEqual([0]);
    expect([...mqtt.encodeLength(127)]).toEqual([127]);
    expect([...mqtt.encodeLength(128)]).toEqual([0x80, 0x01]);
    expect([...mqtt.encodeLength(16384)]).toEqual([0x80, 0x80, 0x01]);
    expect(mqtt.topicMatches('museum/+/co2', 'museum/hall/co2')).toBe(true);
    expect(mqtt.topicMatches('museum/#', 'museum/hall/env/t')).toBe(true);
    expect(mqtt.topicMatches('museum/+', 'museum/hall/co2')).toBe(false);
    expect(mqtt.topicMatches('a/b', 'a/b/c')).toBe(false);
  });

  it('splits packets across chunk boundaries and refuses oversized ones', () => {
    const got: any[] = [];
    const read = mqtt.createPacketReader((p: any) => got.push(p.type));
    const two = Buffer.concat([publish('a', '1'), publish('b', '2')]);
    read(two.subarray(0, 3));
    read(two.subarray(3, 9));
    read(two.subarray(9));
    expect(got).toEqual([3, 3]);
    expect(() => mqtt.createPacketReader(() => {})(Buffer.from([0x30, 0xff, 0xff, 0x7f]))).toThrow(/too large/);
  });

  it('connects, subscribes, reads numbers and JSON, and acks QoS 1', async () => {
    const broker = await fakeBroker((socket, filters) => {
      expect(filters.sort()).toEqual(['museum/+/env', 'museum/hall/co2']);
      socket.write(Buffer.concat([
        publish('museum/hall/co2', '612'),
        publish('museum/lobby/env', '{"t": 21.5}', 1, 42),
        publish('other/topic', '99'),
      ]));
    });
    const feed = mqtt.connector.create({
      url: `mqtt://user:pa%24s@127.0.0.1:${broker.port}`,
      fields: { co2: 'museum/hall/co2', temp: { topic: 'museum/+/env', selector: '$.t' } },
    }, {});
    const values: Record<string, number> = {};
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('no data')), 3000);
      feed.start((r: any) => {
        Object.assign(values, r.values);
        if (values.co2 !== undefined && values.temp !== undefined) { clearTimeout(timer); resolve(); }
      }, () => {});
    });
    feed.stop();
    expect(values).toEqual({ co2: 612, temp: 21.5 });
    expect(broker.seen.connect).toMatchObject({ protocol: 'MQTT', level: 4, keepalive: 30 });
    expect(broker.seen.connect.flags & 0xc2).toBe(0xc2); // user + password + clean session
    await new Promise((r) => setTimeout(r, 20));
    expect(broker.seen.acks).toEqual([42]);
  });

  it('refuses bad settings', () => {
    expect(() => mqtt.connector.create({ url: 'http://x', fields: { a: 't' } })).toThrow();
    expect(() => mqtt.connector.create({ url: 'mqtt://x', fields: {} })).toThrow();
  });
});
