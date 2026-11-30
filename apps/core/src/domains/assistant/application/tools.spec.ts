import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { SessionUser } from '../../../platform/auth/auth.service';
import { HybridClock } from '../../../platform/instance/hlc';
import type { InstanceService } from '../../../platform/instance/instance.service';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'tools-'));
/* eslint-disable @typescript-eslint/no-require-imports */
const { ToolRegistry, str } = require('./tools') as typeof import('./tools');
const { textToolCalls } = require('./chat.service') as typeof import('./chat.service');
const { NotesStore } = require('../../notes/infrastructure/notes.store') as typeof import('../../notes/infrastructure/notes.store');
const { BoardStore } = require('../../board/infrastructure/board.store') as typeof import('../../board/infrastructure/board.store');
const { SuppliesStore } = require('../../supplies/infrastructure/supplies.store') as typeof import('../../supplies/infrastructure/supplies.store');
const { MissionsStore } = require('../../missions/infrastructure/missions.store') as typeof import('../../missions/infrastructure/missions.store');

const A = '00000000-0000-4000-8000-00000000000a';
const clock = new HybridClock(A, () => Date.now());
const instance = { id: A, name: 'Base', now: () => clock.now(), receive: (h: string) => clock.receive(h) } as unknown as InstanceService;
const user: SessionUser = { id: 'u', username: 'kim', role: 'user' };

function setup() {
  const notes = new NotesStore(instance);
  const board = new BoardStore(instance);
  const supplies = new SuppliesStore();
  const missions = new MissionsStore(instance);
  return { notes, board, supplies, missions, reg: new ToolRegistry(notes, board, supplies, missions) };
}

test('tool calls written as text are read (fences, tags, several, confused arguments)', () => {
  assert.deepEqual(textToolCalls('{"name": "search_notes", "arguments": {"query": "water"}}'), [{ function: { name: 'search_notes', arguments: { query: 'water' } } }]);
  assert.equal(textToolCalls('```json\n{"name":"supplies","arguments":{}}\n```')[0]?.function.name, 'supplies');
  assert.equal(textToolCalls('<tool_call>{"name":"board_posts","arguments":{}}</tool_call>').length, 1);
  assert.equal(textToolCalls('{"name":"a","arguments":{}}\n{"name":"b","arguments":{}}').length, 2);
  assert.deepEqual(textToolCalls('{"answer": 42}'), []);
  assert.deepEqual(textToolCalls('Boil the water for a minute.'), []);
  // what qwen2.5-coder sent: the schema instead of the value
  assert.equal(str({ query: { type: 'string', description: 'water filters' } }, 'query'), 'water filters');
});

test('read tools answer from the data, as the person', async () => {
  const { notes, supplies, reg } = setup();
  await notes.create({ title: 'Water filter how-to', content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hang the bag up.' }] }] } }, user);
  await notes.create({ title: 'Contacts' }, user);
  await supplies.create({ name: 'Water', category: 'water', quantity: 12, unit: 'L' });
  const t = reg.tools;
  assert.equal(t.search_notes!.kind, 'read');
  const found = await (t.search_notes as { run: Function }).run({ query: 'water filters' }, user);
  assert.equal(found.summary, '1 note found');
  const id = found.result[0].id;
  const read = await (t.read_note as { run: Function }).run({ id }, user);
  assert.match(read.result.text, /Hang the bag up/);
  const s = await (t.supplies as { run: Function }).run({}, user);
  assert.equal(s.result.summary.waterLitres, 12);
  await assert.rejects((t.read_note as { run: Function }).run({ id: 'nope' }, user), /Search the notes/);
  // a title works too (small models skip the search)
  const byTitle = await (t.read_note as { run: Function }).run({ title: 'water filter' }, user);
  assert.equal(byTitle.result.title, 'Water filter how-to');
  const byAnything = await (t.read_note as { run: Function }).run({ query: 'water filter' }, user);
  assert.equal(byAnything.result.title, 'Water filter how-to');
  // no usable arguments at all: the note closest to the question
  const byQuestion = await (t.read_note as { run: Function }).run({}, user, 'What do my notes say about the water filter?');
  assert.equal(byQuestion.result.title, 'Water filter how-to');
});

test('write tools only describe the change until it runs, with the API\'s checks', async () => {
  const { board, supplies, missions, reg } = setup();
  const t = reg.tools as Record<string, { plan: Function }>;
  const plan = await t.add_supply_item!.plan({ name: 'Water filter', quantity: '2', category: 'water' }, user);
  assert.equal(plan.label, 'Add to supplies: Water filter, 2 pcs');
  assert.equal(supplies.items().length, 0, 'nothing happens before the person confirms');
  const r = await plan.run(user);
  assert.equal(r.path, '/supplies');
  assert.equal(supplies.items()[0]!.name, 'Water filter');
  // validation like the API: a board post needs a known kind and a title
  await assert.rejects(t.add_board_post!.plan({ kind: 'rumour', title: 'x' }, user));
  await assert.rejects(t.add_board_post!.plan({ kind: 'need', title: '' }, user));
  const post = await t.add_board_post!.plan({ kind: 'need', title: 'Batteries AA' }, user);
  await post.run(user);
  assert.equal(board.list()[0]!.title, 'Batteries AA');
  // a mission, then items added to it
  const m = await t.create_mission!.plan({ title: 'Supply run', start: '2026-12-02T07:00' }, user);
  await m.run(user);
  const mid = missions.list()[0]!.id;
  const add = await t.add_mission_items!.plan({ id: mid, checklist: [{ text: 'Trailer', group: 'gear' }], timetable: [{ at: '2026-12-02T07:00', title: 'Leave' }, { at: 'soon', title: 'bad' }] }, user);
  assert.equal(add.details.length, 2);
  await add.run(user);
  const full = missions.get(mid, user);
  assert.deepEqual([full.checklist.length, full.timetable.length, full.start], [1, 1, '2026-12-02T07:00']);
  // using up stock, never below zero
  const used = await t.change_supply_quantity!.plan({ id: supplies.items()[0]!.id, change: -5 }, user);
  assert.match(used.details[0], /2 pcs now, 0 pcs afterwards/);
});
