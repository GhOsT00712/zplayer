// Playback through the Spotify app on this phone, using Spotify's SDK for it (App Remote).
// SpotifyRemote.kt (see ../../../app/src-tauri/gen/android/...) exposes window.ZpRemote and calls
// window.zpRemoteEvent (../platform/ios.ts does on iPhone); this wraps both as a PlaybackEngine. Likes do not go through here: they use
// the Web API (core like.ts), the same path as Windows.
import { mapSong, playAlone, playContext, playUris, unknownAppFix, type Failure, type PlaybackEngine, type PlaybackState, type RepeatMode, type Song, type Transport } from '@zplayer/library';

/** What SpotifyRemote.kt sends (window.zpRemoteEvent). */
interface RemoteTrack { uri: string; name: string; artist: string; artists: string; album: string; albumUri: string; durationMs: number; image: string; isEpisode: boolean }
interface RemoteState { paused: boolean; positionMs: number; at: number; shuffle: boolean; repeat: number; canSeek: boolean; track?: RemoteTrack; /** iPhone only */ contextUri?: string }
type RemoteEvent =
  | ({ type: 'state' } & RemoteState)
  | { type: 'connected' }
  | { type: 'authorizing' }
  /** iPhone: iOS has suspended the Spotify app because it isn't playing. Not an error. */
  | { type: 'asleep' }
  | { type: 'disconnected' | 'error'; code: string; message: string; call?: string }
  | { type: 'library'; uri: string; added: boolean; canAdd: boolean };

declare global {
  interface Window {
    /** Set by MainActivity.kt / SpotifyRemote.kt: the Spotify app's player. */
    ZpRemote?: {
      /** iPhone: playing without a connection is fine, because it opens the Spotify app to wake it. */
      opensSpotify?: boolean;
      installed(): boolean; connect(clientId: string): void; disconnect(): void; refreshState(): void;
      /** SHA-1 of this APK's signing certificate for the dashboard (AA:BB:...), or empty. Missing on older builds. */
      signingSha1?(): string;
      /** The clipboard's text, which the webview won't give the page. Missing on older builds. */
      clipboardText?(): string | Promise<string>;
      play(uri: string): void; playAt(contextUri: string, index: number): void;
      playTracks(tracksJson: string, fromQueue: boolean, source: string): void;
      /** Android: silences this phone's music for a few seconds at most, unless asked again. Missing on iPhone. */
      mute?(on: boolean): void;
      pause(): void; resume(): void; next(): void; previous(): void; seek(positionMs: number): void;
      setShuffle(on: boolean): void; setRepeat(mode: number): void;
      like(uri: string, on: boolean): void; libraryState(uri: string): void;
    };
    zpRemoteEvent?: (event: RemoteEvent) => void;
  }
}

export type RemoteStatus = 'off' | 'connecting' | 'connected' | 'asleep' | 'failed';
export interface RemoteSnapshot { status: RemoteStatus; error: string | null }

/** Plain-language versions of App Remote's errors. */
export function remoteMessage(code: string, message: string) {
  switch (code) {
    case 'CouldNotFindSpotifyApp': return "The Spotify app isn't on this phone. Install it and sign in.";
    case 'NotLoggedInException': return 'Sign in to the Spotify app first, then come back.';
    case 'UserNotAuthorizedException': return "ZPLAYER isn't allowed to control the Spotify app yet. Play a song to be asked again.";
    case 'AuthorizationCancelled': return "You didn't allow ZPLAYER in Spotify. Play a song to be asked again.";
    case 'AuthorizationFailed': return message === 'INVALID_APP_ID' || /package|fingerprint|sha/i.test(message)
      ? unknownAppFix(window.ZpRemote?.signingSha1?.())
      : `Spotify couldn't allow ZPLAYER (${message || 'unknown error'}).`;
    case 'OfflineModeException': return 'The Spotify app is in offline mode.';
    case 'NotConnected': return 'Not connected to the Spotify app yet.';
    default: return message || "The Spotify app didn't respond.";
  }
}

