#!/bin/bash
# Copies dist/Job Search AI.app to /Applications, replacing an older copy (quits it first).
set -euo pipefail
cd "$(dirname "$0")/.."
SRC="dist/Job Search AI.app"
DEST="/Applications/Job Search AI.app"
[ -d "$SRC" ] || { echo "Run 'npm run build' first."; exit 1; }

# The main process only: its helpers have longer paths, and they and the server stop with it.
running() { pgrep -u "$(id -u)" -f "^$DEST/Contents/MacOS/Job Search AI\$" || true; }

# SIGTERM is a normal quit here (see src/main.js). AppleScript's "quit" can fail while the app is running.
PIDS="$(running)"
if [ -n "$PIDS" ]; then
  echo "Closing the running app..."
  kill $PIDS 2>/dev/null || true
  # The app gives its server up to 8 seconds to stop, so wait longer than that.
  for _ in $(seq 1 40); do
    [ -n "$(running)" ] || break
    sleep 0.5
  done
  if [ -n "$(running)" ]; then
    echo "Job Search AI is still running, so nothing was replaced. Quit it from its menu bar icon, then run this again." >&2
    exit 1
  fi
fi

rm -rf "$DEST"
ditto "$SRC" "$DEST"
xattr -dr com.apple.quarantine "$DEST" 2>/dev/null || true
echo "Installed $DEST"
[ -z "$PIDS" ] || echo "The old version was closed. Open Job Search AI again to use the new one."
