# Home

Home is the first screen you see at `http://<pi>:8080`: the dashboard, a
situation report of the outpost on one screen. Open it any time with Home
in the module nav. It updates by itself every 30 seconds, and at once when
a note or mission changes. Most lines are links to the screen they come
from. On an installed app it keeps the last state it saw, so it still
shows something when the Pi is out of reach.

From top to bottom (on a phone the panels stack, the alerts first):

## Status bar

The condition of the outpost in one word, and the key figures:

- `CONDITION GREEN`: nothing needs a look. `CONDITION AMBER`: something
  needs a look soon. `CONDITION RED`: something needs a look now. The
  condition is the worst of the alerts and the system's health.
- The figures: how many alerts (amber or red ones), active missions, open
  needs on the board, how many days the water lasts, and how many modules
  run of those switched on. Tap one to open its screen.
- `APPS`: every app (Maps, Library, Network, Files, Board, Supplies,
  Notes, Missions, ...). One that runs shows a green tick. One that does
  not run comes first, with its badge (see
  [the badges](05-system.md#badge-states)): switched off, stopped,
  starting or not configured. Tap an app to open it; one that doesn't run
  says why there and, for an admin, offers START. A module switched on but not
  running also makes the condition red. Modules are switched on and off on
  the [System](05-system.md#modules-on-this-pi) screen.

## Situation map

The offline map with every saved place and the waypoints of open missions
(planning, ready, active), framed on them. Drag and zoom with two fingers,
or with Ctrl and the mouse wheel, so the page still scrolls. Tap a place
to open it on the [Maps](02-maps.md) screen, a waypoint to see its mission.
Without Maps, or before a region is downloaded, the panel says so.

## Needs a look

What needs attention, most urgent first. Red means act now, amber soon,
blue is good to know. When nothing needs a look, it says `All clear`.

| Line | Colour | When |
|---|---|---|
| `1 supply has expired` | Red | Something on the [Supplies](13-supplies.md) list is past its date |
| `Water for 2 days` | Red below 3 days, amber below your target | There is water on the list, but it lasts fewer days than the target in the Supplies settings |
| `2 supplies expire soon` | Amber | Within the warning days of the Supplies settings |
| `1 supply is low` | Amber | Below the minimum you set for it |
| `Mission under way: <title>` | Blue | A [mission](17-missions.md) is active (at most three are listed) |
| `<title> starts <date>` | Blue | A mission being planned or ready starts within the next two days, or started in the last day |
| `2 open needs on the board` | Blue | Needs on the [Board](12-board.md) nobody marked as met |

Admins also see the Pi's own trouble here, because only they can act on
it: under-voltage, a disk 85 % full (red from 95 %), the CPU at 70 °C (red
from 80 °C) and memory 90 % in use. These open the [System](05-system.md)
screen. Modules that don't run are in the status bar instead.

## System

How healthy the outpost's computer is: one badge (`HEALTHY`, `WATCH` or
`CRITICAL`, the worst of the readings), then each reading with its colour:

| Reading | Amber | Red |
|---|---|---|
| Power | Below 4.8 V, or the Pi slows down | Under-voltage |
| Temperature | From 70 °C | From 80 °C |
| CPU | From 90 % | |
| Memory | From 90 % in use | |
| Disk | From 85 % full | From 95 % full |
| Internet | | |
| Modules | | One is switched on but not running |

Being offline is not a fault: Outpost works without the internet. Under
the readings: the CPU (solid line) and temperature (dashed) of the last
hour, how long the Pi has been up, power events of the last 24 hours, and
a warning when the Pi had under-voltage or slowed down since it booted.
Admins get a link to the [System](05-system.md) screen for the details.
Everyone sees this panel; it shows the same as the status strip, in more
depth.

## Log

What happened on this outpost, newest first, by day: posts on the board
(new, changed, done), missions planned and their status, notes written and
edited, supplies changed, places marked on the map, and the Pi's power
events. Each record shows up with its creation and its latest change, so
a post edited three times is two lines. Something deleted leaves the log.
Admins also see the activity log here (accounts, deletions, settings,
failed logins; not every login), the same as on the [Users](14-users.md)
screen.

## Board, missions, supplies

A short view of each, with `SHOW ALL` to open the screen:

- **Board**: how many notices, needs, offers and check-ins are open, and
  the pinned and newest open posts.
- **Missions**: the open missions, active first, with their start and how
  much of the checklist is done.
- **Supplies**: how many items, how long the water lasts, and the items
  that are expired, expire soon or are low.
