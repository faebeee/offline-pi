import { BadRequestException, Injectable } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { SessionUser } from '../../../platform/auth/auth.service';
import { CreatePostRequest, POST_KINDS, type PostKind } from '../../board/domain/board.dto';
import { BoardStore } from '../../board/infrastructure/board.store';
import { LOCAL_TIME } from '../../missions/domain/missions.dto';
import { MissionsStore } from '../../missions/infrastructure/missions.store';
import { CreateNoteRequest } from '../../notes/domain/notes.dto';
import { docText } from '../../notes/infrastructure/note-doc';
import type { DocNode } from '../../notes/infrastructure/note-doc';
import { NotesStore } from '../../notes/infrastructure/notes.store';
import { CATEGORIES, CreateItemRequest } from '../../supplies/domain/supplies.dto';
import { SuppliesStore } from '../../supplies/infrastructure/supplies.store';

/** A tool as Ollama gets it (OpenAI-style function). */
export type ToolSpec = { type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown> } };

/** What a write tool would do, for the person to confirm. */
export type Plan = { label: string; details: string[]; run: (user: SessionUser | undefined) => Promise<{ message: string; path: string | null }> };

type Args = Record<string, unknown>;
/** QUESTION: what the person asked, for tools the model calls without usable arguments. */
type ReadTool = { kind: 'read'; spec: ToolSpec; label: (a: Args) => string; run: (a: Args, user: SessionUser | undefined, question?: string) => Promise<{ result: unknown; summary: string }> };
type WriteTool = { kind: 'write'; spec: ToolSpec; plan: (a: Args, user: SessionUser | undefined) => Promise<Plan> };
export type Tool = ReadTool | WriteTool;

/** A tool result for the model: compact, at most this long. */
const MAX_RESULT = 3500;
const ID = /^[0-9a-f-]{36}$/;

const fn = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []): ToolSpec => ({
  type: 'function',
  function: { name, description, parameters: { type: 'object', properties, required } },
});

/** A string argument: small models sometimes send {type, description} or {value} instead of the value. */
export function str(a: Args, key: string, max = 4000): string {
  let v = a[key];
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    v = o.value ?? o.description ?? o.text;
  }
  return typeof v === 'string' ? v.trim().slice(0, max) : typeof v === 'number' ? String(v) : '';
}

function num(a: Args, key: string): number | null {
  const v = typeof a[key] === 'string' ? Number((a[key] as string).replace(',', '.')) : a[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** Every text the model sent, whatever it named the arguments ("query", "name", ...). */
function anyWords(a: Args): string {
  return Object.keys(a)
    .map((k) => str(a, k, 200))
    .filter((v) => v && !ID.test(v))
    .join(' ')
    .trim();
}

/** The entry whose text shares the most longer words with TEXT (at least one), or undefined. */
function closest<T>(list: T[], text: string, of: (x: T) => string): T | undefined {
  const words = [...new Set(text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [])].map((w) => w.replace(/s$/, ''));
  let best: T | undefined;
  let bestScore = 0;
  for (const x of list) {
    const t = of(x).toLowerCase();
    const score = words.filter((w) => t.includes(w)).length;
    if (score > bestScore) {
      best = x;
      bestScore = score;
    }
  }
  return best;
}

/** Words that must all appear (any order), case-insensitive. */
function matches(text: string, query: string): boolean {
  const t = text.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 1)
    .every((w) => t.includes(w.replace(/s$/, '')));
}

/** "Line one\n\nLine two" -> a note body with a paragraph per line. */
function textDoc(text: string): Record<string, unknown> {
  const content = text
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => ({ type: 'paragraph', content: [{ type: 'text', text: l }] }));
  return { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] };
}

/** Checks a request body like the API does (class-validator on the DTO). */
async function checked<T extends object>(cls: new () => T, body: object): Promise<T> {
  const dto = plainToInstance(cls, body);
  const errors = await validate(dto, { whitelist: true });
  if (errors.length) {
    const why = errors.flatMap((e) => Object.values(e.constraints ?? {})).join('; ');
    throw new BadRequestException(why || 'Invalid values.');
  }
  return dto;
}

