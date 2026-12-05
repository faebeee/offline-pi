import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Subject } from 'rxjs';
import type { SessionUser } from '../../../platform/auth/auth.service';
import { hlcFromSeconds, plausibleHlc } from '../../../platform/instance/hlc';
import { InstanceService } from '../../../platform/instance/instance.service';
import { ByteBudget } from '../../../platform/storage/byte-budget';
import { JsonFile } from '../../../platform/storage/json-file';
import { jsonSize, pruneTombstones, remoteDeletedAt, remoteWins, type SyncMeta, type Tombstone } from '../../../platform/sync/record-merge';
import type { CreateNoteRequest, Note, NotesChanged, NoteSummary, UpdateNoteRequest } from '../domain/notes.dto';
import { cleanDoc, docText, emptyDoc, type DocNode } from './note-doc';

export const MAX_NOTES = 5000;
export const MAX_DEPTH = 16;
/** all notes together (NOTES_MAX_MB): 5000 notes at their 200 KB limit would not fit in one JSON file */
const DEFAULT_MAX_MB = 32;
const FULL = 'The notes are full (NOTES_MAX_MB). Delete or shorten old ones first.';
const EXCERPT = 160;

type StoredNote = {
  /** the same on every outpost (it doubles as the sync uid) */
  id: string;
  parentId: string | null;
  title: string;
  content: DocNode;
  /** plain text of content, for excerpts */
  text: string;
  sync: boolean;
  createdBy: { id: string; name: string } | null;
  createdAt: number;
  updatedAt: number;
} & Omit<SyncMeta, 'uid'>;

type Stored = { seq: number; notes: StoredNote[]; tombstones: Tombstone[] };

/** A note as another outpost gets it. */
export type SyncNote = Pick<StoredNote, 'id' | 'parentId' | 'title' | 'content' | 'createdAt' | 'updatedAt' | 'origin' | 'originName' | 'hlc'>;
export type NoteChanges = { notes: SyncNote[]; tombstones: Omit<Tombstone, 'seq'>[]; next: number; more: boolean };
export type ApplyResult = { added: number; updated: number; deleted: number; skipped: number };

const now = () => Math.floor(Date.now() / 1000);
const ID = /^[0-9a-f-]{36}$/;

/** A note's share of notes.json, in bytes (JSON length, plus its other fields). */
function noteSize(n: { title: string; content: unknown; text: string }): number {
  return jsonSize(n.content) + n.text.length + n.title.length + 400;
}

/**
 * The notes, kept by core in CORE_DATA_DIR/notes.json: a tree (parentId),
 * each with a title and a rich-text body (Tiptap JSON, checked by
 * note-doc.ts). Held in memory, every change saved at once; changes$ tells
 * Socket.IO /notes.
 *
 * Syncable per note: `sync` marks the notes shared with paired outposts
 * (domain sync). Only those are offered (changes) and only those take
 * changes from another outpost (applyRemote): a note with sync off is left
 * alone both ways. Every change has an HLC and a local seq; deleting a
 * shared note leaves a tombstone.
 */
@Injectable()
export class NotesStore implements OnModuleInit {
  private readonly logger = new Logger('NotesStore');
  private readonly file = JsonFile.inDataDir<Partial<Stored>>('notes.json', () => ({}));
  private data: Stored = { seq: 0, notes: [], tombstones: [] };
  readonly changes$ = new Subject<NotesChanged>();
  private readonly budget = ByteBudget.fromEnv('NOTES_MAX_MB', DEFAULT_MAX_MB);

  constructor(private readonly instance: InstanceService) {}

  async onModuleInit(): Promise<void> {
    const raw = await this.file.load();
    const notes = (Array.isArray(raw.notes) ? raw.notes : []).filter((n) => typeof n?.id === 'string' && ID.test(n.id));
    const tombstones = Array.isArray(raw.tombstones) ? raw.tombstones.filter((t) => typeof t?.uid === 'string') : [];
    const seq = Math.max(Number(raw.seq) || 0, ...notes.map((n) => n.seq || 0), ...tombstones.map((t) => t.seq || 0));
    for (const n of notes) {
      n.content = cleanDoc(n.content) ?? emptyDoc();
      n.text = docText(n.content);
      n.hlc ||= hlcFromSeconds(n.updatedAt || 0, this.instance.id);
      n.origin ||= this.instance.id;
      n.originName ||= this.instance.name;
      this.instance.receive(n.hlc);
    }
    this.data = { seq, notes, tombstones };
    this.budget.clear();
    for (const n of notes) this.budget.set(n.id, noteSize(n));
    if (notes.length) this.logger.log(`Loaded ${notes.length} notes from ${this.file.path}`);
  }

