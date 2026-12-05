import { ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import type { SessionUser } from '../../../platform/auth/auth.service';
import { randomUUID } from 'node:crypto';
import { hlcFromSeconds, plausibleHlc } from '../../../platform/instance/hlc';
import { InstanceService } from '../../../platform/instance/instance.service';
import { JsonFile } from '../../../platform/storage/json-file';
import { pruneTombstones, remoteDeletedAt, remoteWins, type SyncMeta, type Tombstone } from '../../../platform/sync/record-merge';
import type { BoardPost, BoardStatus, CreatePostRequest, PostKind, UpdatePostRequest } from '../domain/board.dto';
import { POST_KINDS } from '../domain/board.dto';
import { Subject } from 'rxjs';
import type { BoardChanged } from '../domain/board.dto';

export const MAX_POSTS = 5000;

/**
 * What is stored per post: the API fields (without origin and the
 * per-account ones) and the sync fields. createdBy is local: it does not
 * travel with sync (account ids mean nothing on another outpost).
 */
type StoredPost = Omit<BoardPost, 'origin' | 'createdBy' | 'canEdit'> & SyncMeta & { createdBy?: { id: string; name: string } | null };
type Stored = { nextId: number; seq: number; posts: StoredPost[]; tombstones: Tombstone[] };

/** A post as another instance gets it: the content and its sync fields, no local id or pin. */
export type SyncPost = Pick<BoardPost, 'kind' | 'title' | 'body' | 'author' | 'done' | 'createdAt' | 'updatedAt'> & Omit<SyncMeta, 'seq'>;
export type SyncTombstone = Omit<Tombstone, 'seq'>;
export type BoardChanges = { posts: SyncPost[]; tombstones: SyncTombstone[]; next: number; more: boolean };
export type ApplyResult = { added: number; updated: number; deleted: number; skipped: number };

const now = () => Math.floor(Date.now() / 1000);
const UID = /^[0-9a-f-]{8,64}$/;

/** pinned first, done last, newest change first */
const order = (a: StoredPost, b: StoredPost) =>
  Number(b.pinned) - Number(a.pinned) || Number(a.done) - Number(b.done) || b.updatedAt - a.updatedAt || b.id - a.id;

/** A post from another instance, checked like a request body (it is untrusted input). */
function cleanRemotePost(p: unknown): SyncPost | null {
  const r = p as Partial<SyncPost> | null;
  if (!r || typeof r !== 'object') return null;
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : null);
  const title = str(r.title, 120);
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null);
  if (!POST_KINDS.includes(r.kind as PostKind) || !title) return null;
  if (typeof r.uid !== 'string' || !UID.test(r.uid) || typeof r.origin !== 'string' || !UID.test(r.origin)) return null;
  if (!plausibleHlc(r.hlc)) return null;
  const createdAt = num(r.createdAt);
  const updatedAt = num(r.updatedAt);
  if (createdAt === null || updatedAt === null) return null;
  return {
    kind: r.kind as PostKind,
    title,
    body: str(r.body, 4000) ?? '',
    author: str(r.author, 60) || null,
    done: r.done === true,
    createdAt,
    updatedAt,
    uid: r.uid,
    origin: r.origin,
    originName: str(r.originName, 40) || 'another outpost',
    hlc: r.hlc,
  };
}

function cleanRemoteTombstone(t: unknown): SyncTombstone | null {
  const r = t as Partial<SyncTombstone> | null;
  if (!r || typeof r !== 'object') return null;
  if (typeof r.uid !== 'string' || !UID.test(r.uid) || typeof r.origin !== 'string' || !UID.test(r.origin)) return null;
  if (!plausibleHlc(r.hlc)) return null;
  const deletedAt = remoteDeletedAt(r.deletedAt, now());
  return { uid: r.uid, origin: r.origin, hlc: r.hlc, deletedAt };
}

/**
 * The board's posts, kept by core in CORE_DATA_DIR/board.json (small: at
 * most MAX_POSTS short posts). Held in memory, every change saved at once.
 *
 * Syncable (domain sync): every post has a uid shared by all instances,
 * its origin and the HLC of its last change; a deleted post leaves a
 * tombstone (purged after SYNC_TOMBSTONE_DAYS) so a sync doesn't bring it
 * back. `seq` counts the changes on this instance: changes(since) gives
 * another instance what changed after its last sync. `pinned` stays local.
 */
@Injectable()
export class BoardStore implements OnModuleInit {
  private readonly logger = new Logger('BoardStore');
  private readonly file = JsonFile.inDataDir<Partial<Stored>>('board.json', () => ({}));
  private data: Stored = { nextId: 1, seq: 0, posts: [], tombstones: [] };

  constructor(private readonly instance: InstanceService) {}

