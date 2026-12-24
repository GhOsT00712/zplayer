#!/bin/bash
# Puts the tools `tauri ios init` looks for on a GitHub runner's PATH. Without them it asks Homebrew,
# which compiles them from source on Intel Macs and takes longer than the app itself.
set -euo pipefail
bin="$RUNNER_TEMP/ios-tools"
mkdir -p "$bin"

curl -fsSL --retry 3 -o "$bin/xcodegen.zip" https://github.com/yonaskolb/XcodeGen/releases/download/2.49.1/xcodegen.zip
echo "85a9fc411a8d0c1679093b9cd56f6cc4d6b360758eb8a0819cc730e10730f63b  $bin/xcodegen.zip" | shasum -a 256 -c
unzip -q "$bin/xcodegen.zip" -d "$bin"
echo "$bin/xcodegen/bin" >> "$GITHUB_PATH"

# Only for logs from a connected iPhone and for CocoaPods projects, and this build has neither
for tool in idevicesyslog pod; do
  command -v "$tool" || { printf '#!/bin/sh\nexit 0\n' > "$bin/$tool"; chmod +x "$bin/$tool"; }
done
echo "$bin" >> "$GITHUB_PATH"
