# Legacy browser relay

These instructions apply only to older TV builds with the phone camera option. Current builds use the ZPLAYER Android app.

The browser build uses the public Spotify Client ID from `tv/app/.env` or the build environment. Set `SPOTIFY_CLIENT_ID` before `npm run build:tv`. Never include a client secret.

### Local PC relay

This mode uses the existing Spotify redirect `http://127.0.0.1:17654/callback`. Both Android devices must be authorized in ADB on the same PC. USB or wireless debugging works. Simply joining the same Wi-Fi is insufficient because loopback points to the device opening the link.

1. Run `adb devices` and identify the TV and phone. Finish any Windows ZPLAYER sign-in before starting the relay.
2. From the repository root run `npm run relay:tv -- TV_SERIAL PHONE_SERIAL` with those two identifiers. The helper binds only to PC loopback and uses ADB reverse on port 17654 for each device. It refuses to replace existing mappings.
3. Choose **phone camera** on the TV, scan with the regular camera, open the link in a browser and approve Spotify. Keep the relay running until the library opens.
4. Press Ctrl+C to release the port and remove the mappings. The TV keeps its own sign-in without the PC. If the helper was forcibly stopped, remove its mapping on each device with `adb -s SERIAL reverse --remove tcp:17654`.

### Private HTTPS relay without ADB

Use an HTTPS hostname that the phone and TV can resolve and trust on the local network. Register exactly `https://your-host/callback` in Spotify, using the actual host and port. Set `ZPLAYER_RELAY_ORIGIN` to the matching origin without a trailing slash for both the TV build and the relay. Set `ZPLAYER_TLS_CERT` and `ZPLAYER_TLS_KEY` to the PEM certificate chain and key file paths on the relay machine only. Set `ZPLAYER_BIND` to the private interface address and run `npm run relay:serve`. Keep this service private. No Cloudflare deployment is needed.

The QR contains a short-lived browser link. The relay directs the browser to Spotify with S256 PKCE and stores the authorization result in memory for up to five minutes. Only the TV holding the separate polling secret can consume it, once. The verifier and Spotify tokens stay on the TV. Back cancels the session. Run `npm run test:relay` to check expiry, denial, cancellation, polling and replay protection.
