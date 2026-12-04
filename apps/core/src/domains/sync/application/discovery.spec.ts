import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decode, encode, TYPE, type DnsPacket } from '../../../platform/mdns/dns-packet';
import { peerProof } from '../infrastructure/peer-auth';
import { announcement, answer, browseQuery, Browser, FRESH_MS, label, ownNames, SERVICE, SERVICES, type Self } from './discovery';

const A: Self = { id: '11111111-2222-4333-8444-555555555555', name: 'Base Camp', version: '0.8.0', port: 8080 };
const B: Self = { id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', name: 'Hut.2', version: '0.8.0', port: 8443 };

/** Through the wire format, as it would arrive. */
const wire = (p: DnsPacket) => decode(encode(p));

test('discovery: names are unique by id and safe as labels', () => {
  assert.deepEqual(ownNames(A), { instance: `Base Camp (11111111).${SERVICE}`, host: 'outpost-11111111.local' });
  assert.equal(ownNames(B).instance, `Hut-2 (aaaaaaaa).${SERVICE}`);
  assert.equal(label('a\u0000b'), 'a-b');
  assert.ok(Buffer.byteLength(label('ü'.repeat(60))) <= 63);
});

test('discovery: an outpost answers the browse question with everything needed', () => {
  const reply = answer(wire(browseQuery()), A, '10.42.0.1');
  assert.ok(reply);
  const r = wire(reply);
  assert.deepEqual(r.answers.map((x) => x.type), [TYPE.PTR]);
  assert.deepEqual(r.additionals.map((x) => x.type).sort(), [TYPE.A, TYPE.TXT, TYPE.SRV].sort());
  assert.equal(answer(wire({ ...browseQuery(), questions: [{ name: '_http._tcp.local', type: TYPE.PTR }] }), A, '10.42.0.1'), null);
  // a response is never answered
  assert.equal(answer(wire(announcement(B, '10.42.0.5')), A, '10.42.0.1'), null);
});

test('discovery: the service list, the host and known answers', () => {
  const services = answer(wire({ id: 0, response: false, questions: [{ name: SERVICES, type: TYPE.PTR }], answers: [], additionals: [] }), A, '10.0.0.1');
  assert.equal(services?.answers[0].type, TYPE.PTR);
  const host = answer(wire({ id: 0, response: false, questions: [{ name: 'OUTPOST-11111111.local', type: TYPE.A }], answers: [], additionals: [] }), A, '10.0.0.1');
  assert.deepEqual(host?.answers.map((x) => x.data), ['10.0.0.1']);
  // the asker already knows this outpost: no answer
  const known = { ...browseQuery(), answers: [announcement(A, '10.0.0.1').answers[0]] };
  assert.equal(answer(wire(known), A, '10.0.0.1'), null);
});

test('discovery: the browser lists others, not itself, and only private addresses', () => {
  const b = new Browser();
  b.ingest(wire(announcement(B, '10.42.0.5')), '10.42.0.5', 1000);
  b.ingest(wire(announcement(A, '10.42.0.1')), '10.42.0.1', 1000);
  const list = b.list(A.id, 2000);
  assert.deepEqual(list, [{ id: B.id, name: 'Hut.2', version: '0.8.0', port: 8443, addresses: ['10.42.0.5'], lastSeen: 1000 }]);
  // a public address is not offered
  const c = new Browser();
  c.ingest(wire(announcement(B, '8.8.8.8')), '8.8.8.8', 0);
  assert.deepEqual(c.list(A.id, 0), []);
});

test('discovery: goodbye removes, silence ages out, a missing address is asked for', () => {
  const b = new Browser();
  b.ingest(wire(announcement(B, '10.42.0.5')), '10.42.0.5', 0);
  // its SRV and A live 120 s (renewed by every browse, once a minute)
  assert.equal(b.list(A.id, 119_000).length, 1);
  assert.equal(b.list(A.id, 121_000).length, 0);
  // renewed with a known PTR left out: still only as fresh as FRESH_MS
  const p0 = announcement(B, '10.42.0.5');
  b.ingest(wire(p0), '10.42.0.5', 0);
  b.ingest(wire({ ...p0, answers: p0.answers.filter((x) => x.type !== TYPE.PTR) }), '10.42.0.5', FRESH_MS);
  assert.equal(b.list(A.id, FRESH_MS + 1).length, 1);
  b.ingest(wire(announcement(B, '10.42.0.5')), '10.42.0.5', 0);
  b.ingest(wire(announcement(B, '10.42.0.5', 0)), '10.42.0.5', 10);
  assert.equal(b.list(A.id, 20).length, 0);
  // PTR, SRV and TXT without the A record: the sender's address stands in, the host is asked for
  const p = announcement(B, '10.42.0.5');
  const c = new Browser();
  c.ingest(wire({ ...p, answers: p.answers.filter((x) => x.type !== TYPE.A) }), '192.168.1.9', 0);
  assert.deepEqual(c.missingHosts(0), ['outpost-aaaaaaaa.local']);
  assert.deepEqual(c.list(A.id, 0)[0].addresses, ['192.168.1.9']);
});

test('discovery: entries without a valid id are ignored and the table is bounded', () => {
  const b = new Browser(2);
  for (let i = 0; i < 5; i++) {
    const id = `${String(i).repeat(8)}-bbbb-4ccc-8ddd-eeeeeeeeeeee`;
    b.ingest(wire(announcement({ ...B, id, name: `n${i}` }, '10.42.0.5')), '10.42.0.5', 0);
  }
  assert.equal(b.list(A.id, 0).length, 2);
  const bad = new Browser();
  bad.ingest(wire(announcement({ ...B, id: 'not-a-uuid' }, '10.42.0.5')), '10.42.0.5', 0);
  assert.deepEqual(bad.list(A.id, 0), []);
});

test('discovery: the proof is bound to the challenge and to the address answered on', () => {
  const secret = Buffer.alloc(32, 7);
  const c = 'ab'.repeat(32);
  assert.equal(peerProof(secret, c, '::ffff:10.42.0.5'), peerProof(secret, c, '10.42.0.5'));
  assert.notEqual(peerProof(secret, c, '10.42.0.5'), peerProof(secret, c, '10.42.0.6'));
  assert.notEqual(peerProof(secret, c, '10.42.0.5'), peerProof(secret, 'cd'.repeat(32), '10.42.0.5'));
  assert.notEqual(peerProof(secret, c, '10.42.0.5'), peerProof(Buffer.alloc(32, 8), c, '10.42.0.5'));
});