/**
 * What the Assistant may use: reading and adding to notes, the board,
 * supplies and missions. Every tool runs as the person asking, through the
 * same stores and checks as the API, so the model can never do more than
 * that person. Read tools run at once; write tools only describe what they
 * would do (a Plan) until the person confirms it on the screen. Nothing is
 * ever deleted, and no admin action is offered.
 */
@Injectable()
export class ToolRegistry {
  readonly tools: Record<string, Tool>;

  constructor(
    private readonly notes: NotesStore,
    private readonly board: BoardStore,
    private readonly supplies: SuppliesStore,
    private readonly missions: MissionsStore,
  ) {
    this.tools = {
      // --------------------------------------------------------- read --
      search_notes: {
        kind: 'read',
        spec: fn('search_notes', 'Find notes by words in their title or text. Returns ids, titles and the start of each.', {
          query: { type: 'string', description: 'words to look for, e.g. "water filter"' },
        }, ['query']),
        label: (a) => `Searching notes for "${str(a, 'query', 60)}"`,
        run: async (a) => {
          const q = str(a, 'query', 200);
          const hits = this.notes.list().filter((n) => !q || matches(`${n.title} ${n.excerpt}`, q)).slice(0, 10);
          return { result: hits.map((n) => ({ id: n.id, title: n.title, excerpt: n.excerpt })), summary: `${hits.length} ${hits.length === 1 ? 'note' : 'notes'} found` };
        },
      },
      read_note: {
        kind: 'read',
        spec: fn('read_note', 'Read one note in full: its id from search_notes, or its title.', {
          id: { type: 'string', description: 'the note id (or its title)' },
          title: { type: 'string', description: 'the note title, if you have no id' },
        }),
        label: () => 'Reading a note',
        run: async (a, user, question) => {
          // small models skip the search: take a title or words as well, or
          // without any, the note closest to the question
          let id = str(a, 'id', 200);
          if (!ID.test(id)) {
            const words = anyWords(a);
            const of = (n: { title: string; excerpt: string }) => `${n.title} ${n.excerpt}`;
            const hit = words ? this.notes.list().find((n) => matches(of(n), words)) ?? closest(this.notes.list(), words, of) : closest(this.notes.list(), question ?? '', of);
            if (!hit) throw new BadRequestException('No note matches. Search the notes with a few words first.');
            id = hit.id;
          }
          const n = this.notes.get(id, user);
          return { result: { id: n.id, title: n.title, text: docText(n.content as unknown as DocNode), updatedAt: n.updatedAt }, summary: `Read "${n.title}"` };
        },
      },
      board_posts: {
        kind: 'read',
        spec: fn('board_posts', 'The posts on the notice board: notices, needs (someone needs something), offers (someone can give or help), check-ins.', {
          kind: { type: 'string', enum: [...POST_KINDS], description: 'only this kind (optional)' },
          include_done: { type: 'boolean', description: 'also needs met and offers taken (default false)' },
        }),
        label: (a) => `Reading the board${str(a, 'kind') ? ` (${str(a, 'kind')})` : ''}`,
        run: async (a) => {
          const kind = POST_KINDS.includes(str(a, 'kind') as PostKind) ? (str(a, 'kind') as PostKind) : undefined;
          const posts = this.board.list(kind, a.include_done === true).slice(0, 20);
          return {
            result: posts.map((p) => ({ kind: p.kind, title: p.title, body: p.body.slice(0, 300), author: p.author, done: p.done, pinned: p.pinned })),
            summary: `${posts.length} ${posts.length === 1 ? 'post' : 'posts'}`,
          };
        },
      },
      supplies: {
        kind: 'read',
        spec: fn('supplies', 'The emergency stock: items with quantity, where they are kept, expiry; and how many days the water lasts. Optionally only items matching words or a category.', {
          query: { type: 'string', description: 'words in the item name, place or note (optional)' },
          category: { type: 'string', enum: [...CATEGORIES], description: 'only this category (optional)' },
        }),
        label: (a) => (str(a, 'query') ? `Looking for "${str(a, 'query', 60)}" in the supplies` : 'Reading the supplies'),
        run: async (a) => {
          const q = str(a, 'query', 200);
          const cat = str(a, 'category');
          const items = this.supplies
            .items()
            .filter((i) => (!cat || i.category === cat) && (!q || matches(`${i.name} ${i.location ?? ''} ${i.note ?? ''}`, q)))
            .slice(0, 40);
          const s = this.supplies.status();
          return {
            result: {
              summary: { items: s.items, expired: s.expired, expiringSoon: s.expiring, low: s.low, waterLitres: s.waterLitres, waterDays: s.waterDays, people: s.settings.people },
              items: items.map((i) => ({ id: i.id, name: i.name, category: i.category, quantity: i.quantity, unit: i.unit, location: i.location, expires: i.expires, expired: i.expired, low: i.low })),
            },
            summary: `${items.length} ${items.length === 1 ? 'item' : 'items'}`,
          };
        },
      },
      list_missions: {
        kind: 'read',
        spec: fn('list_missions', 'The missions (planned trips and operations) with their status and times.', {
          status: { type: 'string', enum: ['planning', 'ready', 'active', 'done', 'cancelled'], description: 'only this status (optional)' },
        }),
        label: () => 'Looking at the missions',
        run: async (a) => {
          const status = str(a, 'status');
          const list = this.missions.list().filter((m) => !status || m.status === status).slice(0, 20);
          return {
            result: list.map((m) => ({ id: m.id, title: m.title, status: m.status, start: m.start, end: m.end, objective: m.objective.slice(0, 200), checklist: `${m.checked}/${m.checks}` })),
            summary: `${list.length} ${list.length === 1 ? 'mission' : 'missions'}`,
          };
        },
      },
      read_mission: {
        kind: 'read',
        spec: fn('read_mission', 'Read one mission in full: objective, waypoints, timetable, team, checklist, comms, risks. Its id from list_missions, or its title.', {
          id: { type: 'string', description: 'the mission id (or its title)' },
          title: { type: 'string', description: 'the mission title, if you have no id' },
        }),
        label: () => 'Reading a mission',
        run: async (a, user, question) => {
          let id = str(a, 'id', 200);
          if (!ID.test(id)) {
            const words = anyWords(a);
            const hit = words ? this.missions.list().find((m) => matches(m.title, words)) ?? closest(this.missions.list(), words, (m) => m.title) : closest(this.missions.list(), question ?? '', (m) => `${m.title} ${m.objective}`);
            if (!hit) throw new BadRequestException('No mission matches. List the missions first.');
            id = hit.id;
          }
          const m = this.missions.get(id, user);
          const wp = (wid: string | null) => m.waypointList.find((w) => w.id === wid)?.name ?? null;
          const who = (mid: string | null) => m.team.find((t) => t.id === mid)?.name ?? null;
          return {
            result: {
              title: m.title, status: m.status, objective: m.objective, start: m.start, end: m.end, area: m.area,
              briefing: docText(m.briefing as unknown as DocNode).slice(0, 1200),
              waypoints: m.waypointList.map((w) => ({ name: w.name, kind: w.kind, lat: w.lat, lon: w.lon, note: w.note })),
              timetable: m.timetable.map((e) => ({ at: e.at, what: e.title, where: wp(e.waypointId), who: who(e.assigneeId), done: e.done })),
              team: m.team.map((t) => ({ name: t.name, role: t.role, callsign: t.callsign })),
              checklist: m.checklist.map((i) => ({ text: i.text, group: i.group, quantity: i.quantity, done: i.done })),
              comms: m.comms.map((c) => ({ label: c.label, value: c.value })),
              risks: m.risks.map((r) => ({ title: r.title, level: r.level, mitigation: r.mitigation })),
            },
            summary: `Read "${m.title}"`,
          };
        },
      },

      // -------------------------------------------- write (confirmed) --
      add_board_post: {
        kind: 'write',
        spec: fn('add_board_post', 'Post on the notice board (after the person confirms).', {
          kind: { type: 'string', enum: [...POST_KINDS], description: 'notice: news for everyone; need: someone needs something; offer: someone can give or help; checkin: who is where and how' },
          title: { type: 'string', description: 'short title' },
          body: { type: 'string', description: 'the text (optional)' },
        }, ['kind', 'title']),
        plan: async (a) => {
          const body = await checked(CreatePostRequest, { kind: str(a, 'kind'), title: str(a, 'title', 120), body: str(a, 'body') || undefined });
          return {
            label: `Post on the board (${body.kind}): "${body.title}"`,
            details: body.body ? [body.body] : [],
            run: async (u) => {
              await this.board.create(body, u);
              return { message: `Posted "${body.title}" on the board.`, path: '/board' };
            },
          };
        },
      },
      add_supply_item: {
        kind: 'write',
        spec: fn('add_supply_item', 'Add an item to the emergency stock (after the person confirms).', {
          name: { type: 'string', description: 'what it is, e.g. "Water filter"' },
          category: { type: 'string', enum: [...CATEGORIES] },
          quantity: { type: 'number' },
          unit: { type: 'string', description: 'e.g. "L", "kg", "pcs"' },
          expires: { type: 'string', description: 'YYYY-MM-DD (optional)' },
          location: { type: 'string', description: 'where it is kept (optional)' },
        }, ['name']),
        plan: async (a) => {
          const body = await checked(CreateItemRequest, {
            name: str(a, 'name', 100),
            category: CATEGORIES.includes(str(a, 'category') as never) ? str(a, 'category') : 'other',
            quantity: num(a, 'quantity') ?? 1,
            unit: str(a, 'unit', 20) || 'pcs',
            expires: str(a, 'expires') || undefined,
            location: str(a, 'location', 100) || undefined,
          });
          return {
            label: `Add to supplies: ${body.name}, ${body.quantity} ${body.unit}`,
            details: [`Category: ${body.category}`, body.location ? `Kept: ${body.location}` : '', body.expires ? `Expires: ${body.expires}` : ''].filter(Boolean),
            run: async () => {
              const item = await this.supplies.create(body);
              return { message: `Added ${item.name} (${item.quantity} ${item.unit}) to the supplies.`, path: '/supplies' };
            },
          };
        },
      },
      change_supply_quantity: {
        kind: 'write',
        spec: fn('change_supply_quantity', 'Take from or add to an item in stock, e.g. when something was used or restocked (after the person confirms). Use an id from the supplies tool.', {
          id: { type: 'number', description: 'the item id' },
          change: { type: 'number', description: 'negative: used, positive: added' },
        }, ['id', 'change']),
        plan: async (a) => {
          const id = num(a, 'id');
          const change = num(a, 'change');
          const item = this.supplies.items().find((i) => i.id === id);
          if (!item || change === null || change === 0) throw new BadRequestException('Look up the item in the supplies first (its id), and give a change other than 0.');
          const after = Math.max(0, item.quantity + change);
          return {
            label: `${change < 0 ? 'Take' : 'Add'} ${Math.abs(change)} ${item.unit} ${change < 0 ? 'from' : 'to'} ${item.name}`,
            details: [`${item.quantity} ${item.unit} now, ${after} ${item.unit} afterwards`],
            run: async () => {
              const r = await this.supplies.adjust(item.id, change);
              return { message: `${r.name}: ${r.quantity} ${r.unit} now.`, path: '/supplies' };
            },
          };
        },
      },
      create_note: {
        kind: 'write',
        spec: fn('create_note', 'Write a new note (after the person confirms).', {
          title: { type: 'string' },
          text: { type: 'string', description: 'the note text; each line becomes a paragraph' },
        }, ['title', 'text']),
        plan: async (a, user) => {
          const text = str(a, 'text', 20_000);
          const body = await checked(CreateNoteRequest, { title: str(a, 'title', 200) || 'Untitled', content: textDoc(text) });
          return {
            label: `Write a note: "${body.title}"`,
            details: [text.length > 300 ? `${text.slice(0, 300)}…` : text].filter(Boolean),
            run: async () => {
              const n = await this.notes.create(body, user);
              return { message: `Wrote the note "${n.title}".`, path: `/notes?id=${n.id}` };
            },
          };
        },
      },
      create_mission: {
        kind: 'write',
        spec: fn('create_mission', 'Start planning a new mission (after the person confirms).', {
          title: { type: 'string' },
          objective: { type: 'string', description: 'what it is for (optional)' },
          start: { type: 'string', description: 'local time YYYY-MM-DDTHH:MM (optional)' },
          end: { type: 'string', description: 'local time YYYY-MM-DDTHH:MM (optional)' },
        }, ['title']),
        plan: async (a, user) => {
          const title = str(a, 'title', 120);
          if (!title) throw new BadRequestException('A mission needs a title.');
          const objective = str(a, 'objective', 1000);
          const start = LOCAL_TIME.test(str(a, 'start')) ? str(a, 'start') : null;
          const end = LOCAL_TIME.test(str(a, 'end')) ? str(a, 'end') : null;
          return {
            label: `Start a mission: "${title}"`,
            details: [objective, start ? `From ${start.replace('T', ' ')}${end ? ` to ${end.replace('T', ' ')}` : ''}` : ''].filter(Boolean),
            run: async (u) => {
              const m = await this.missions.create({ title }, u ?? user);
              if (objective || start || end) await this.missions.update(m.id, { objective, start, end }, u ?? user);
              return { message: `Started the mission "${title}".`, path: `/missions?id=${m.id}` };
            },
          };
        },
      },
      add_mission_items: {
        kind: 'write',
        spec: fn('add_mission_items', 'Add checklist items (gear or tasks) and/or timetable steps to a mission (after the person confirms). Use an id from list_missions.', {
          id: { type: 'string', description: 'the mission id' },
          checklist: { type: 'array', items: { type: 'object', properties: { text: { type: 'string' }, group: { type: 'string', enum: ['gear', 'task', 'other'] }, quantity: { type: 'string' } } }, description: 'items to add' },
          timetable: { type: 'array', items: { type: 'object', properties: { at: { type: 'string', description: 'YYYY-MM-DDTHH:MM' }, title: { type: 'string' } } }, description: 'steps to add' },
        }, ['id']),
        plan: async (a, user) => {
          const id = str(a, 'id', 40);
          if (!ID.test(id)) throw new BadRequestException('List the missions first to get the mission id.');
          const m = this.missions.get(id, user);
          const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is Args => !!x && typeof x === 'object').slice(0, 30) : []);
          const checks = list(a.checklist).map((x) => ({ text: str(x, 'text', 200), group: ['gear', 'task', 'other'].includes(str(x, 'group')) ? str(x, 'group') : 'task', quantity: str(x, 'quantity', 20) })).filter((x) => x.text);
          const steps = list(a.timetable).map((x) => ({ at: str(x, 'at', 16), title: str(x, 'title', 120) })).filter((x) => LOCAL_TIME.test(x.at) && x.title);
          if (!checks.length && !steps.length) throw new BadRequestException('Nothing to add: give checklist items or timetable steps (with a time YYYY-MM-DDTHH:MM).');
          return {
            label: `Add to the mission "${m.title}": ${[checks.length && `${checks.length} checklist ${checks.length === 1 ? 'item' : 'items'}`, steps.length && `${steps.length} timetable ${steps.length === 1 ? 'step' : 'steps'}`].filter(Boolean).join(', ')}`,
            details: [...checks.map((c) => `☐ ${c.text}${c.quantity ? ` (${c.quantity})` : ''}`), ...steps.map((s) => `${s.at.replace('T', ' ')} ${s.title}`)],
            run: async (u) => {
              const cur = this.missions.get(id, u ?? user);
              const newId = () => `ai-${Math.random().toString(36).slice(2, 12)}`;
              await this.missions.update(
                id,
                {
                  checklist: [...cur.checklist, ...checks.map((c) => ({ id: newId(), text: c.text, group: c.group as 'gear' | 'task' | 'other', quantity: c.quantity, done: false }))],
                  timetable: [...cur.timetable, ...steps.map((s) => ({ id: newId(), at: s.at, title: s.title, waypointId: null, assigneeId: null, done: false, note: '' }))],
                },
                u ?? user,
              );
              return { message: `Added to "${cur.title}".`, path: `/missions?id=${id}` };
            },
          };
        },
      },
    };
  }

  specs(): ToolSpec[] {
    return Object.values(this.tools).map((t) => t.spec);
  }

  /** A read tool's result, as compact JSON for the model. */
  static resultText(result: unknown): string {
    const text = JSON.stringify(result);
    return text.length > MAX_RESULT ? `${text.slice(0, MAX_RESULT)}… (cut)` : text;
  }
}
