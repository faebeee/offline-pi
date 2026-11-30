# Missions (core screen)

Mission planning: objective, briefing (rich text), waypoints on the offline
map, timetable, team, checklist, comms and risks, for every account. A
screen of core, no container: domain `missions`
(`apps/core/src/domains/missions/`), screen `apps/web/src/routes/missions.tsx`
+ `apps/web/src/features/missions/` (briefing with the Notes editor, map
with the Maps screen's MapLibre setup). The Maps screen draws the waypoints of open missions as a layer
(`features/maps/missionLayer.ts`, DOM markers with the shared
`features/missions/markers.css`), toggled with a map control and
remembered per browser (`outpost-maps-missions`). The printed briefing gets map
images from an offscreen MapLibre map (`features/missions/mapShots.ts`:
the offline style in the light theme, waypoints as numbered dots, the
route as a line, `preserveDrawingBuffer` and `toDataURL`), made when Print
is pressed and reused while the waypoints don't change. The linked notes
are loaded with their content at the same moment (`loadLinkedNotes`,
`GET /api/notes/:id` each) and printed in full in an appendix, rendered
from their Tiptap JSON like the briefing.

"Save to Files" (`features/missions/exportBriefing.ts`, loaded on demand)
renders the same sheet (`BriefingSheet`) with `renderToStaticMarkup`
into one HTML page: the page's own CSS inline (web fonts left out), the
map images as data URLs, no scripts. It is uploaded like a Files upload
(`PUT /api/files/raw/Missions/<title> briefing <date>.html`, never
overwriting). User guide:
`docs/03-modules/17-missions.md`.

## Data

`CORE_DATA_DIR/missions.json`: every mission with its lists, creator, times
and sync fields, and the tombstones of deleted shared missions.

## API

| Route | What |
|---|---|
| `GET /api/missions` | Summaries: active, ready, planning, done, cancelled |
| `GET /api/missions/waypoints` | The waypoints of open missions (Maps screen layer) |
| `GET /api/missions/:id` | One mission with everything |
| `POST /api/missions` | New mission (`title`, `sync`) |
| `POST /api/missions/:id/duplicate` | Copy with times, status and done marks reset |
| `PATCH /api/missions/:id` | Fields and whole lists |
| `DELETE /api/missions/:id` | Admins and the creator |
| Socket.IO `/missions` `changed` | `{ changed, deleted }` |

Every write goes through `cleanContent` (`infrastructure/missions.model.ts`):
unknown keys dropped, lengths and counts capped, local times
`YYYY-MM-DDTHH:MM`, coordinates in range, duplicate entry ids renewed,
timetable references to missing waypoints or team members cleared, the
briefing reduced to the editor's schema (`notes/infrastructure/note-doc.ts`).

## Sync

Dataset `missions` of domain sync, per mission (`sync` flag) like notes:
the later HLC wins for the whole mission, deleting a shared one leaves a
tombstone, a mission with sync off is left alone both ways.

## Development

`npm test` in `apps/core` covers the content checks, duplicating, delete
rights and the sync merge (`missions.store.spec.ts`).