// Spotify's repeat modes: 0 off, 1 one song, 2 all. ZPLAYER cycles off, all, one.
const toRepeat = (mode: number): RepeatMode => mode === 1 ? 'one' : mode === 2 ? 'all' : 'off';
const fromRepeat: Record<RepeatMode, number> = { off: 0, all: 2, one: 1 };

/** How long opening the Spotify app and coming back from it may take. */
const WAKE_MS = 20_000;

/** Spotify's app reports art as spotify:image:<id>; the web address of the same image. */
const imageUrl = (raw: string) => raw.startsWith('spotify:image:') ? `https://i.scdn.co/image/${raw.slice(14)}` : raw;

/** A first version of the song from App Remote: no artist ids yet; `enrich` fills them in. */
function songFrom(track: RemoteTrack): Song {
  const id = track.uri.startsWith('spotify:track:') ? track.uri.slice(14) : track.uri;
  const names = (track.artists || track.artist).split(',').map(name => name.trim()).filter(Boolean);
  return {
    id, uri: track.uri, title: track.name, durationMs: track.durationMs,
    artists: names.map(name => ({ id: `name:${name}`, name })),
    album: { id: track.albumUri.startsWith('spotify:album:') ? track.albumUri.slice(14) : track.albumUri, name: track.album, artwork: track.image ? imageUrl(track.image) : undefined },
  };
}

export class AppRemoteEngine implements PlaybackEngine {
  readonly capabilities = { volume: false, devices: true, queue: true }; // the phone's volume keys do volume
  private snap: RemoteSnapshot = { status: 'off', error: null };
  private state: RemoteState | null = null;
  private enriched = new Map<string, Song>();
  private listeners = new Set<() => void>();
  private cached?: { state: RemoteState | null; enriched: Song | undefined; value: PlaybackState };
  /** A play asked for before the connection was ready: done once connected. */
  private waiting: (() => void) | null = null;
  private enabled = false;
  private timer = 0;
  private lastTrack?: string;
  /** Changes with every start, so that an older one still waiting for the Spotify app gives way. */
  private starts = 0;
  /** While songs are skipped to clear the queue: the last thing Spotify said, kept off the screen. */
  private clearing: { heard?: RemoteState } | null = null;

  constructor(private transport: Transport, private clientId: () => Promise<string | null>, private remote = window.ZpRemote) {}

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  readonly getSnapshot = () => this.snap;

  private emit() { this.listeners.forEach(listener => listener()); }
  private set(patch: Partial<RemoteSnapshot>) { this.snap = { ...this.snap, ...patch }; this.emit(); }
  clearError = () => this.set({ error: null });

  /** Connect once signed in; the first time, the Spotify app asks to allow ZPLAYER. */
  start() {
    const remote = this.remote;
    if (!remote || this.enabled) return;
    this.enabled = true;
    window.zpRemoteEvent = event => this.onEvent(event);
    this.connect();
    // Try again whenever ZPLAYER comes back on screen: the first connection needs the phone
    // unlocked, so the Spotify app can ask to allow ZPLAYER.
    document.addEventListener('visibilitychange', this.onVisible);
  }

  stop() {
    this.enabled = false;
    window.zpRemoteEvent = undefined;
    document.removeEventListener('visibilitychange', this.onVisible);
    window.clearTimeout(this.timer);
    this.remote?.disconnect();
    this.state = null;
    this.set({ status: 'off' });
  }

  private onVisible = () => {
    // iPhone lets go of Spotify whenever ZPLAYER leaves the screen, so always connect again there
    if (document.visibilityState === 'visible' && (this.snap.status === 'failed' || this.remote?.opensSpotify)) this.connect();
  };

  private connect() {
    this.set({ status: 'connecting' });
    void this.clientId().then(id => { if (id) this.remote?.connect(id); else this.set({ status: 'failed' }); });
  }

