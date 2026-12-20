# ZPLAYER for Android

## Set up the downloaded app

Use these steps if you installed the phone APK from the
[releases page](https://github.com/GhOsT00712/zplayer/releases/latest). To build the app yourself,
skip to [Build ZPLAYER for Android](#build-zplayer-for-android).

You need a 64-bit ARM phone with Android 7 or newer, a Spotify Premium account, and the Spotify app
installed and signed in on the phone.

ZPLAYER's sign-in screen walks you through this. **Open the Spotify dashboard** opens the page in
your browser, each value has a **copy** button, and the SHA-1 shown is the one of the APK you
installed. When you come back with the Client ID copied, ZPLAYER fills it in, or tap **paste**. The
same steps, if you'd rather follow them here:

1. Open the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) and create an app,
   or open the one you made for ZPLAYER on Windows.
2. Add this redirect URI exactly:

   ```text
   io.zplayer.android://callback
   ```

3. Tick **Web API** and **Android**. Under **Android packages**, add this package name and SHA-1
   fingerprint, then save:

   ```text
   io.zplayer.android
   8B:11:F4:1A:52:8E:8B:BF:E7:DE:81:C5:EF:83:13:2A:12:43:E6:B6
   ```

4. If you'll listen with a different Spotify account than the one that owns the developer app, add
   its name and email under **User Management**. Spotify allows 5 people per app in Development Mode,
   so each person beyond that needs their own app and Client ID.
5. Copy the app's **Client ID** (not the client secret), enter it on ZPLAYER's sign-in screen and
   approve access.

After you approve access, ZPLAYER makes one test call to Spotify before it loads your library, so
setup problems show on the sign-in screen with the fix:

| Spotify says | What to fix |
| --- | --- |
| "Invalid redirect URI" in the browser | Add the redirect URI in step 2 exactly, and save. |
| "Invalid client" in the browser, or ZPLAYER says it doesn't recognise the Client ID | Copy the Client ID again from the app's page. |
| ZPLAYER says the account isn't added to your developer app | Add that account under **User Management** (step 4). |
| ZPLAYER says "Spotify doesn't recognise this app" | Check the package name and SHA-1 in step 3. |

The fingerprint above is for the APKs on the releases page; an APK you build yourself has a
different one, which the sign-in screen shows.

### One Client ID for your phone and Windows

One developer app can serve both. In the same app, also tick **Web Playback SDK** and add the Windows
redirect URI `http://127.0.0.1:17654/callback`, then enter the same Client ID in ZPLAYER for Windows.
Your TV signs in through this phone, so it needs nothing more.

## Build ZPLAYER for Android

The Tauri v2 app packages the phone UI from `../frontend`. The app reads your
library through the Spotify Web API and controls playback through the Spotify Android app.

- **Screens:** `../frontend/src` is the only frontend. `npm --prefix ../frontend run build:app`
  builds just the phone page into `../frontend/dist-app`, and Tauri packages that. The review
  page and the mock's stand-in bars and edge swipe aren't used here.
- **Native side.** `src-tauri/` contains Rust and the customized Android Studio project in
  `src-tauri/gen/android/`.
  `gen/android/app/src/main/java/io/zplayer/android/MainActivity.kt` makes the app full screen
  (status bar hidden, edge to edge, drawn under the camera cutout) and reports the gesture bar's
  height to the page.
- **Back:** Android's back gesture reaches the page through Tauri's `onBackButtonPress`
  (`../frontend/src/platform/android.ts`). It closes up next, then now playing, then the page;
  on home it leaves the app; on the lock screen it does nothing.

### Build and install

Install Node.js 22.12 or newer, JDK 17 or newer, Android SDK Platform 37,
Android platform tools, NDK `29.0.14206865`, and Rust with the
`aarch64-linux-android` target.

Download `spotify-app-remote-release-0.8.0.aar` from the
[Spotify Android SDK release](https://github.com/spotify/android-sdk/releases/tag/v0.8.0-appremote_v2.1.0-auth).
Create `src-tauri/gen/android/app/libs/` and place the file there. The pinned
artifact has SHA-256 `b5a6dd880eaf01f63a871cba9ef7af77c341f8a94ffc8fdf2e9021f9a9d4c198`.

From the repository root in PowerShell, run:

```powershell
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:NDK_HOME = "$env:ANDROID_HOME\ndk\29.0.14206865"
npm ci
npm run build:android
adb install -r android\app\src-tauri\gen\android\app\build\outputs\apk\arm64\debug\app-arm64-debug.apk
```

`npm run apk` (`scripts/build-apk.mjs`) builds a debug APK for 64-bit ARM phones (most phones from
the last several years). Tauri links the Rust library in with a symbolic link, which Windows only
allows in Developer Mode; without it, the script copies the library in and runs Gradle itself.
For an x86_64 emulator, run `npx tauri android build --apk --debug --target x86_64` instead.

### Signed release APK

A release APK must be signed with your own key. Create a keystore once and keep it (and its passwords)
outside Git; if you lose it, nobody can update an installed app.

```powershell
keytool -genkeypair -keystore $env:USERPROFILE\.zplayer\zplayer-release.jks -alias zplayer `
  -keyalg RSA -keysize 2048 -validity 10000
```

Then create `src-tauri/gen/android/keystore.properties` (it is git-ignored):

```text
storeFile=C:/Users/you/.zplayer/zplayer-release.jks
storePassword=...
keyAlias=zplayer
keyPassword=...
```

Run `npm run apk:release --workspace zplayer-android-app` from the repository root. The signed APK is
`src-tauri/gen/android/app/build/outputs/apk/arm64/release/app-arm64-release.apk`. Register the
key's SHA-1 (`keytool -list -v -keystore <file>`) with package `io.zplayer.android` in the Spotify
dashboard. A release-signed APK cannot be installed over a debug-signed one; uninstall first.

### Connect Spotify to your own build

Install and sign into Spotify on the phone. Use a Spotify Premium account and a
Spotify developer app with the Web API enabled. Add `io.zplayer.android://callback`
as a redirect URI. In **Android packages**, add package `io.zplayer.android`
and the SHA-1 fingerprint of the certificate used to sign your APK, then save.
Run `gradlew.bat signingReport` from `src-tauri/gen/android` to inspect signing
fingerprints after setting up the build. Enter your developer app's Client ID
on ZPLAYER's sign-in screen.
