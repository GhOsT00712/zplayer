import type { Failure, PlaylistSummary, Song } from '../model';
import type { RepeatMode } from '../spotify/player';
import { isQuotaExceeded, retryAfterSeconds } from '../transport';
import type { PlaybackEngine } from './engine';
import { agree, sameSong, type PlayingReader } from './playingReader';

/** So that quick skips cost one read, and Spotify has moved on too. */
const SETTLE_MS = 800;
/** Before asking again when Spotify answered for another song. */
const AGAIN_MS = 1500;
/** Seconds to rest when Spotify names no time: longer with every refusal, and at most (or once the allowance is used up) this. */
const FIRST_REST = 15;
const LONG_REST = 15 * 60;

export interface UpNextState {
  status: 'loading' | 'ready' | 'failed';
  songs: Song[];
  /** The playlist they come from, when it is one and its name is known. */
  source?: PlaylistSummary;
  /** Seconds Spotify asked to wait; it is read again by itself after that. */
  retryAfter?: number;
}

export interface Watched { song: Song; shuffle: boolean; repeat: RepeatMode }

/** Spotify won't start this source at this song, as opposed to a missing player, a limit or an outage. */
export function notInSource(error: unknown): boolean {
  const { status, reason } = (error ?? {}) as Partial<Failure>;
  return [400, 403, 404].includes(status ?? 0) && reason !== 'NO_ACTIVE_DEVICE' && reason !== 'PREMIUM_REQUIRED';
}

const playlistIdIn = (uri?: string) => /^spotify:(?:user:[^:]+:)?playlist:([^:]+)$/.exec(uri ?? '')?.[1];

/** The songs after the one playing and the playlist they come from, read from Spotify when `watch` hears of a change. */
export function createUpNext({ reader, engine, playlist }: {
  reader: PlayingReader;
  engine: Pick<PlaybackEngine, 'playContext' | 'playSongs' | 'clearNext'>;
  playlist: (id: string) => Promise<PlaylistSummary | undefined>;
}) {
  let state: UpNextState = { status: 'loading', songs: [] };
  let sourceUri: string | undefined;
  /** Id of the song the list was read for. */
  let readFor: string | undefined;
  let watched: Watched | undefined;
  /** Changes with every new thing to read: answers to an older one are dropped. */
  let turn = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Until when Spotify asked to be left alone. */
  let quietUntil = 0;
  /** Limits run into since the last answer. */
  let refusals = 0;
  let starting = false;
  const listeners = new Set<() => void>();
  const set = (next: UpNextState) => { state = next; listeners.forEach((listener) => listener()); };
  const clear = (next: UpNextState) => { sourceUri = undefined; readFor = undefined; set(next); };
  /** Nothing to show yet: on its way, or resting because Spotify asked for that. */
  const nothing = (): UpNextState => {
    const left = Math.ceil((quietUntil - Date.now()) / 1000);
    return left > 0 ? { status: 'failed', songs: [], retryAfter: left } : { status: 'loading', songs: [] };
  };
  /** What was read may be about something else by now: the songs stay until the answer comes, the name doesn't. */
  const doubt = () => {
    if (!state.songs.length) return clear(nothing());
    const { songs } = state;
    clear({ status: 'ready', songs });
  };

  const readIn = (ms: number, tries = 2) => {
    clearTimeout(timer);
    const mine = ++turn;
    timer = setTimeout(() => void read(mine, tries), Math.max(ms, quietUntil - Date.now()));
  };

  async function read(mine: number, tries: number) {
    const song = watched!.song;
    try {
      const [source, queue] = await Promise.all([reader.source(), reader.queue()]);
      if (mine !== turn) return;
      refusals = 0;
      if (!queue.song || !sameSong(queue.song, song) || !agree(source, queue)) {
        if (tries > 1) return readIn(AGAIN_MS, tries - 1);
        return failed(song);
      }
      const id = playlistIdIn(source.uri);
      sourceUri = source.uri;
      readFor = song.id;
      set({ status: 'ready', songs: queue.next, source: id && state.source?.id === id ? state.source : undefined });
      if (!id || state.source) return;
      const named = await playlist(id).catch(() => undefined);
      if (mine === turn && named) set({ ...state, source: named });
    } catch (error) {
      if (mine === turn) failed(song, error);
    }
  }

  function failed(song: Song, error?: unknown) {
    const asked = retryAfterSeconds(error);
    const retryAfter = asked === null ? undefined
      : Math.max(asked, isQuotaExceeded(error) ? LONG_REST : Math.min(LONG_REST, FIRST_REST * 2 ** refusals++));
    if (readFor !== song.id) clear({ status: 'failed', songs: [], retryAfter });
    if (retryAfter === undefined) return;
    quietUntil = Date.now() + retryAfter * 1000;
    readIn(0);
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** What is playing now; undefined while nobody looks, which stops the reading. */
    watch(now: Watched | undefined) {
      const before = watched;
      watched = now;
      if (!now) {
        clearTimeout(timer);
        turn += 1;
        return;
      }
      if (before && before.song.id === now.song.id && before.shuffle === now.shuffle && before.repeat === now.repeat) return;
      if (!before) doubt();
      else if (sameSong(before.song, now.song)) {
        // the same song under another id, or played again
        if (readFor === before.song.id) readFor = now.song.id;
      } else if (readFor !== now.song.id) {
        // on to a song in the list: the rest of it shows until Spotify answers
        const place = state.songs.findIndex((song) => sameSong(song, now.song));
        if (place < 0) clear(nothing());
        else { readFor = undefined; set({ ...state, songs: state.songs.slice(place + 1) }); }
      }
      readIn(before ? SETTLE_MS : 0);
    },
    retry() {
      if (!watched || quietUntil > Date.now()) return;
      if (state.status === 'failed') set(nothing());
      readIn(0);
    },
    /** Now playing opened while this was watching already. */
    reopen() {
      if (!watched) return;
      doubt();
      readIn(0);
    },
    /** Takes every song off the list; the one playing goes on. */
    async clear() {
      if (starting) return;
      starting = true;
      try {
        await engine.clearNext();
        clear({ status: 'ready', songs: [] });
        if (watched) readIn(AGAIN_MS);
      } finally {
        starting = false;
      }
    },
    /** Plays a listed song, and lets its playlist or album carry on from there. A second press waits its turn out. */
    async play(song: Song) {
      if (starting) return;
      starting = true;
      const uris = state.songs.map((other) => other.uri);
      const index = state.songs.findIndex((other) => other.id === song.id);
      const loose = () => index < 0 ? engine.playSongs([song.uri], 0) : engine.playSongs(uris, index);
      try {
        if (!playlistIdIn(sourceUri) && !sourceUri?.startsWith('spotify:album:')) return await loose();
        try {
          await engine.playContext(sourceUri!, song.uri);
        } catch (error) {
          if (!notInSource(error)) throw error;
          await loose();
        }
      } finally {
        starting = false;
      }
    },
  };
}

export type UpNext = ReturnType<typeof createUpNext>;
