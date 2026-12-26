# ZPLAYER TV

The TV app installs separately as `io.zplayer.tv`. It uses the shared desktop screens, theme, library and Spotify authentication. Spotify Connect plays on a selected device. To use the TV speakers, install Spotify on the TV and sign in with the same Spotify account.

## Build and test

Run these from the repository root with Node 22.12+, the Android app's JDK and SDK setup, and the Rust target `armv7-linux-androideabi`. The TV build does not use Spotify App Remote.

- `npm ci`
- `npm run preview:tv` runs the interface with sample data and silent playback.
- `npm test -w zplayer-tv-frontend` exercises navigation in Chrome. Set `TV_BROWSER=msedge` to use Edge.
- `npm run build:tv` builds the ARMv7 debug APK at `tv/app/src-tauri/gen/android/app/build/outputs/apk/arm/debug/app-arm-debug.apk`.
- `npm run apk -w zplayer-tv-app -- --emulator` targets x86_64.
- `npm run build:android` builds the companion phone APK. Follow the [phone prerequisites](../android/app/README.md) for App Remote.

For a signed APK, follow the [Android signing instructions](../android/app/README.md#signed-release-apk) using `tv/app/src-tauri/gen/android/keystore.properties` and run `npm run apk:release -w zplayer-tv-app`. Android requires matching signatures for upgrades. Switching from a debug install to the release requires uninstalling the debug app and pairing again.

## Pair using the ZPLAYER Android app

Use the scanner in ZPLAYER. No PC or ADB connection is needed for pairing. The [legacy browser relay](relay/README.md) is for older builds only.

1. Put both devices on the same local IPv4 network. Sign in to ZPLAYER on the phone.
2. Open ZPLAYER TV and select **show code**.
3. On the phone, choose **settings → connect TV**, grant camera and local network access if prompted, scan your own TV and approve Spotify.
4. In TV settings, select a playback device. If the TV is missing, choose **open Spotify**, start playback there, and return. Restricted devices cannot be selected.

The QR code expires after five minutes. Back cancels it. The TV generates its own PKCE verifier. The phone uses the existing registered callback and sends the authorization code over a local TLS socket pinned to the QR certificate fingerprint. The TV exchanges the code and stores the refresh credential encrypted with an Android Keystore key. No hosted pairing server is required.

The phone decides which Spotify permissions the TV gets. After an update that adds one, update the phone app first, then sign out on the TV and pair again.

## Remote

Use the D-pad to move, OK to activate and Back to dismiss a layer or leave home. Right on a song focuses its heart. Left and Right on a seek bar move ten seconds. The full-screen mosaic hides controls after five seconds. Media keys control playback and volume keys stay with Android.

For a device regression check, pair, restart the TV app, confirm the library returns, play a song, switch speakers, and verify that the mini-player shows the active destination. Test search, liking and returning to a scrolled list using only the remote.
