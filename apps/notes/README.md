# Notes (core screen)

Nested notes with a rich-text body, for every account. A screen of core, no
container: core's domain `notes` (`apps/core/src/domains/notes/`), the
screen `apps/web/src/routes/notes.tsx` + `apps/web/src/features/notes/`
(editor: [Tiptap](https://tiptap.dev) 3, StarterKit, bundled by Vite).
User guide: `docs/03-modules/16-notes.md`.

## Data

`CORE_DATA_DIR/notes.json`: every note (id, parentId, title, content,
sync flag, creator, times, sync fields) and the tombstones of deleted
shared notes. At most 5000 notes, about 200 KB per note, 16 levels deep.

## API

| Route | What |
|---|---|
| `GET /api/notes` | Every note without its body (flat; `parentId` builds the tree) |
| `GET /api/notes/:id` | One note with its body |
| `POST /api/notes` | Add (`parentId`, `sync` defaults to the parent's) |
| `PATCH /api/notes/:id` | Title, body, `sync`, `parentId` (move; no cycles) |
| `DELETE /api/notes/:id` | Delete with everything inside (admins, the creator) |
| Socket.IO `/notes` `changed` | `{ changed, deleted }` after every change |

The body is a Tiptap / ProseMirror JSON document, never HTML.
`infrastructure/note-doc.ts` reduces it to StarterKit's nodes and marks
(unknown ones and attributes dropped, links only http(s)/mailto) on every
write, also for notes from another outpost.

## Sync

Dataset `notes` of domain sync. Only notes with `sync` on are offered
(`NotesStore.changes`) and only those take changes from another outpost
(`applyRemote`; a note with sync off is left alone both ways). The note id
is the same everywhere; the later HLC wins per note; deleting a shared note
leaves a tombstone. No item filter: the per-note flag is the choice.

## Development

`npm test` in `apps/core` covers the document check, nesting rules and
the sync merge (`notes.store.spec.ts`).
