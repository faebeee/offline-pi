# Installation

You install Outpost with one script, `install.sh`, from a Git clone of
the project. It checks the system, asks a few questions, builds the
container images and starts everything. The same script is also how you
change the installation later: add or remove modules, reconfigure one, or
move data to another disk.

The installation needs internet access. Once it is done and you have
downloaded the maps and books you want, Outpost runs without it. The
[Outpost OS image](05-os-image.md) needs none at all: write it to a card,
start the Pi, and it installs Outpost from what is on the card.

## Pages

- [Install](01-install.md): requirements, the one-line install and what `install.sh` asks,
  the first start, re-running it.
- [Storage and SSD](02-storage.md): every data directory, what grows where,
  moving data to an SSD.
- [Network and hotspot](03-network-and-hotspot.md): port, who can reach
  Outpost, accounts, the Wi-Fi hotspot fallback.
- [Outpost OS image](05-os-image.md): a card ready for a Raspberry Pi,
  installed at its first start without internet.
- [macOS (development)](04-macos.md): what differs when you run Outpost
  on a Mac.
