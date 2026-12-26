# ZPLAYER

[![Release build](https://github.com/GhOsT00712/zplayer/actions/workflows/release.yml/badge.svg?branch=main)](https://github.com/GhOsT00712/zplayer/actions/workflows/release.yml)
[![Latest release](https://img.shields.io/github/v/release/GhOsT00712/zplayer)](https://github.com/GhOsT00712/zplayer/releases/latest)

A Spotify player in the style of the Zune HD, for Windows, Mac, iPhone, Android phones and Android TV.
Built with Tauri v2 and React.

<a href=".github/screenshots/zplayer.jpg"><img src=".github/screenshots/zplayer.jpg" width="100%" alt="ZPLAYER on a Mac, a TV and an iPhone"></a>

<table>
  <tr>
    <td width="50%"><a href=".github/screenshots/now-playing.jpg"><img src=".github/screenshots/now-playing.jpg" width="100%" alt="Now playing on Windows and iPhone: the artist and song above the cover"></a></td>
    <td width="50%"><a href=".github/screenshots/up-next.jpg"><img src=".github/screenshots/up-next.jpg" width="100%" alt="Up next on Mac and Android: the next songs and the playlist they come from"></a></td>
  </tr>
  <tr>
    <td width="50%"><a href=".github/screenshots/new-muzic.jpg"><img src=".github/screenshots/new-muzic.jpg" width="100%" alt="New muzic on Mac and iPhone: last week's songs and albums"></a></td>
    <td width="50%"><a href=".github/screenshots/from-spotify.jpg"><img src=".github/screenshots/from-spotify.jpg" width="100%" alt="Spotify's own playlists on Mac, and Discover Weekly open on iPhone"></a></td>
  </tr>
  <tr>
    <td width="50%"><a href=".github/screenshots/album-wall.jpg"><img src=".github/screenshots/album-wall.jpg" width="100%" alt="The album wall on a full-screen desktop and the Android lock screen"></a></td>
    <td width="50%"><a href=".github/screenshots/library.jpg"><img src=".github/screenshots/library.jpg" width="100%" alt="Albums on Windows and playlists on Mac"></a></td>
  </tr>
  <tr>
    <td width="50%"><a href=".github/screenshots/android-tv.jpg"><img src=".github/screenshots/android-tv.jpg" width="100%" alt="The home screen and now playing on Android TV"></a></td>
    <td width="50%"><a href=".github/screenshots/colours.jpg"><img src=".github/screenshots/colours.jpg" width="100%" alt="ZPLAYER on eight phones, each in a different accent colour, half of them in the light theme"></a></td>
  </tr>
</table>

The screenshots use a sample library with made-up artists and covers.

- [Install](#install): download the app and connect Spotify
- [Build from source](#build-from-source): make the apps yourself

## Install

You need **Spotify Premium**. Download the file for your device from the
[latest release](https://github.com/GhOsT00712/zplayer/releases/latest):

| Device | File | Needs |
| --- | --- | --- |
| [Windows](#windows) | `…_windows-x64-setup.exe` | Windows 10 or 11, x64 |
| [Mac](#mac) | `…_macos-universal.dmg` | macOS 13 or newer, Apple silicon or Intel |
| [iPhone](#iphone) | `…_ios-unsigned.ipa` | iOS 17 or newer, the Spotify app, your Apple ID to sign it |
| [Android phone](#android-phone) | `…_android-arm64.apk` | Android 7 or newer, 64-bit ARM, the Spotify app |
| [Android TV](#android-tv) | `…_android-tv-armv7.apk` | Android 7 or newer, and ZPLAYER on a phone to sign in |

### Windows

1. Run the installer. It isn't code-signed, so SmartScreen may warn you: choose **More info → Run anyway**.
2. Open ZPLAYER and [connect Spotify](#connect-spotify).

### Mac

1. Open the `.dmg` and drag ZPLAYER to **Applications**.
2. Open ZPLAYER. It isn't notarized by Apple, so macOS stops it the first time.
3. Go to **System Settings → Privacy & Security**, scroll down and choose **Open Anyway**.
4. [Connect Spotify](#connect-spotify).

### iPhone

ZPLAYER isn't in the App Store, and an iPhone won't open the IPA as it is.

1. Install the Spotify app on the iPhone and sign in.
2. Sign and install the IPA with your own Apple ID, using a tool such as [AltStore](https://altstore.io/)
   or [Sideloadly](https://sideloadly.io/). If you have a Mac, you can
   [install it with Xcode](ios/README.md#install-it-from-a-mac) instead.
3. If the iPhone asks, trust yourself under **Settings → General → VPN & Device Management** and turn on
   **Settings → Privacy & Security → Developer Mode**.
4. [Connect Spotify](#connect-spotify).

With a free Apple ID the app expires after 7 days. Sign it again to renew it.
[What works differently on iPhone](ios/README.md#what-works-differently-from-android).

### Android phone

1. Install the Spotify app on the phone and sign in.
2. Open the APK on the phone, and allow installs from that source if Android asks.
3. [Connect Spotify](#connect-spotify).

### Android TV

1. Install the APK on the TV. To play through the TV's speakers, install Spotify on the TV too.
2. Put the TV and a phone with ZPLAYER on the same network, and sign in on the phone.
3. On the TV choose **show code**. On the phone choose **settings → connect TV** and scan it.

More in the [TV guide](tv/README.md#pair-using-the-zplayer-android-app).

### Connect Spotify

ZPLAYER uses a Spotify developer app of your own, which is free to make. The sign-in screen walks you
through it, with a copy button for each value:

1. Open the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) and create an app.
2. Add the settings for each device you use. One app covers them all:

   | Device | Redirect URI | Tick | Also add |
   | --- | --- | --- | --- |
   | Windows, Mac | `http://127.0.0.1:17654/callback` | Web API, Web Playback SDK | |
   | iPhone | `io.zplayer.ios://callback` | Web API, iOS | The bundle ID shown on the sign-in screen |
   | Android phone | `io.zplayer.android://callback` | Web API, Android | Package `io.zplayer.android` and the SHA-1 shown on the sign-in screen |
   | Android TV | Signs in through your phone | | |

3. Copy the app's **Client ID** (not the client secret) into ZPLAYER and approve access.

To let someone else use your Client ID, add their Spotify account under **User Management**. Spotify
allows 5 people per app. If sign-in fails, see the fixes for
[Windows and Mac](desktop/README.md#set-up-spotify-once) or [Android](android/app/README.md#set-up-the-downloaded-app).

## Build from source

Every app needs [Node.js](https://nodejs.org/) 22.12 or newer and [Rust](https://rustup.rs/) stable.
Get the code and install the JavaScript packages once, from the repository root:

```sh
git clone https://github.com/GhOsT00712/zplayer
cd zplayer
npm ci
```

Then install what your platform needs and run its command from the repository root:

| App | Also install | Command | Result |
| --- | --- | --- | --- |
| [Windows](desktop/README.md#build-the-installer) | Visual Studio Build Tools with **Desktop development with C++** | `npm run build:windows` | Installer |
| [Mac](desktop/README.md#mac) | On a Mac: Xcode command line tools and both Mac Rust targets | `npm run build:mac` | Universal `.dmg` |
| [iPhone](ios/README.md#install-it-from-a-mac) | On a Mac: Xcode, XcodeGen, libimobiledevice, CocoaPods and the `aarch64-apple-ios` Rust target | `npm run build:ios` | Unsigned `.ipa` |
| [Android phone](android/app/README.md#build-and-install) | JDK 17 or newer, Android SDK 37, NDK 29, the `aarch64-linux-android` Rust target and Spotify's App Remote library | `npm run build:android` | Debug APK |
| [Android TV](tv/README.md#build-and-test) | JDK 17 or newer, Android SDK 37, NDK 29 and the `armv7-linux-androideabi` Rust target | `npm run build:tv` | Debug APK |

Each link has the full setup, including exact versions and
[signing an APK for release](android/app/README.md#signed-release-apk).

### Work on the code

| Command | What it does |
| --- | --- |
| `npm run typecheck` | Checks the TypeScript in every app |
| `npm run tauri --workspace zplayer -- dev` | Runs the Windows or Mac app |
| `npm run preview:android` | Opens the [phone screens in a browser](android/README.md) |
| `npm run preview:tv` | Opens the TV screens in a browser with sample data |

| Directory | Contents |
| --- | --- |
| `desktop/` | Windows and Mac app |
| `android/` | Android phone app, and the phone screens the iPhone shares |
| `ios/` | iPhone app and its Swift Spotify bridge |
| `tv/` | Android TV app with remote navigation and QR pairing |
| `shared/desktop-ui/` | Screens shared by the desktop and TV apps |
| `shared/theme/` | `@zplayer/theme`: components and CSS for every app |
| `shared/library/` | `@zplayer/library`: library sync, likes, history, search and the playback contract |
| `shared/spotify-auth/` | Rust crate for Spotify sign-in, token refresh and the API proxy |

Keep signing keys, credentials and build output out of Git; `.gitignore` covers the usual ones.

### Releases

Every push to `main` builds all five apps and publishes them as a new public release, but only if every
build passes. The version is the next patch number. For a bigger jump, raise `version` in the
`tauri.conf.json` files. To write the release notes yourself, add `.github/release-notes/v<version>.md`;
otherwise GitHub lists the merged pull requests. See [release.yml](.github/workflows/release.yml).
