# ZPLAYER for iPhone

The iPhone app has the same screens as the [Android phone app](../android/README.md): it packages the
same frontend, `android/frontend/`, so a change there changes both. It plays through the Spotify app on
the phone and reads your library through the Spotify Web API.

You need an iPhone with iOS 17 or newer, Spotify Premium, and the Spotify app installed and signed in.

## What works differently from Android

| Android | iPhone | Why |
| --- | --- | --- |
| The album wall covers the lock screen | A card on the lock screen and in the Dynamic Island, with the art, song and buttons. The full album wall opens from now playing | iOS lets no app draw over its lock screen |
| Keeps the wall up to date however long the music was paused | The card follows every song while music plays. After a longer pause it waits until you open ZPLAYER | iOS suspends apps in the background. While music plays, ZPLAYER plays silence to keep running, which uses a little battery |
| Starts music without leaving ZPLAYER | If Spotify isn't already playing, it opens for a moment and comes back | iOS suspends the Spotify app when it's silent, and opening it is the only way to wake it |
| Closing ZPLAYER from recent apps pauses the music | The music keeps playing | iOS doesn't tell a suspended app that it was closed |

## Install it from a Mac

This works with an ordinary, free Apple ID. Apple makes such installs expire after 7 days; run
steps 4 and 5 again to renew, and your sign-in and settings stay. Xcode remembers your team.

1. Install [Xcode](https://apps.apple.com/app/xcode/id497799835) and open it once. In
   **Xcode > Settings > Accounts**, add your Apple ID.
2. Install [Node.js](https://nodejs.org/) 22.12 or newer and [Homebrew](https://brew.sh/). Install Rust
   with [rustup](https://rustup.rs/), not Homebrew, because the build adds the iPhone target through it.
   Then open a new Terminal window, so it finds Rust, and run:

   ```sh
   brew install xcodegen libimobiledevice cocoapods
   git clone https://github.com/GhOsT00712/zplayer && cd zplayer
   npm ci
   ```

   Tauri stops if CocoaPods is missing, though this app doesn't use it. If step 4 stops on a missing
   tool, install the tool and run step 4 again; it picks up where it left off.

3. Connect the iPhone with a cable, tap **Trust**, and turn on **Settings > Privacy & Security >
   Developer Mode** on it.
4. Quit Xcode, run `npm run xcode --workspace zplayer-ios-app` and leave Terminal open. In the Xcode window, choose
   the project at the top left, then for each of the targets **zplayer-ios_iOS** and **ZPlayerWidget**
   open **Signing & Capabilities** and pick your name under **Team**. If Xcode says a bundle identifier
   isn't available, add something of your own to the end of both, keeping `.widget` last on the second
   (`io.zplayer.ios.yourname` and `io.zplayer.ios.yourname.widget`).
5. Choose your iPhone at the top of the window and press the Run button. The first time, the iPhone asks
   you to trust yourself under **Settings > General > VPN & Device Management**.

After pulling a newer version, run `npm ci` and do step 4 again. It sets the Xcode project up again when
the update needs that, and then you have to pick your team again.

Then follow the steps on ZPLAYER's sign-in screen. You can use the Client ID you already have for
Windows or Android: in that app on the
[Spotify dashboard](https://developer.spotify.com/dashboard), add the redirect URI
`io.zplayer.ios://callback`, tick **iOS**, and add the bundle ID the sign-in screen shows.

If the lock screen card shows grey blocks instead of the song, turn on **Settings > Face ID & Passcode >
Allow Access When Locked > Live Activities** on the iPhone.

## Install the IPA without building

Each [release](https://github.com/GhOsT00712/zplayer/releases/latest) has an unsigned IPA,
`ZPLAYER_<version>_ios-unsigned.ipa`. An iPhone won't open it as it is: use a tool that signs apps with
your own Apple ID, such as [AltStore](https://altstore.io/) or [Sideloadly](https://sideloadly.io/). With a
free Apple ID the app expires after 7 days, and you renew it by signing it again. Keep the lock screen
card's extension (`ZPlayerWidget`) if the tool offers to remove it.

The tool may change the app's bundle ID, so add the one ZPLAYER's sign-in screen shows to your Spotify
app, not one from a guide. The `ios` workflow also attaches an IPA to each pull request it runs on.

## How it's built

- `app/src-tauri/src/`: Rust. Sign-in and the Web API (`auth.rs`), the lock screen card's buttons
  (`card.rs`) and calls to and from Swift (`native.rs`).
- `app/src-tauri/gen/apple/Sources/`: Swift. The Spotify app (`SpotifyRemote.swift`, using
  [Spotify's iOS SDK](https://github.com/spotify/ios-sdk)), the card (`LockCard.swift`) and signing in a
  TV (`TvPairing.swift`). `Widget/` draws the card.
- `app/src-tauri/gen/apple/project.yml`: the Xcode project's source. `npm run project` generates the
  project from it, so change this file and not the project in Xcode.
- `../android/frontend/src/platform/ios.ts`: connects the shared screens to all of the above. To see the
  iPhone version in a browser, run `npm run preview:android` and open
  <http://127.0.0.1:5177/?platform=ios>.

`npm run build:ios` builds the unsigned IPA on a Mac. `npm run simulator --workspace zplayer-ios-app`
builds for the simulator, where the Spotify app can't be installed. GitHub only builds
the IPA; run the Swift tests (`ZPlayerTests`) from Xcode.
