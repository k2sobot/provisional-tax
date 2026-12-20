#!/bin/sh
# Cents, then the page at 320, 360 and 390.
set -e
cd "$(dirname "$0")"
node test.js >/dev/null
python3 check.py
