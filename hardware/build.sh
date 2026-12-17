#!/bin/sh
set -eu
cd "$(dirname "$0")"
python3 schematic.py
f=NaOH_Pi5_RS485_GPIO
"${RSVG_CONVERT:-rsvg-convert}" -f pdf "$f.svg" -o "$f.pdf"
