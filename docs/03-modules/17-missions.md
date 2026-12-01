# Missions

Missions (`/missions`) plans an undertaking from start to finish: a supply
run, a trip to a neighbouring village, a search, an evacuation. Everything
about it sits in one place and works without internet, for everyone with an
account.

## A mission

| Section | What goes in |
|---|---|
| Overview | Title, status (planning, ready, active, done, cancelled), objective, start and end, area. |
| Briefing | Free text with formatting, like a note, and links to notes in [Notes](16-notes.md) (instructions, contact lists). |
| Map | Waypoints on the offline map (open missions also show them on the [Maps](02-maps.md) screen, a layer you can hide): meeting point, objective, camp, water, danger, other. Tap the map to add one. Turn on **Route** to join them in list order. Needs [Maps](02-maps.md) with a region covering the area; without it you still list waypoints with coordinates. |
| Timetable | What happens when, where (a waypoint) and who (a team member). The next open step is highlighted, overdue ones marked. |
| Team | Who goes: name, role, radio callsign, contact. |
| Checklist | Gear and tasks with quantities; tick them off. |
| Comms | Channels, frequencies and phone numbers to use. |
| Risks | What could go wrong, how likely, and what to do about it. |

Times are local times as you enter them (no time zone).

Everything is saved as you type. **Duplicate** copies a mission to plan a
similar one: times, status and ticks start over. **Print briefing** gives a
paper copy of everything for the field, with map images: an overview of
all waypoints (and the route), and a close-up at street level of each
waypoint, numbered like the list. The images are made from the offline
map when you press the button (a few seconds; the button shows the
progress), so the area must be downloaded on the Maps screen; waypoints
outside the downloaded maps are listed without an image. Up to 40
close-ups per briefing.

The notes linked in the briefing come along in full: an appendix at the
end has every linked note with its text and formatting, each on a new
page, as they are at the moment you press the button. A linked note that
was deleted is listed as gone. Notes inside a linked note are not
included; link them too if they belong to the mission.

**Save to Files** puts the same briefing (appendix included) into [Files](11-files.md), in
the folder `Missions`, as one page (`<title> briefing <date>.html`) with
the map images inside. Anyone on the network can download it there and
open or print it in any browser, also without the Pi or internet; send it
on by USB drive or message. Each save is a new file (the time is in the
name). Files offers HTML pages as a download, not to open in the browser.
Admins can delete any mission, everyone else the missions they created.
The same goes for **Share with paired outposts**: only whoever created the
mission, and admins, can switch it.

When two people edit the same mission at the same time, the one who saves
last wins for the whole mission; the screen says when it changed elsewhere
and offers to reload.

## Sharing with other outposts

Like notes, each mission has **Share with paired outposts**. Only missions
with it on travel when this outpost syncs (see [Sync](15-sync.md)), and
only if Sync shares **Missions** with that device. A mission changed on both
sides keeps the later change; deleting a shared mission deletes it on the
other side too. Missions from another outpost show `from <name>`; switch
sharing off on one to keep your copy as it is.

Linked notes travel only if those notes are shared themselves; waypoints
show on the other outpost's map only where it has the region.

## Good to know

- Missions are kept in `CORE_DATA_DIR/missions.json`; back it up (see
  [Backup and restore](../04-operations/03-backup-and-restore.md)).
- Limits per mission: 200 waypoints, 300 timetable steps, 100 team members,
  500 checklist items, 50 channels, 100 risks, 50 linked notes, about
  500 KB in all; at most 500 missions, and all of them together at most
  32 MB (`MISSIONS_MAX_MB`).

## See also

- [Notes](16-notes.md), [Maps](02-maps.md), [Supplies](13-supplies.md), [Sync](15-sync.md)
