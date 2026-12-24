#!/bin/bash
# Installs the app from a DMG, opens it and checks that the sign-in screen appears. Used by .github/workflows/mac.yml.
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

trap 'pkill -x zplayer || true' EXIT

# Opens diagnostics through the accessibility tree and prints all text on the page.
read_page() {
  osascript 2>&1 <<'A' || true
tell application "System Events" to tell process "zplayer"
  set frontmost to true
  set found to ""
  repeat with e in (entire contents of window 1)
    try
      if role of e is "AXStaticText" then set found to found & (value of e as text) & linefeed
    end try
  end repeat
  repeat with e in (entire contents of window 1)
    try
      if role of e is "AXButton" and (name of e is "open diagnostics" or description of e is "open diagnostics") then
        perform action "AXPress" of e
        exit repeat
      end if
    end try
  end repeat
  delay 7
  set found to found & "--- diagnostics ---" & linefeed
  repeat with e in (entire contents of window 1)
    try
      if role of e is "AXStaticText" then set found to found & (value of e as text) & linefeed
    end try
  end repeat
  return found
end tell
A
}

# Once on the origin the app picks for itself, once on its local server.
failed=0
for run in default loopback; do
  echo "== $run =="
  env=(); [ "$run" = loopback ] && env=(--env ZPLAYER_FORCE_LOOPBACK=1)
  open -n ${env[@]+"${env[@]}"} --stdout "$shots/$run.log" --stderr "$shots/$run.log" "$app"
  sleep 12
  screencapture -x "$shots/$run.png"
  read_page | tee "$shots/$run.txt"
  screencapture -x "$shots/$run-diagnostics.png"
  curl -s -o /dev/null -w 'local server: %{http_code}\n' http://127.0.0.1:17653/ || true
  cat "$shots/$run.log" 2>/dev/null || true
  pgrep -x zplayer > /dev/null || { echo "ZPLAYER closed by itself"; failed=1; }
  grep -qi "connect spotify" "$shots/$run.txt" || { echo "The sign-in screen didn't appear"; failed=1; }
  pkill -x zplayer || true
  sleep 2
done
exit $failed
