# Maps

Maps shows vector maps that are stored on the Pi. You download a region
(a city, a state or a country) once while you have internet. After that
you can pan and zoom it with no internet at all. Open it with Maps in the
module nav (`/maps`).

## One-time setup

The first time you open Maps you may see `ONE-TIME SETUP` with a
`NEEDS INTERNET` badge. Maps needs three things on disk before it can
download regions: the extraction tool, the map fonts and sprites, and the
region catalog. Each shows `READY` or `TO DO`. The extraction tool comes
with Outpost.

Outpost fetches the fonts, sprites and the catalog by itself the first time
it runs with internet, and tries again every few minutes until it worked.
To do it right away, connect the Pi to the internet and press RUN SETUP.
Progress and the last log lines appear below. If it fails, check the
connection and press RETRY SETUP.

## The map screen

The map fills the screen. On a wide screen the panel with your regions and
places sits next to it. On a phone it is a sheet at the bottom.

- **Panel button** (list icon, top right): show or hide the panel.
- **Zoom**: the plus and minus buttons, or pinch and scroll.
- **Compass**: points north. Tap it to turn the map back to north up.
- **Locate** (bottom right): shows your own position and follows it. The
  browser only allows this on HTTPS or on `localhost`, so on a phone
  connected over the network it usually shows a message instead. The context
  line shows `GNSS ±8 M` (the accuracy) while you have a position.
- **Cache badge** (top left): `TILES CACHED · <REGION>` when the map
  centre is inside a downloaded region, `NOT CACHED · OUTSIDE REGIONS` when
  it is not. Outside your regions the map is empty.

The context line under the header shows the number of regions, your GNSS
accuracy (when located), the zoom level (`Z12.4`) and the coordinates of
the map centre. The REGIONS tab shows the disk space your regions use.

All regions are shown at once on one map. The map follows the theme: the
light map with Daylight and Paper, the dark map with every other theme
(tinted red with Night vision).

## Downloading a region

1. Open the panel, stay on the REGIONS tab and press ADD REGION.
2. Type a city, state or country (at least two letters), for example
   `Berlin`. Searching needs internet. Matching places appear as a list.
3. Pick the right one. It is outlined on the map.
4. Check the REGION ID (used in file names) and choose a DETAIL LEVEL:

   | Level | What you get |
   |---|---|
   | Z10 | Towns and main roads |
   | Z11 | Street network |
   | Z12 | Minor streets |
   | Z13 | Street detail |
   | Z14 | Buildings |
   | Z15 | Buildings, house numbers (default) |

5. Press CHECK SIZE. The Pi measures the exact size before anything is
   downloaded and shows ARCHIVE (size on disk), TO DOWNLOAD and the
   PLANET BUILD date. A `Low disk space` banner warns you if it may not fit
   (while it downloads, the region needs about ARCHIVE plus TO DOWNLOAD).
6. Press DOWNLOAD to start, or DECLINE to stop here.

The download runs on the Pi with a progress bar. You can close the panel or
even the browser: it keeps running. Only one download runs at a time. When
it is done, the map jumps to the new region and a message says it now works
offline.

### Pause, resume, cancel

Everything a download fetches is kept on the Pi until the region is done,
so a download never has to start from zero again:

- **PAUSE** stops it and keeps what it downloaded. RESUME DOWNLOAD goes on
  from there, now or days later.
- If the connection to the map server drops, the Pi retries by itself and
  continues where it was. If the connection stays down, the download stops
  with an error and keeps what it has: press RESUME DOWNLOAD when you have
  internet again.
- If the Pi or Outpost restarts while it downloads, the download stops
  there and keeps what it has. It is not resumed on its own: press RESUME.
- **CANCEL AND DELETE** (hold to confirm) stops it and deletes what it
  downloaded. Starting the region again then downloads everything anew.

Downloads that did not finish are listed on the Regions tab under
UNFINISHED DOWNLOADS, marked Paused, Failed or Interrupted (by a restart),
with how much is downloaded. RESUME goes on with one; the trash button
deletes it (hold to confirm). A resumed download always continues with the
planet build it started with. While a download for a region id is
unfinished, you cannot start another one with the same id.

## Storage needs

Rough sizes at the default level Z15: a city like Berlin is about 65 MB, a
country like Switzerland about 750 MB. Each level lower roughly halves the
size. For large countries choose Z13 or Z14. Regions are stored in
`MAPS_DATA_DIR`. To keep big regions off the SD card, put it on an SSD:
see [Storage](../02-installation/02-storage.md).

