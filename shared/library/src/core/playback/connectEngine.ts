import type { Transport } from '../transport';
import {
  fetchPlayerState,
  pause,
  playAlone,
  playContext as playContextRequest,
  playUris,
  resume,
  seekTo,
  setRepeatState,
  setShuffleState,
  setVolumeLevel,
  skipNext,
  skipPrevious,
  type RepeatMode,
} from '../spotify/player';
import { idleState, type PlaybackEngine, type PlaybackState } from './engine';

export interface ConnectEngineOptions {
  /** Poll interval while someone is subscribed. */
  pollMs?: number;
  /** Device to send commands to; defaults to the active device. */
  deviceId?: () => string | null | undefined;
}

/** PlaybackEngine over Spotify Connect (Web API): controls whichever device is playing. */
export function createConnectEngine(transport: Transport, options: ConnectEngineOptions = {}): PlaybackEngine & { refresh(): Promise<void> } {
  const { pollMs = 3000, deviceId = () => undefined } = options;
  let state: PlaybackState = idleState;
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setInterval> | undefined;
  let stateAt = Date.now();

  const publish = (next: PlaybackState) => {
    state = next;
    stateAt = Date.now();
    listeners.forEach((listener) => listener());
  };

  async function refresh() {
    try {
      const fetched = await fetchPlayerState(transport);
      publish(fetched ? { ...fetched } : idleState);
    } catch {
      // keep the last known state; the next poll tries again
    }
  }

  /** Run a command, then re-read the state so the screen shows what Spotify did. */
  const command = async (run: () => Promise<unknown>) => {
    await run();
    await refresh();
  };

  // A Connect destination can inherit shuffle or repeat-one from a different client.
  // Start a fresh selection in list order. Resume and transport keys keep user settings.
  const start = async (play: (id?: string | null) => Promise<void>) => {
    const id = deviceId();
    await play(id);
    await refresh();
    if (id && state.deviceId && id !== state.deviceId) return;
    const shuffle = state.shuffle;
    const single = state.repeat === 'one';
    if (shuffle) await setShuffleState(transport, false, id);
    if (single) await setRepeatState(transport, 'off', id);
    if (shuffle || single) await refresh();
  };

  return {
    capabilities: { volume: true, devices: true, queue: false },
    getState: () =>
      state.playing ? { ...state, positionMs: state.positionMs + (Date.now() - stateAt) } : state,
    subscribe(listener) {
      listeners.add(listener);
      if (listeners.size === 1) {
        void refresh();
        timer = setInterval(() => void refresh(), pollMs);
      }
      return () => {
        listeners.delete(listener);
        if (!listeners.size && timer) clearInterval(timer);
      };
    },
    refresh,
    playSongs: (uris, index) => start(id => playUris(transport, uris, index, id)),
    playContext: (contextUri, offsetUri) => start(id => playContextRequest(transport, contextUri, offsetUri, id)),
    clearNext: () => command(async () => {
      if (!state.song) return;
      const positionMs = state.positionMs + (state.playing ? Date.now() - stateAt : 0);
      await playAlone(transport, { uri: state.song.uri, positionMs, playing: state.playing, deviceId: state.deviceId ?? deviceId() });
    }),
    toggle: () => command(() => (state.playing ? pause(transport, deviceId()) : resume(transport, deviceId()))),
    next: () => command(() => skipNext(transport, deviceId())),
    previous: () => command(() => skipPrevious(transport, deviceId())),
    seek: (ms) => command(() => seekTo(transport, ms, deviceId())),
    setShuffle: (on) => command(() => setShuffleState(transport, on, deviceId())),
    setRepeat: (mode: RepeatMode) => command(() => setRepeatState(transport, mode, deviceId())),
    setVolume: (level) => command(() => setVolumeLevel(transport, level, deviceId())),
  };
}
