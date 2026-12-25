# ZPLAYER

ZPLAYER is a Spotify player with apps for Windows, Mac, Android phones, iPhone and Android TV built with Tauri v2 and React.

- [Windows setup and build](desktop/README.md)
- [Mac setup and build](desktop/README.md#mac)
- [Android setup and build](android/app/README.md), including [Spotify setup for the downloaded app](android/app/README.md#set-up-the-downloaded-app)
- [iPhone setup and build](ios/README.md)
- [Android TV setup and pairing](tv/README.md)
- [Android browser preview](android/README.md)

## Workspace

| Directory | Contents |
| --- | --- |
| `android/` | Tauri Android app, Kotlin Spotify bridge, and portrait frontend |
| `ios/` | Tauri iPhone app and Swift Spotify bridge, using the frontend in `android/frontend/` |
| `tv/` | Android TV app with remote navigation, QR pairing and Spotify Connect |
| `shared/desktop-ui/` | Shared Windows and TV screens |
| `desktop/` | Tauri Windows and Mac app in `app/src-tauri/` and desktop frontend in `src/` |
| `shared/theme/` | React components and CSS imported by all three frontends as `@zplayer/theme` |
| `shared/library/` | `@zplayer/library`: your library (liked songs and playlist songs), sync, likes, history, search and playback contract, plus React hooks |
| `shared/spotify-auth/` | Rust crate for Spotify sign-in, token refresh, the API proxy and scopes |

Run `npm ci` at the repository root to install all JavaScript workspaces from
one lockfile. Run `npm run typecheck` to check all frontends. After installing
the platform prerequisites, run `npm run build:android` or `npm run build:tv` for a debug APK or
`npm run build:windows` for a Windows installer. On a Mac, `npm run build:mac` makes the Mac app.

## What goes in Git

| Keep | Purpose |
| --- | --- |
| React, TypeScript, CSS, Rust and Kotlin source | App behavior and UI |
| npm and Cargo manifests and lockfiles, Tauri config and capabilities | Dependency versions, bundling and permissions |
| Android Gradle files, wrapper scripts and wrapper JAR, manifest and resources | Build the customized Android project in `android/app/src-tauri/gen/android/` |
| App icons, Android's Selawik font and its license | Assets used by the apps |
| Shared theme, OAuth helpers, and Android preview data | Build all three apps without the separate design mock |

The ignore rules exclude dependency folders, generated bindings and build output, SDK downloads, local machine settings, credentials, signing keys, workspace notes, the original proof of concept, and design screenshots.

Each person supplies the Client ID of their own Spotify developer app at sign-in; the sign-in screens
walk through getting one, and one Client ID covers Windows, the Mac and the phone. Spotify allows 5 people
per Client ID in Development Mode. Android also needs the [App Remote SDK from Spotify](https://github.com/spotify/android-sdk/releases/tag/v0.8.0-appremote_v2.1.0-auth) and a Spotify dashboard entry for the app's signing certificate.

## Distributing builds

Attach signed Android phone and TV APKs and a Windows installer and a Mac disk image to a [GitHub Release](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases) when they are ready to distribute. Keep signing keys and build outputs outside Git. The Android build commands above produce debug APKs. Every push to `main` builds all four release packages and checksums in GitHub Actions and publishes them as a new release.