## Managing regions

The REGIONS tab lists every region with its detail range, build date and
size. Tap a row to zoom the map to that region.

- **Export** (download icon): saves the region as a `.pmtiles` file, for
  example to use in QGIS or on another device.
- **Delete** (bin icon): opens a confirmation that says how much space it
  frees. Hold DELETE `<REGION>` for 3 seconds (or hold Space or Enter).
  Release early to cancel. The area stops working offline. Saved places
  are kept. Admins only: for other accounts the button is disabled.

To update a region to newer map data, delete it and download it again.

## Saved places

Saved places are your own markers, for example a water source or a meeting
point. They are stored on the Pi (`places.json` in Outpost's own data
folder, up to 20 000 places) and work offline. Places saved before the
update that made Maps part of Outpost move there by themselves at the first
start.

- **Add**: right-click the map, long-press it on a touch screen, or open
  the PLACES tab and press SAVE PLACE AT MAP CENTRE. Give it a name and
  save. You can also type exact coordinates.
- **Move**: drag the marker. The new position is saved when you let go.
- **Edit or delete**: tap the marker, or tap the place in the PLACES tab.
  The dialog lets you rename it or change its coordinates. Hold
  DELETE PLACE to remove it.

**QR code for a phone** in the place's dialog shows a code with the place
(a `geo:` link with its name). Scanned with a phone camera, it opens the
place in the phone's own map app; an offline map app such as Organic Maps
or OsmAnd shows it without internet.

The PLACES tab lists only the places in the current map view and says how
many more are saved elsewhere. Places do not belong to a region: deleting
a region keeps them. At most 20000 places can be saved.

## Go to coordinates

The magnifier button at the top of the map controls opens a field for
coordinates. Type or paste them and press **Go** (or Enter): the map flies
there and marks the spot with a crosshair. It understands the usual ways
of writing them:

| Example | Format |
|---|---|
| `46.7546, 7.6296` | Decimal degrees, latitude first (a comma or a space between) |
| `46,7546 7,6296` | With decimal commas |
| `-33.8688, 151.2093` | South and west as negative numbers |
| `46.75460 N · 007.62960 E` | As Outpost shows them, e.g. copied from the context line |
| `N 46.7546 E 7.6296`, `7.6296 E 46.7546 N` | With letters, in any order |
| `46°45'16.6"N 7°37'46.6"E`, `46° 45.276' N 7° 37.776' E` | Degrees, minutes, seconds (or decimal minutes) |

Without letters, the first number is the latitude; if only the second one
can be (`151.2, -33.9`), they are swapped and the field says so. A place
outside the downloaded regions is shown without detail. **Save as place**
saves the spot as a [saved place](#saved-places), **Clear** removes the
mark. Escape closes the field.

## Measure distance

The ruler button in the map controls starts measuring: tap or click the
map to add points (up to 100), drag a point to move it. The panel at the
top shows:

- the **total length** of the line through the points,
- the **last leg**: its length and bearing (`060°`, from north,
  clockwise),
- **from your position** to the last point, with its bearing, while the
  map shows your position (the locate button; needs HTTPS on a phone).

Distances are along the earth's surface in a straight line (great
circle), not along roads or paths. **Undo** removes the last point,
**Clear** all of them; the ruler button or the close button ends
measuring. Nothing is saved.

## Mission waypoints

The map also shows the waypoints of every open mission (planning, ready
or active) from [Missions](17-missions.md), in the same shapes and colours
as on the mission's own map: a letter for the kind (M meeting point,
O objective, C camp, W water, ! danger), the mission's name and, when the
mission has a route, the stop number. Tap one for its details and **Open
mission**. Done and cancelled missions are not shown.

The pin button in the map controls (under the list button) shows and hides
this layer; the choice is remembered in each browser. Mission waypoints are
moved and edited on the Missions screen, not here.

## Search

Maps has no offline search for streets or addresses. The place search in
ADD REGION finds areas to download and needs internet. To find something
on the map offline, save it as a place and use the PLACES tab.

## Offline behaviour

Internet is needed only for the one-time setup and for each region
download (including the search for it). Everything else, the tiles, styles,
fonts and your places, comes from the Pi. Maps is part of Outpost itself
(no container of its own): when Outpost runs, Maps runs.
