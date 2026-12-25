// Inside the iPhone app: the same phone UI, with iOS in place of Android underneath. This gives the
// page the window.ZpRemote and window.ZpLock that Android's Kotlin provides, backed by the commands in
// ios/app/src-tauri/src/native.rs. In a browser, ?platform=ios shows the iPhone version of the preview.
import { invoke } from '@tauri-apps/api/core';
import type { Song } from '@zplayer/library';
import { inTauri } from '../mock/bridge';

export const isIos = inTauri ? /iPhone|iPad|iPod/.test(navigator.userAgent)
  : new URLSearchParams(location.search).get('platform') === 'ios';

let bundleId: string | undefined;
/** The bundle ID this copy was installed under, for the Spotify dashboard. */
export const iosBundleId = () => bundleId;

const call = (method: string, args: Record<string, unknown> = {}) => { void invoke('remote_call', { method, args }).catch(() => {}); };

/** Waits for what the page needs to know before it first draws: whether Spotify is installed. */
export async function startIos() {
  if (isIos) document.documentElement.classList.add('is-ios');
  if (!inTauri || !isIos) return;
  let installed = true;
  const readInfo = async () => {
    const info = await invoke<{ installed: boolean; bundleId: string }>('native_info');
    installed = info.installed;
    bundleId = info.bundleId || undefined;
  };
  await readInfo().catch(() => {});
  // back from the App Store: Spotify may be here now
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void readInfo().catch(() => {}); });

  window.ZpRemote = {
    opensSpotify: true,
    installed: () => installed,
    connect: () => void invoke('remote_connect').catch((error: { message?: string }) =>
      window.zpRemoteEvent?.({ type: 'error', code: 'ConnectFailed', message: error?.message ?? '' })),
    disconnect: () => call('disconnect'),
    refreshState: () => call('refreshState'),
    clipboardText: () => invoke<string>('clipboard_text'),
    play: uri => call('play', { uri }),
    playAt: (uri, index) => call('playAt', { uri, index }),
    playTracks: tracks => call('playTracks', { uris: JSON.parse(tracks) as string[] }),
    pause: () => call('pause'),
    resume: () => call('resume'),
    next: () => call('next'),
    previous: () => call('previous'),
    seek: positionMs => call('seek', { positionMs: Math.round(positionMs) }),
    setShuffle: on => call('setShuffle', { on }),
    setRepeat: mode => call('setRepeat', { mode }),
    like: () => {},          // likes use the Web API, as on Android
    libraryState: () => {},
  };
}

/** Tells the lock screen card what comes after this song, and the accent colour. */
export function updateCard(next: Song | undefined, accent: string) {
  if (inTauri && isIos) call('card', { nextTitle: next?.title, nextArtist: next?.artists.map(a => a.name).join(', '), accent });
}

/** Keeps the screen on while the album wall is open. */
export function keepAwake(on: boolean) {
  if (inTauri && isIos) call('keepAwake', { on });
}

export const openSpotifyStore = () => void invoke('open_spotify_store').catch(() => {});
