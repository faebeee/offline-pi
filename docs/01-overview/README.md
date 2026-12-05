# Overview

Outpost is one self-hosted app for a Raspberry Pi that keeps working
without internet. It bundles offline maps, an emergency-knowledge library,
shared files, a notice board, a supplies list and a dashboard for the Pi
itself. You reach all of it on one port, in one
web app, from any browser on the same network or on the Pi's own Wi-Fi
hotspot.

## Who it is for

Outpost is for people who want useful information and a shared place to
coordinate when the internet or the phone network is gone: a household
preparing for outages, a cabin or boat without coverage, a group on the
Pi's own Wi-Fi. You set it up once while you still have internet, and
from then on it runs on its own.

You need a little comfort with a Linux terminal for the setup (cloning a
Git repository, running a script). Day to day, everything happens in the
browser.

## What works offline

Once installed and filled with content, nothing needs the internet:

- Maps you downloaded: pan, zoom and search places.
- Books you downloaded in the Library: Wikipedia, medical and survival
  guides, with full-text search.
- Shared files, Board posts and the Supplies list.
- The System and Logs screens.

You need internet for the installation itself (container images, code
dependencies, map fonts), and whenever you download new map regions or
books. The [Outpost OS image](../02-installation/05-os-image.md) and an
[install package](../02-installation/01-install.md#from-an-install-package)
install without it; see [Ways to install](../02-installation/README.md#ways-to-install).

## Modules

Outpost is made of modules. Core (the dashboard, System and Logs) always
runs. The other modules are chosen when you install and switched on and off
on the home page.

| Module | Screen | What it does |
|---|---|---|
| Home | `/` | The dashboard: condition, map, alerts, system health, log, board, missions and supplies. |
| Maps | `/maps` | Self-hosted vector maps: download a region once, then pan, zoom and search without internet. |
| Network | `/network` | Who is on the Pi's Wi-Fi hotspot: MAC address, vendor, IP, signal; block and unblock devices. |
| Files | `/files` | A shared folder on the Pi: upload, download and share files with everyone on its network. |
| Board | `/board` | Notice board: news, needs, offers and check-ins of everyone on the Pi's network. |
| Supplies | `/supplies` | Your emergency stock: what, how much, where, best-before dates, and how long the water lasts. |
| Library | `/library` | Offline Wikipedia, medical and survival guides (Kiwix). You choose the books on the Library screen. |
| System | `/system` | Pi health: temperature, input voltage, throttling, CPU, memory, storage, network, containers. |
| Logs | `/logs` | Log lines of core and every installed module, live and filterable. |
| Info | `/info` | This documentation. |
| Settings | `/settings` | Every setting of the Pi, the data folders and their size. Read only. |
| Diagnostics | `/diagnostics` | What works and what does not: modules, folder permissions, free space, the USB drive, power. With a fix for each problem. |
| Users | `/users` | The accounts that can log in, and who is an admin. Admins only. |
| Connect | `/connect` | QR codes to join the Wi-Fi and open Outpost, a poster to print, the secure connection (HTTPS), and installing Outpost as an app. |
| Assistant | `/assistant` | Questions to a language model through the Ollama installed on the Pi, without internet. Shown when Ollama is set up. |
| Notes | `/notes` | Notes in a tree, with simple formatting. Single notes can be shared with other outposts. |
| Missions | `/missions` | Plan a trip or an operation: briefing, waypoints on the map, timetable, team, checklist, comms, risks. Printable. |
| Sync | `/sync` | Share board posts, supplies, files, maps and books with another outpost, over the network or on a USB drive. Admins only. |

The pages of [chapter 3](../03-modules/README.md) explain each screen.

## Pages

- [How it works](01-how-it-works.md): core and modules, one port, installed
  versus running, data directories, the web app.
- [Hardware](02-hardware.md): which Pi, SD card or SSD, power supply,
  Wi-Fi.