  private origin(n: StoredNote) {
    return n.origin === this.instance.id ? null : { id: n.origin, name: n.originName };
  }

  /** Whether PARENT exists here (a synced note's parent may not: then it shows at the top). */
  private parentOf(n: StoredNote): string | null {
    return n.parentId && this.data.notes.some((p) => p.id === n.parentId) ? n.parentId : null;
  }

  private summary(n: StoredNote): NoteSummary {
    return {
      id: n.id,
      parentId: this.parentOf(n),
      title: n.title,
      excerpt: n.text.slice(0, EXCERPT),
      sync: n.sync,
      updatedAt: n.updatedAt,
      origin: this.origin(n),
    };
  }

  /**
   * Whether USER may delete N or change who it is shared with: an admin or
   * whoever wrote it. A note from another outpost (createdBy null) is an
   * admin's. Editing the text stays open to every account.
   */
  private owns(n: StoredNote, user: SessionUser | undefined): boolean {
    return !!user && (user.role === 'admin' || (!!n.createdBy && n.createdBy.id === user.id));
  }

  /**
   * Deleting a note deletes every note inside it, so USER must own all of
   * them: otherwise moving someone else's notes under one's own and
   * deleting that would delete theirs.
   */
  private mayDelete(n: StoredNote, user: SessionUser | undefined): boolean {
    return !!user && (user.role === 'admin' || this.subtree(n.id).every((x) => this.owns(x, user)));
  }

  private view(n: StoredNote, user: SessionUser | undefined): Note {
    return {
      ...this.summary(n),
      content: n.content as unknown as Record<string, unknown>,
      createdAt: n.createdAt,
      createdBy: n.createdBy?.name ?? null,
      canDelete: this.mayDelete(n, user),
      canShare: this.owns(n, user),
    };
  }