  private onEvent(event: RemoteEvent) {
    switch (event.type) {
      case 'connected':
        this.set({ status: 'connected', error: null });
        this.remote?.refreshState();
        this.waiting?.();
        this.waiting = null;
        break;
      case 'state':
        if (this.clearing) { this.clearing.heard = event; break; }
        this.state = event;
        this.onTrack(event.track?.uri);
        this.emit();
        break;
      case 'authorizing': this.set({ status: 'connecting' }); break;
      case 'asleep':
        // what was playing has stopped, as far as anyone can tell
        if (this.state && !this.state.paused) this.state = { ...this.state, paused: true, positionMs: this.getState().positionMs, at: Date.now() };
        this.set({ status: 'asleep' });
        break;
      case 'library': break; // likes use the Web API
      default:
        this.set({
          status: event.type === 'disconnected' || event.call === undefined ? 'failed' : this.snap.status,
          error: remoteMessage(event.code, event.message),
        });
    }
  }

  /** On a new song: look up its artist ids. */
  private onTrack(uri: string | undefined) {
    if (!uri || uri === this.lastTrack) return;
    this.lastTrack = uri;
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      if (this.lastTrack !== uri) return;
      const id = uri.startsWith('spotify:track:') ? uri.slice(14) : undefined;
      if (id) {
        void this.transport.call<Parameters<typeof mapSong>[0]>(`/tracks/${encodeURIComponent(id)}`).then(track => {
          if (track?.id && this.lastTrack === uri) { this.enriched.set(uri, mapSong({ ...track, id: track.id })); this.emit(); }
        }, () => {});
      }
    }, 600);
  }

  getState(): PlaybackState {
    const state = this.state;
    const uri = state?.track?.uri;
    const enriched = uri ? this.enriched.get(uri) : undefined;
    if (this.cached && this.cached.state === state && this.cached.enriched === enriched) return this.cached.value;
    const track = state?.track;
    const playing = !!state && !state.paused && !!track;
    const value: PlaybackState = {
      song: track && !track.isEpisode ? enriched ?? songFrom(track) : undefined,
      playing,
      // the position moves on between App Remote's player-state events
      positionMs: state ? state.positionMs + (playing ? Math.max(0, Date.now() - state.at) : 0) : 0,
      shuffle: state?.shuffle ?? false,
      repeat: toRepeat(state?.repeat ?? 0),
    };
    this.cached = { state, enriched, value };
    return value;
  }

  /** Runs a command now, or once the connection is ready (reconnecting if it dropped). */
  private whenConnected(task: () => void, quiet = false) {
    if (!this.remote) { if (!quiet) this.set({ error: "This song can't be played from here." }); return; }
    if (this.snap.status === 'connected' || this.remote.opensSpotify) return task();
    this.waiting = task;
    if (this.snap.status === 'failed') this.connect();
  }

  async playSongs(uris: string[], index: number) {
    const queue = uris.slice(index);
    if (!queue.length) { this.set({ error: "This song can't be played from here." }); return; }
    // one by one, the Spotify app puts the songs in its own queue, where they outlive this list
    const oneByOne = () => this.whenConnected(() => this.remote!.playTracks(JSON.stringify(queue), false, ''));
    const mine = this.starts + 1;
    try { await this.startWith(() => playUris(this.transport, queue, 0), queue[0]!); } catch { if (mine === this.starts) oneByOne(); }
  }

  /** The Spotify app starts at a place in the list; only the Web API can start at a song. */
  private playFrom(contextUri: string, songUri: string) {
    return this.startWith(() => playContext(this.transport, contextUri, songUri), contextUri);
  }

  /**
   * Starts something with the Web API, which needs the Spotify app to be the active player. When it isn't, the app
   * starts `wakeUri` first. An iPhone suspends the Spotify app when it isn't playing, and Spotify may still count it
   * as active then, so without a connection it is woken before anything is asked.
   */
  private async startWith(start: () => Promise<void>, wakeUri: string) {
    const mine = ++this.starts;
    const noPlayer = (error: unknown) => (error as Failure | undefined)?.reason === 'NO_ACTIVE_DEVICE';
    const opens = !!this.remote?.opensSpotify;
    if (!opens || this.snap.status === 'connected') {
      try { return await start(); } catch (error) { if (!noPlayer(error) || !this.remote) throw error; }
    }
    if (mine !== this.starts) return;
    this.whenConnected(() => this.remote!.play(wakeUri));
    // opening Spotify and coming back takes a while
    for (const until = Date.now() + WAKE_MS; opens && this.snap.status !== 'connected' && mine === this.starts;) {
      if (Date.now() > until) return; // the app has said why, or the song plays on its own
      await new Promise(resolve => window.setTimeout(resolve, 200));
    }
    for (let tries = 3; ; tries--) {
      await new Promise(resolve => window.setTimeout(resolve, 1200));
      if (mine !== this.starts) return;
      try { return await start(); } catch (error) { if (!noPlayer(error) || tries <= 1) throw error; }
    }
  }

  async playContext(contextUri: string, offsetUri?: string, index?: number) {
    if (offsetUri && index === undefined) return this.playFrom(contextUri, offsetUri);
    this.starts++;
    this.whenConnected(() => {
      if (offsetUri && index !== undefined) this.remote!.playAt(contextUri, index);
      else this.remote!.play(contextUri);
    });
  }

  async clearNext() {
    const { song, playing, positionMs } = this.getState();
    if (!song) return;
    const remote = this.remote;
    const { uri } = song;
    // something else started meanwhile: that plays on, and nothing more is skipped
    let mine = this.starts;
    const giveWay = () => { if (mine !== this.starts) throw replaced; };
    const replaced = new Error('Something else was started.');
    let skipping = false;
    const clearing: { heard?: RemoteState } = this.clearing = {};
    const heard = async (what: (state: RemoteState) => boolean, ms: number) => {
      const until = Date.now() + ms;
      while (mine === this.starts && !(clearing.heard?.track?.uri === uri && what(clearing.heard))) {
        if (Date.now() >= until) return false;
        await new Promise(resolve => window.setTimeout(resolve, 50));
      }
      return true;
    };
    // Spotify's Android app starts the song from the top whatever place it is given, so go back to it, unheard
    const start = async (body: { uris: string[]; position_ms: number }) => {
      giveWay();
      mine++;
      remote?.mute?.(true);
      clearing.heard = undefined;
      await this.startWith(() => this.transport.call<void>('/me/player/play', 'PUT', body), uri);
      const place = body.position_ms;
      if (place > 2000 && await heard(state => state.positionMs < place - 1500, 1000)) {
        giveWay();
        remote?.seek(place);
        await heard(state => state.positionMs >= place - 500, 1000);
      }
      giveWay();
      if (playing && !skipping) remote?.mute?.(false);
    };
    try {
      await playAlone(this.transport, { uri, positionMs, playing, start, unheard: remote && this.snap.status === 'connected' ? {
        mute: () => { giveWay(); skipping = true; remote.mute?.(true); },
        skip: count => { for (let i = 0; i < count; i++) remote.next(); },
        // the Web API answers a little before the phone is back at the song
        unmute: async () => { await heard(state => playing || state.paused, 2000); },
      } : undefined });
    } catch (error) {
      if (error !== replaced) throw error;
    } finally {
      remote?.mute?.(false);
      this.clearing = null;
      if (clearing.heard) this.onEvent({ ...clearing.heard, type: 'state' });
      remote?.refreshState();
    }
  }

  async toggle() { const s = this.state; if (!this.remote || !s) return; if (s.paused) this.remote.resume(); else this.remote.pause(); }
  async next() { this.remote?.next(); }
  async previous() { this.remote?.previous(); }
  async seek(ms: number) { this.remote?.seek(ms); if (this.state) { this.state = { ...this.state, positionMs: ms, at: Date.now() }; this.emit(); } }
  async setShuffle(on: boolean) { this.remote?.setShuffle(on); }
  async setRepeat(mode: RepeatMode) { this.remote?.setRepeat(fromRepeat[mode]); }
}