  async onModuleInit(): Promise<void> {
    const raw = await this.file.load();
    const posts = (Array.isArray(raw.posts) ? raw.posts : []).filter((p) => POST_KINDS.includes(p?.kind));
    const tombstones = Array.isArray(raw.tombstones) ? raw.tombstones.filter((t) => typeof t?.uid === 'string') : [];
    const nextId = Math.max(Number(raw.nextId) || 1, ...posts.map((p) => p.id + 1));
    let seq = Math.max(Number(raw.seq) || 0, ...posts.map((p) => p.seq || 0), ...tombstones.map((t) => t.seq || 0));
    // posts from before sync: give them their sync fields once
    let migrated = 0;
    for (const p of posts) {
      if (typeof p.uid === 'string' && typeof p.hlc === 'string') continue;
      p.uid = randomUUID();
      p.origin = this.instance.id;
      p.originName = this.instance.name;
      p.hlc = hlcFromSeconds(p.updatedAt, this.instance.id);
      p.seq = ++seq;
      migrated += 1;
    }
    for (const p of posts) this.instance.receive(p.hlc);
    this.data = { nextId, seq, posts, tombstones };
    this.purgeTombstones();
    if (migrated) await this.save();
    if (posts.length) this.logger.log(`Loaded ${posts.length} posts from ${this.file.path}`);
  }

  /**
   * Whether USER may change P's content or delete it: an admin or whoever
   * posted it. A post from another outpost or from before accounts
   * (createdBy null) is an admin's.
   */
  private owns(p: StoredPost, user: SessionUser | undefined): boolean {
    return !!user && (user.role === 'admin' || (!!p.createdBy && p.createdBy.id === user.id));
  }

  private view(p: StoredPost, user?: SessionUser): BoardPost {
    const { uid: _uid, origin, originName, hlc: _hlc, seq: _seq, createdBy, ...post } = p;
    return {
      ...post,
      createdBy: createdBy?.name ?? null,
      canEdit: this.owns(p, user),
      origin: origin === this.instance.id ? null : { id: origin, name: originName },
    };
  }

  list(kind?: PostKind, includeDone = true, user?: SessionUser): BoardPost[] {
    return this.data.posts
      .filter((p) => (!kind || p.kind === kind) && (includeDone || !p.done))
      .sort(order)
      .map((p) => this.view(p, user));
  }

  status(): BoardStatus {
    const kinds: BoardStatus['kinds'] = { notice: { open: 0, done: 0 }, need: { open: 0, done: 0 }, offer: { open: 0, done: 0 }, checkin: { open: 0, done: 0 } };
    let updatedAt: number | null = null;
    for (const p of this.data.posts) {
      kinds[p.kind][p.done ? 'done' : 'open'] += 1;
      updatedAt = Math.max(updatedAt ?? 0, p.updatedAt);
    }
    return { kinds, total: this.data.posts.length, updatedAt };
  }

  async create(body: CreatePostRequest, user: SessionUser | undefined): Promise<BoardPost> {
    if (this.data.posts.length >= MAX_POSTS) {
      throw new ConflictException(`The board is full (${MAX_POSTS} posts). Delete old ones first.`);
    }
    const t = now();
    const post: StoredPost = {
      id: this.data.nextId++,
      kind: body.kind,
      title: body.title,
      body: body.body ?? '',
      author: body.author || null,
      createdBy: user ? { id: user.id, name: user.username } : null,
      pinned: false,
      done: false,
      createdAt: t,
      updatedAt: t,
      uid: randomUUID(),
      origin: this.instance.id,
      originName: this.instance.name,
      hlc: this.instance.now(),
      seq: ++this.data.seq,
    };
    this.data.posts.push(post);
    await this.save({ changed: [post.id], deleted: [] });
    return this.view(post, user);
  }

  /** Pinning is checked by the controller (admin only); marking done is open to anyone. */
  async update(id: number, body: UpdatePostRequest, user: SessionUser | undefined): Promise<BoardPost> {
    const post = this.find(id);
    const edits = [body.kind, body.title, body.body, body.author].some((v) => v !== undefined);
    if (edits && !this.owns(post, user)) throw new ForbiddenException('Only an admin or whoever posted it can change this post.');
    if (body.kind !== undefined) post.kind = body.kind;
    if (body.title !== undefined) post.title = body.title;
    if (body.body !== undefined) post.body = body.body;
    if (body.author !== undefined) post.author = body.author || null;
    if (body.done !== undefined) post.done = body.done;
    const content = [body.kind, body.title, body.body, body.author, body.done].some((v) => v !== undefined);
    if (body.pinned !== undefined) post.pinned = body.pinned;
    post.updatedAt = now();
    // pinning is this instance's business: only content changes are synced
    if (content) {
      post.hlc = this.instance.now();
      post.seq = ++this.data.seq;
    }
    await this.save({ changed: [post.id], deleted: [] });
    return this.view(post, user);
  }

  async remove(id: number, user: SessionUser | undefined): Promise<void> {
    const post = this.find(id);
    if (!this.owns(post, user)) throw new ForbiddenException('Only an admin or whoever posted it can delete this post.');
    this.data.posts = this.data.posts.filter((p) => p.id !== id);
    this.data.tombstones.push({ uid: post.uid, origin: post.origin, hlc: this.instance.now(), seq: ++this.data.seq, deletedAt: now() });
    await this.save({ changed: [], deleted: [id] });
  }