  /** Every note, without bodies, by title. */
  list(): NoteSummary[] {
    return [...this.data.notes].sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) || a.createdAt - b.createdAt).map((n) => this.summary(n));
  }

  /** When each note was made and last changed, and by whom: the dashboard's log. */
  journal(): { id: string; title: string; createdAt: number; updatedAt: number; by: string | null }[] {
    return this.data.notes.map((n) => ({
      id: n.id, title: n.title, createdAt: n.createdAt, updatedAt: n.updatedAt,
      by: n.createdBy?.name ?? (n.origin === this.instance.id ? null : n.originName),
    }));
  }

  /** Every note's title and plain text, for the overall search (domain search). */
  texts(): { id: string; title: string; text: string; updatedAt: number }[] {
    return this.data.notes.map((n) => ({ id: n.id, title: n.title, text: n.text, updatedAt: n.updatedAt }));
  }

  get(id: string, user: SessionUser | undefined): Note {
    return this.view(this.find(id), user);
  }

  private depth(id: string | null): number {
    let d = 0;
    const seen = new Set<string>();
    let cur = id ? this.data.notes.find((n) => n.id === id) : undefined;
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      d += 1;
      cur = cur.parentId ? this.data.notes.find((n) => n.id === cur!.parentId) : undefined;
    }
    return d;
  }

  /** ID and every note inside it, at any depth. */
  private subtree(id: string): StoredNote[] {
    const out: StoredNote[] = [];
    const seen = new Set<string>();
    const visit = (pid: string) => {
      if (seen.has(pid)) return;
      seen.add(pid);
      const n = this.data.notes.find((x) => x.id === pid);
      if (n) out.push(n);
      for (const c of this.data.notes.filter((x) => x.parentId === pid)) visit(c.id);
    };
    visit(id);
    return out;
  }

  private checkParent(parentId: string | null | undefined, movingId?: string): string | null {
    if (!parentId) return null;
    this.find(parentId);
    if (movingId && this.subtree(movingId).some((n) => n.id === parentId)) throw new BadRequestException("A note can't be moved into itself.");
    const below = movingId ? Math.max(...this.subtree(movingId).map((n) => this.depth(n.id) - this.depth(movingId))) + 1 : 1;
    if (this.depth(parentId) + below > MAX_DEPTH) throw new BadRequestException(`Notes can be nested at most ${MAX_DEPTH} levels deep.`);
    return parentId;
  }

  private stamp(n: StoredNote): void {
    n.updatedAt = now();
    n.hlc = this.instance.now();
    n.seq = ++this.data.seq;
  }

  async create(body: CreateNoteRequest, user: SessionUser | undefined): Promise<Note> {
    if (this.data.notes.length >= MAX_NOTES) throw new ConflictException(`There are ${MAX_NOTES} notes already. Delete old ones first.`);
    const parentId = this.checkParent(body.parentId);
    const content = body.content === undefined ? emptyDoc() : cleanDoc(body.content);
    if (!content) throw new BadRequestException('The note is too long or not a valid document.');
    const parent = parentId ? this.find(parentId) : null;
    const t = now();
    const note: StoredNote = {
      id: randomUUID(),
      parentId,
      title: body.title || 'Untitled',
      content,
      text: docText(content),
      // inside a shared note, shared too unless said otherwise
      sync: body.sync ?? parent?.sync ?? false,
      createdBy: user ? { id: user.id, name: user.username } : null,
      createdAt: t,
      updatedAt: t,
      origin: this.instance.id,
      originName: this.instance.name,
      hlc: this.instance.now(),
      seq: ++this.data.seq,
    };
    if (!this.budget.fits(note.id, noteSize(note))) throw new ConflictException(FULL);
    this.data.notes.push(note);
    this.budget.set(note.id, noteSize(note));
    await this.save([note.id]);
    return this.view(note, user);
  }

  async update(id: string, body: UpdateNoteRequest, user: SessionUser | undefined): Promise<Note> {
    const n = this.find(id);
    // sharing sends the note to other outposts: the writer's (or an admin's) call
    if (body.sync !== undefined && body.sync !== n.sync && !this.owns(n, user)) {
      throw new ForbiddenException('Only an admin or whoever wrote it can change who this note is shared with.');
    }
    const parentId = body.parentId !== undefined ? this.checkParent(body.parentId, id) : n.parentId;
    const title = body.title !== undefined ? body.title || 'Untitled' : n.title;
    let content = n.content;
    if (body.content !== undefined) {
      const c = cleanDoc(body.content);
      if (!c) throw new BadRequestException('The note is too long or not a valid document.');
      content = c;
    }
    const text = content === n.content ? n.text : docText(content);
    const size = noteSize({ title, content, text });
    if (!this.budget.fits(n.id, size)) throw new ConflictException(FULL);
    Object.assign(n, { parentId, title, content, text });
    this.budget.set(n.id, size);
    if (body.sync !== undefined) n.sync = body.sync;
    this.stamp(n);
    await this.save([n.id]);
    return this.view(n, user);
  }

  /** Deletes the note and every note inside it (admins, or whoever wrote all of them). */
  async remove(id: string, user: SessionUser | undefined): Promise<number> {
    const n = this.find(id);
    if (!this.owns(n, user)) throw new ForbiddenException('Only an admin or whoever wrote it can delete this note.');
    if (!this.mayDelete(n, user)) throw new ForbiddenException('This note contains notes by others. Only an admin can delete it.');
    const gone = this.subtree(id);
    const ids = new Set(gone.map((x) => x.id));
    this.data.notes = this.data.notes.filter((x) => !ids.has(x.id));
    for (const x of ids) this.budget.delete(x);
    for (const g of gone) {
      // only shared notes need to be remembered: the others never left here
      if (g.sync) this.data.tombstones.push({ uid: g.id, origin: g.origin, hlc: this.instance.now(), seq: ++this.data.seq, deletedAt: now() });
    }
    await this.save([], [...ids]);
    return gone.length;
  }

  // ------------------------------------------------------------- sync ----

  /** Shared notes and tombstones changed after SINCE, oldest first, at most LIMIT. */
  changes(since: number, limit = 100): NoteChanges {
    type Item = { seq: number; note?: StoredNote; tomb?: Tombstone };
    const items: Item[] = [
      ...this.data.notes.filter((n) => n.sync && n.seq > since).map((n) => ({ seq: n.seq, note: n })),
      ...this.data.tombstones.filter((t) => t.seq > since).map((t) => ({ seq: t.seq, tomb: t })),
    ].sort((a, b) => a.seq - b.seq);
    const page = items.slice(0, limit);
    const more = items.length > page.length;
    return {
      notes: page.filter((i) => i.note).map(({ note: n }) => ({
        id: n!.id, parentId: n!.parentId, title: n!.title, content: n!.content,
        createdAt: n!.createdAt, updatedAt: n!.updatedAt, origin: n!.origin, originName: n!.originName, hlc: n!.hlc,
      })),
      tombstones: page.filter((i) => i.tomb).map(({ tomb: t }) => ({ uid: t!.uid, origin: t!.origin, hlc: t!.hlc, deletedAt: t!.deletedAt })),
      next: more ? page[page.length - 1].seq : Math.max(since, this.data.seq),
      more,
    };
  }

  /**
   * Merges notes and tombstones from another outpost: per note the later
   * change wins. A note here with sync off takes nothing.
   */
  async applyRemote(rawNotes: unknown[], rawTombs: unknown[]): Promise<ApplyResult> {
    const result: ApplyResult = { added: 0, updated: 0, deleted: 0, skipped: 0 };
    const changed: string[] = [];
    const deleted: string[] = [];
    const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
    // looked up by id (a page or bundle may hold thousands), written back at the end
    const notes = new Map(this.data.notes.map((n) => [n.id, n]));
    const tombs = new Map(this.data.tombstones.map((t) => [t.uid, t]));
    for (const raw of rawNotes) {
      const r = raw as Partial<SyncNote> | null;
      const content = r ? cleanDoc(r.content) : null;
      if (!r || typeof r.id !== 'string' || !ID.test(r.id) || typeof r.origin !== 'string' || !ID.test(r.origin) || !plausibleHlc(r.hlc) || !content) {
        result.skipped += 1;
        continue;
      }
      this.instance.receive(r.hlc);
      const local = notes.get(r.id);
      if (local && !local.sync) continue;
      const tomb = tombs.get(r.id);
      if (!remoteWins(local ?? tomb, { hlc: r.hlc })) continue;
      const parentId = typeof r.parentId === 'string' && ID.test(r.parentId) && r.parentId !== r.id ? r.parentId : null;
      const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : now());
      const fields = { parentId, title: str(r.title, 200) || 'Untitled', content, text: docText(content), updatedAt: num(r.updatedAt), originName: str(r.originName, 40) || 'another outpost', hlc: r.hlc, seq: 0 };
      const size = noteSize(fields);
      if (!this.budget.fits(r.id, size) || (!local && notes.size >= MAX_NOTES)) {
        result.skipped += 1;
        continue;
      }
      fields.seq = ++this.data.seq;
      this.budget.set(r.id, size);
      if (local) {
        Object.assign(local, fields);
        result.updated += 1;
      } else {
        tombs.delete(r.id);
        notes.set(r.id, { id: r.id, ...fields, sync: true, createdBy: null, createdAt: num(r.createdAt), origin: r.origin });
        result.added += 1;
      }
      changed.push(r.id);
    }
    for (const raw of rawTombs) {
      const t = raw as Partial<Tombstone> | null;
      if (!t || typeof t.uid !== 'string' || !ID.test(t.uid) || !plausibleHlc(t.hlc)) {
        result.skipped += 1;
        continue;
      }
      this.instance.receive(t.hlc);
      const local = notes.get(t.uid);
      if (local && !local.sync) continue;
      const tomb = tombs.get(t.uid);
      if (!remoteWins(local ?? tomb, { hlc: t.hlc })) continue;
      if (local) {
        // its children stay: they show at the top until their own deletion arrives
        notes.delete(t.uid);
        this.budget.delete(local.id);
        result.deleted += 1;
        deleted.push(local.id);
      }
      const deletedAt = remoteDeletedAt(t.deletedAt, now());
      const origin = typeof t.origin === 'string' && ID.test(t.origin) ? t.origin : '';
      if (tomb) Object.assign(tomb, { hlc: t.hlc, deletedAt, seq: ++this.data.seq });
      else tombs.set(t.uid, { uid: t.uid, origin, hlc: t.hlc, deletedAt, seq: ++this.data.seq });
    }
    this.data.notes = [...notes.values()];
    this.data.tombstones = [...tombs.values()];
    this.data.tombstones = pruneTombstones(this.data.tombstones, now());
    await this.save(changed, deleted);
    return result;
  }

  private find(id: string): StoredNote {
    const n = this.data.notes.find((x) => x.id === id);
    if (!n) throw new NotFoundException('That note does not exist (any more).');
    return n;
  }

  private async save(changed: string[], deleted: string[] = []): Promise<void> {
    await this.file.save(this.data);
    if (changed.length || deleted.length) this.changes$.next({ changed, deleted });
  }
}
