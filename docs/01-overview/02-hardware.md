# Hardware

outpost runs on a Raspberry Pi or any Linux machine with Podman. A Mac
works for development, see [macOS](../02-installation/04-macos.md). This page
covers what to plan for on a Pi.

## Raspberry Pi

A Raspberry Pi 5 gets the most out of outpost. Other models and other
Linux machines work too, but the System screen shows fewer readings there: the
input voltage, the power supply's negotiated current and the RP1 chip
temperature come from Pi 5 hardware. On a machine that is not a Pi, the
voltage and throttling readings are missing altogether.

Installing downloads ready-made images built for 64-bit Pis, so it takes a
few minutes. Only when there are none for your version (local changes, a
fork) are they built on the Pi, which takes 10 to 30 minutes the first
time.

For the optional [Assistant](../03-modules/18-assistant.md) (a language
model on the Pi, with Ollama installed on the Pi), take the 8 GB Pi 5:
small models (up to about 3B) need 1 to 3 GB of memory while they answer,
and keep the CPU busy meanwhile.

## SD card or SSD

The system and outpost itself live on the SD card. The question is where
the data goes:

| Data | Size | Where |
|---|---|---|
| Dashboard history, module state | under 1 MB | SD card is fine |
| Map fonts and sprites | about 100 MB | SD card is fine |
| Map regions | from MB to many GB | SSD recommended |
| Library books | from MB to hundreds of GB | SSD recommended |

An SSD on USB gives you much more room and handles constant writes better
than an SD card. But it only helps if it gets enough power (next section).
How to point the data at an SSD is on [Storage and SSD](../02-installation/02-storage.md).

## Power supply

Use a power supply that can deliver what the Pi and everything on its USB
ports need. This matters more than it seems.

A real-world case from this project: a Pi 5 ran on a 3 A USB-C supply with
an external USB SSD. The Pi 5 then limits all USB ports together to
600 mA. Under sustained writes (map and book downloads) the SSD dropped off
the USB bus again and again, and downloads failed. The data had to be moved
back to the SD card to work reliably.

To avoid this:

- Use the official Raspberry Pi power supply for your model. For a Pi 5
  that is the 27 W (5 V, 5 A) supply, which lets the USB ports deliver up
  to 1.6 A.
- Or give the SSD its own power: a powered USB hub, or an SSD enclosure
  with its own power supply.

The **System** screen shows whether power is a problem. Its health banner
reports under-voltage or throttling, now or since boot. The Power card
shows the input voltage, the current the supply negotiated and the USB
current limit (600 mA or 1.6 A). The Power events list records when
under-voltage or throttling started and ended. See
[System](../03-modules/05-system.md).

If the voltage and throttle readings are missing, your user is probably not
allowed to open the Pi's firmware device. `install.sh` prints the fix (add
your user to the device's group, usually `video`).

## Wi-Fi and hotspot

Phones and laptops reach outpost over the network the Pi is on: your
home Wi-Fi, Ethernet, or a hotspot the Pi opens itself. When there is no
known Wi-Fi around (outdoors, during an outage), the optional
`host/hotspot-pi` utility makes the Pi open its own Wi-Fi hotspot at boot.
See [Network and hotspot](../02-installation/03-network-and-hotspot.md).

## See also

- [Storage and SSD](../02-installation/02-storage.md)
- [Troubleshooting](../04-operations/05-troubleshooting.md)
