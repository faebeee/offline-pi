#!/usr/bin/env bash
# Renders the app icons in public/ from mark.svg (rsvg-convert, from librsvg).
# The PNGs are checked in: run this after changing mark.svg.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"
out=../public
command -v rsvg-convert >/dev/null || { echo "rsvg-convert is missing (apt install librsvg2-bin / brew install librsvg)" >&2; exit 1; }

# maskable: the launcher crops to a circle or squircle, so the mark shrinks
# into the safe zone (the middle 80 %)
sed 's|<g fill="none"|<g transform="translate(256 256) scale(.78) translate(-256 -256)" fill="none"|; s|<rect x="236"|<rect transform="translate(256 256) scale(.78) translate(-256 -256)" x="236"|' mark.svg > "$out/icon-maskable.svg.tmp"

rsvg-convert -w 192 -h 192 mark.svg -o "$out/icon-192.png"
rsvg-convert -w 512 -h 512 mark.svg -o "$out/icon-512.png"
rsvg-convert -w 180 -h 180 mark.svg -o "$out/apple-touch-icon.png"
rsvg-convert -w 512 -h 512 "$out/icon-maskable.svg.tmp" -o "$out/icon-maskable-512.png"
rm -f "$out/icon-maskable.svg.tmp"
cp mark.svg "$out/favicon.svg"