  // ------------------------------------------------------------- sync ----

  /** The change counter: everything up to it has been handed out by changes(). */
  get seq(): number {
    return this.data.seq;
  }

  /**
   * Posts and tombstones changed after SINCE (this instance's seq), oldest
   * change first, at most LIMIT; `next` is the cursor for the next call.
   * KINDS limits the posts (tombstones always go along: they carry no
   * content).
   */
  changes(since: number, kinds: readonly PostKind[] | null, limit = 200): BoardChanges {
    type Item = { seq: number; post?: StoredPost; tomb?: Tombstone };
    const items: Item[] = [
      ...this.data.posts.filter((p) => p.seq > since && (!kinds || kinds.includes(p.kind))).map((p) => ({ seq: p.seq, post: p })),
      ...this.data.tombstones.filter((t) => t.seq > since).map((t) => ({ seq: t.seq, tomb: t })),
    ].sort((a, b) => a.seq - b.seq);
    const page = items.slice(0, limit);
    const more = items.length > page.length;
    return {
      posts: page.filter((i) => i.post).map(({ post: p }) => ({
        kind: p!.kind, title: p!.title, body: p!.body, author: p!.author, done: p!.done,
        createdAt: p!.createdAt, updatedAt: p!.updatedAt,
        uid: p!.uid, origin: p!.origin, originName: p!.originName, hlc: p!.hlc,
      })),
      tombstones: page.filter((i) => i.tomb).map(({ tomb: t }) => ({ uid: t!.uid, origin: t!.origin, hlc: t!.hlc, deletedAt: t!.deletedAt })),
      // the end of this page; with nothing left, everything so far
      next: more ? page[page.length - 1].seq : Math.max(since, this.data.seq),
      more,
    };
  }

  /**
   * Merges posts and tombstones from another instance: per post the later
   * change (HLC) wins; merged changes get a new local seq, so they travel on
   * to other instances. Returns what changed here.
   */
  async applyRemote(rawPosts: unknown[], rawTombstones: unknown[]): Promise<ApplyResult> {
    const result: ApplyResult = { added: 0, updated: 0, deleted: 0, skipped: 0 };
    // looked up by uid (a page or bundle may hold thousands), written back at the end
    const posts = new Map(this.data.posts.map((p) => [p.uid, p]));
    const tombs = new Map(this.data.tombstones.map((t) => [t.uid, t]));
    for (const raw of rawPosts) {
      const r = cleanRemotePost(raw);
      if (!r) {
        result.skipped += 1;
        continue;
      }
      this.instance.receive(r.hlc);
      const post = posts.get(r.uid);
      const tomb = tombs.get(r.uid);
      if (!remoteWins(post ?? tomb, r)) continue;
      if (post) {
        Object.assign(post, { kind: r.kind, title: r.title, body: r.body, author: r.author, done: r.done, updatedAt: r.updatedAt, originName: r.originName, hlc: r.hlc, seq: ++this.data.seq });
        result.updated += 1;
        continue;
      }
      if (posts.size >= MAX_POSTS) {
        result.skipped += 1;
        continue;
      }
      tombs.delete(r.uid);
      posts.set(r.uid, { ...r, id: this.data.nextId++, pinned: false, seq: ++this.data.seq });
      result.added += 1;
    }
    for (const raw of rawTombstones) {
      const r = cleanRemoteTombstone(raw);
      if (!r) {
        result.skipped += 1;
        continue;
      }
      this.instance.receive(r.hlc);
      const post = posts.get(r.uid);
      const tomb = tombs.get(r.uid);
      if (!remoteWins(post ?? tomb, r)) continue;
      if (post) {
        posts.delete(r.uid);
        result.deleted += 1;
      }
      if (tomb) Object.assign(tomb, { hlc: r.hlc, deletedAt: r.deletedAt, seq: ++this.data.seq });
      else tombs.set(r.uid, { ...r, seq: ++this.data.seq });
    }
    this.data.posts = [...posts.values()];
    this.data.tombstones = [...tombs.values()];
    this.purgeTombstones();
    await this.save(result.added + result.updated + result.deleted > 0 ? { changed: [], deleted: [] } : null);
    return result;
  }

  private purgeTombstones(): void {
    this.data.tombstones = pruneTombstones(this.data.tombstones, now());
  }

  private find(id: number): StoredPost {
    const post = this.data.posts.find((p) => p.id === id);
    if (!post) throw new NotFoundException(`Post ${id} does not exist.`);
    return post;
  }

  /** After every change that is saved: what changed (both lists empty: reload everything, e.g. after a sync). */
  readonly changes$ = new Subject<BoardChanged>();

  private async save(change: BoardChanged | null = null): Promise<void> {
    await this.write();
    if (change) this.changes$.next(change);
  }

  private write(): Promise<void> {
    return this.file.save(this.data);
  }
}
