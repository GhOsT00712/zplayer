#!/bin/bash
# Installs the app from a DMG, opens it and checks that the page ran. Used by .github/workflows/mac.yml.
# usage: mac-smoke.sh <dmg> <screenshot folder>
set -euo pipefail
dmg="$1"; shots="$2"
mkdir -p "$shots"
work=$(mktemp -d)
hdiutil attach -nobrowse -readonly -mountpoint "$work/dmg" "$dmg" > /dev/null
cp -R "$work/dmg/ZPLAYER.app" "$work/ZPLAYER.app"
hdiutil detach "$work/dmg" > /dev/null
app="$work/ZPLAYER.app"

codesign --verify --deep --strict --verbose=2 "$app"
lipo -archs "$app/Contents/MacOS/zplayer"

open "$app"
trap 'pkill -x zplayer || true' EXIT
# The page asks Rust for this server when the default origin can't play DRM audio, so an answer
# here means that the webview, the page and the Rust commands all work.
for _ in $(seq 30); do
  curl -fs -o /dev/null http://127.0.0.1:17653/ && up=1 && break
  sleep 1
done
sleep 5
screencapture -x "$shots/start.png"
pgrep -x zplayer > /dev/null || { echo "ZPLAYER closed by itself"; exit 1; }
[ "${up:-}" = 1 ] || { echo "The page never asked for its local server"; exit 1; }

# Diagnostics shows the DRM results. Clicking needs accessibility access, so a miss isn't a failure.
osascript > "$shots/diagnostics.txt" 2>&1 <<'A' || true
tell application "System Events" to tell process "zplayer"
  set frontmost to true
  repeat with e in (entire contents of window 1)
    try
      if role of e is "AXButton" and (name of e is "open diagnostics" or description of e is "open diagnostics") then
        perform action "AXPress" of e
        exit repeat
      end if
    end try
  end repeat
  delay 7
  set found to ""
  repeat with e in (entire contents of window 1)
    try
      if role of e is "AXStaticText" then set found to found & (value of e as text) & linefeed
    end try
  end repeat
  return found
end tell
A
cat "$shots/diagnostics.txt"
screencapture -x "$shots/diagnostics.png"
