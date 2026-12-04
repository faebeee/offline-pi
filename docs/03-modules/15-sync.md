# Sync

Sync shares data between two outposts: board posts, the supplies list,
files, map regions and library books. You choose per device what it gets
and what it gives. It works over the network (both devices on the same
hotspot or LAN) or with a USB drive (a bundle), without internet.

The Sync screen (`/sync`) is for admins only.

## What can be shared

| Data | How it is shared |
|---|---|
| Board | Posts in both directions. A post changed on both devices keeps the later change. Deleting a post deletes it on the other device at the next sync. Pinning stays on each device. Posts from another device show `from <name>`. |
| Supplies | A read-only copy of the other device's stock, shown under Supplies as "Other devices". Your own list is never changed by a sync. |
| Files | New and changed files of the folders you choose. A file changed on both devices is kept twice: yours, and theirs as `name (from <device>).ext`. Deleted files are not deleted on the other device. |
| Maps | Whole regions: a region the other device has in a newer version replaces yours. And the places people added on the map (the markers with an emoji), in both directions: a place changed on both devices keeps the later change, a deleted place is deleted on the other device too. With **All** regions every place travels; with chosen regions only the places inside them. |
| Library | Whole books. A newer edition of a book you have is added. |
| Missions | The missions with **Share with paired outposts** on (per mission in [Missions](17-missions.md)), in both directions. A mission changed on both devices keeps the later change. |
| Notes | The notes with **Share with paired outposts** on (switched per note in [Notes](16-notes.md)), in both directions, with their nesting. A note changed on both devices keeps the later change. Deleting a shared note deletes it on the other device too. |

Map regions and books are big (hundreds of MB to many GB). The Maps and
Library modules download them in the background; a download that is cut off
continues where it stopped at the next sync. Maps and Library must be
running on the device that receives them.

## Pairing two devices

Two devices pair once. Pairing makes them trust each other: from then on
only these two can fetch from each other, and only what you allow.

1. On the first device, open Sync and press **Show a code**. It shows an
   8-character code, valid for 10 minutes.
2. On the second device, find the first one under **Nearby** and press
   **Pair**, or press **Enter a code** and type the first device's
   address. Then type the code. The address is what you open Outpost with
   on the first device, for example `10.42.0.1:8080` (the hotspot) or
   `192.168.1.20:8080`. A name like `outpost.local` only works when the
   second device is on the first device's hotspot.
3. Both devices now list each other under **Paired devices**.

The code never travels over the network: the devices prove to each other
that they know it, and agree on a secret only they have. A code can be used
once and allows 5 wrong tries.

### Nearby outposts

Every outpost announces itself on the networks it is on (multicast DNS,
like printers and speakers do) and listens for the others. **Nearby** on
the Sync screen lists the outposts it hears, with their address and a
warning when their version differs from this one. Paired devices it hears
get **on the network** on their card.

Being listed proves nothing: anyone on the network could announce a name.
Pairing still needs the code shown on the other device. When a paired
device turns up at a new address (a new hotspot address, another network),
this device checks there that it really is the paired device (it must know
the pairing secret) before it uses the new address.

Discovery works within one network: the devices must be on the same
hotspot or LAN, not just both online. Switch it off with
`SYNC_DISCOVERY=false` in `.env` (then pair by address); the screen says so
when it is off, or when another program holds port 5353 without sharing
it.

**Unpair** removes the other device on this side. Unpair it on both
devices; to share again, pair again.

## Choosing what is shared

Press **Sharing** on a paired device. Per kind of data:

- **Send**: this device gives it to the other one. For board, files, maps
  and library you choose **All** or single items: board kinds (notices,
  needs, offers, check-ins), Files folders, map regions, books.
- **Receive**: this device takes what the other one sends.

Each device decides for itself: data travels only when one side sends it
and the other receives it. A new pairing starts with everything off.

## Syncing

Press **Sync now** on a paired device. First a preview shows what would
come in: per kind of data what is new or changed, how much space it needs
and how much is free. Untick what you don't want this time, then start.

Sync now brings data **to this device** only. The other device gets this
device's data when someone presses Sync now there too, or by itself when it
has automatic sync on for this device (see below). Nothing ever changes on a
device unless someone pressed Sync now on it or turned on automatic sync
there.

While a sync runs, the screen shows what it is doing; **Cancel** stops it
after the current step. One sync runs at a time.

## Automatic sync

By default nothing syncs on its own. To sync with a device whenever the
two meet, turn on **Sync automatically** on its card. Then this device:

- syncs as soon as the other device is in reach: it looks for it every
  minute, and a device that gets in touch counts as seen too;
- syncs again every 15 minutes while they stay in reach
  (`SYNC_AUTO_MINUTES`);
- after its own sync, asks the other device to fetch back. The other device
  only does when it has automatic sync on as well, and at most every
  2 minutes.

The setting is per device and per side: turn it on on both devices for
data to flow both ways by itself. The card shows when the device was last
seen; runs started this way are marked "automatic". It follows the same
sharing settings as Sync now, including big map regions and books, so
choose them with that in mind.

## Bundles: sync with a USB drive

When the devices never meet on a network, carry the data on a drive.

**Export** on the first device:

- **for a paired device** (its card, Export): what you set to Send to it,
  signed so the other device can check it comes from you;
- or choose the kinds of data to export (all of each), unsigned.

The bundle lands in Files under `Sync/outpost-sync-<name>-<date>`. Copy it
to a USB drive: download it from Files, or copy the folder on the Pi
itself (see [Files](11-files.md) and [Storage](../02-installation/02-storage.md)).

**Import** on the second device: enter the bundle's folder, either in Files
(`Sync/outpost-sync-...`, after uploading it) or on the drive plugged into
the Pi (for example `/media/usb/outpost-sync-base-camp-20261129-1257`).
The preview shows where it comes from:

- **verified**: made for this device by a paired one, and unchanged;
- otherwise a warning: unsigned, or from a device that isn't paired. Import
  it only if you know where it comes from.

A bundle that claims to come from a paired device but was changed is
refused.

## Good to know

- **Both devices need the same version** of Outpost (`./update.sh`).
- **Clocks:** a sync refuses to run when the two devices' clocks differ by
  more than 10 minutes from what they were at pairing. Pair again if that
  happens (a Pi without internet can lose its time after a power cut).
- **Unencrypted on the network:** the data itself travels as is on your
  hotspot or LAN; only the pairing secret is protected. Every request is
  signed, so nobody else can fetch or change anything.
- **Deleted posts, notes, missions and places** are remembered for 180 days
  (`SYNC_TOMBSTONE_DAYS`, at most 20000 of each), so a sync doesn't bring
  them back. A device that hasn't synced for longer may bring old ones back.
- **Limits:** a device's answer may be at most 48 MB and a page at most 1000
  entries; a transfer that gets no data for a minute is given up (a large
  file may take as long as it needs). Notes and missions that would go past
  this device's `NOTES_MAX_MB`/`MISSIONS_MAX_MB`, or places past 20000, are
  skipped and counted as such.
- **Free space:** a sync skips data that doesn't fit, and says so.

## See also

- [Board](12-board.md), [Supplies](13-supplies.md), [Files](11-files.md)
- [Maps](02-maps.md), [Library](03-library.md), [Notes](16-notes.md), [Missions](17-missions.md)
- [Network and hotspot](../02-installation/03-network-and-hotspot.md)
