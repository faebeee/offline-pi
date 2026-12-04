import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decode, encode, MalformedPacket, TYPE, type DnsPacket } from './dns-packet';

test('dns: a response survives encode and decode', () => {
  const p: DnsPacket = {
    id: 0,
    response: true,
    questions: [],
    answers: [
      { name: '_outpost._tcp.local', type: TYPE.PTR, ttl: 4500, flush: false, data: 'Base (1234abcd)._outpost._tcp.local' },
      { name: 'Base (1234abcd)._outpost._tcp.local', type: TYPE.SRV, ttl: 120, flush: true, data: { priority: 0, weight: 0, port: 8080, target: 'outpost-1234abcd.local' } },
      { name: 'Base (1234abcd)._outpost._tcp.local', type: TYPE.TXT, ttl: 4500, flush: true, data: ['id=x', 'name=Base Camp'] },
    ],
    additionals: [{ name: 'outpost-1234abcd.local', type: TYPE.A, ttl: 120, flush: true, data: '10.42.0.1' }],
  };
  assert.deepEqual(decode(encode(p)), p);
});

test('dns: a query with the QU bit', () => {
  const q: DnsPacket = { id: 7, response: false, questions: [{ name: '_outpost._tcp.local', type: TYPE.PTR, unicast: true }], answers: [], additionals: [] };
  assert.deepEqual(decode(encode(q)), q);
});

/** A header, then BODY. */
const packet = (counts: [number, number, number, number], body: number[]) =>
  Buffer.from([0, 0, 0x84, 0, 0, counts[0], 0, counts[1], 0, counts[2], 0, counts[3], ...body]);

test('dns: compressed names are read', () => {
  // answer: name "a.local" at 12, then a PTR whose data points back to 12
  const body = [1, 0x61, 5, ...Buffer.from('local'), 0, 0, 12, 0, 1, 0, 0, 0, 10, 0, 2, 0xc0, 12];
  const p = decode(packet([0, 1, 0, 0], body));
  assert.deepEqual(p.answers[0], { name: 'a.local', type: TYPE.PTR, ttl: 10, flush: false, data: 'a.local' });
});

test('dns: hostile packets are refused, not looped on', () => {
  // a name that points to itself
  assert.throws(() => decode(packet([1, 0, 0, 0], [0xc0, 12, 0, 12, 0, 1])), MalformedPacket);
  // a pointer forwards
  assert.throws(() => decode(packet([1, 0, 0, 0], [0xc0, 40, 0, 12, 0, 1])), MalformedPacket);
  // a label longer than the packet
  assert.throws(() => decode(packet([1, 0, 0, 0], [60, 0x61])), MalformedPacket);
  // more questions than there are bytes
  assert.throws(() => decode(packet([3, 0, 0, 0], [0, 0, 12, 0, 1])), MalformedPacket);
  // record data longer than the packet
  assert.throws(() => decode(packet([0, 1, 0, 0], [0, 0, 1, 0, 1, 0, 0, 0, 10, 0, 200, 1, 2])), MalformedPacket);
  // a count past the limit
  assert.throws(() => decode(Buffer.from([0, 0, 0, 0, 0x10, 0, 0, 0, 0, 0, 0, 0])), MalformedPacket);
  // too short for a header
  assert.throws(() => decode(Buffer.from([0, 0, 0])), MalformedPacket);
});

test('dns: unknown record types are read past', () => {
  // an AAAA (16 bytes) then an A record
  const aaaa = [0, 0, 28, 0, 1, 0, 0, 0, 10, 0, 16, ...new Array(16).fill(0)];
  const a = [0, 0, 1, 0, 1, 0, 0, 0, 10, 0, 4, 10, 0, 0, 7];
  const p = decode(packet([0, 2, 0, 0], [...aaaa, ...a]));
  assert.deepEqual(p.answers, [{ name: '', type: TYPE.A, ttl: 10, flush: false, data: '10.0.0.7' }]);
});
