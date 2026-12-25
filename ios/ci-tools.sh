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

# On an Intel Mac, Tauri asks xcodebuild for a simulator *named* "Any iOS Simulator Device", which
# Xcode 26 no longer accepts. This asks for the same thing in the way it does.
if [ "$(uname -m)" = x86_64 ]; then
  cat > "$bin/xcodebuild" <<'SH'
#!/bin/bash
args=()
for arg in "$@"; do
  case "$arg" in
    *"Any iOS Simulator Device"*) arg='generic/platform=iOS Simulator' ;;
  esac
  args+=("$arg")
done
exec /usr/bin/xcodebuild "${args[@]}"
SH
  chmod +x "$bin/xcodebuild"
fi
