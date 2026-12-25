#!/bin/sh
# Opens the app in Xcode. Sets the Xcode project up first when there isn't one yet, or when it's older
# than what it's made from: a pull that adds a Swift file or changes project.yml doesn't update it.
set -e
cd "$(dirname "$0")"
apple=src-tauri/gen/apple
made=$apple/zplayer-ios.xcodeproj/project.pbxproj

current() {
  [ -f "$made" ] && [ ! "$apple/project.yml" -nt "$made" ] || return 1
  for file in "$apple"/Sources/zplayer-ios/*.swift "$apple"/Shared/*.swift "$apple"/Widget/*.swift "$apple"/Tests/*.swift; do
    grep -q "$(basename "$file")" "$made" || return 1
  done
}

if ! current; then
  npm run project
  echo "The Xcode project was set up again: pick your Team in Xcode for both targets."
fi
exec npm run tauri -- ios build --open
