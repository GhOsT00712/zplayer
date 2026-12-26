import type { Song } from '../model';
import { isSong, mapSong, type RawTrack } from '../spotify/mappers';
import type { Transport } from '../transport';

/** Next songs shown and read at most; Spotify gives about as many. */
const NEXT = 20;

export interface PlayingReader {
  /** What the playing song comes from: the URI of a playlist, album or artist. The song tells which one it is about. */
  source(): Promise<{ uri?: string; song?: Song; shuffled?: boolean; positionMs?: number }>;
  /** The playing song and the ones after it, once each and without the playing one. Spotify repeats short lists. */
  queue(): Promise<{ song?: Song; next: Song[] }>;
}

/** Callers asking at the same moment share one request; the answer is not kept. */
function shared<T>(ask: () => Promise<T>): () => Promise<T> {
  let asking: Promise<T> | undefined;
  return () => asking ??= ask().finally(() => { asking = undefined; });
}

/** Asks Spotify what plays and what is next, for up next and for playlists whose songs it won't list. */
export function createPlayingReader(transport: Transport): PlayingReader {
  return {
    source: shared(async () => {
      const now = await transport.call<{ context?: { uri?: string } | null; item?: RawTrack | null; shuffle_state?: boolean; smart_shuffle?: boolean; progress_ms?: number | null } | null>('/me/player');
      return {
        uri: now?.context?.uri, song: isSong(now?.item) ? mapSong(now.item) : undefined,
        shuffled: !!(now?.shuffle_state || now?.smart_shuffle), positionMs: now?.progress_ms ?? undefined,
      };
    }),
    queue: shared(async () => {
      const now = await transport.call<{ currently_playing?: RawTrack | null; queue?: (RawTrack | null)[] } | null>('/me/player/queue');
      const song = isSong(now?.currently_playing) ? mapSong(now.currently_playing) : undefined;
      const next = new Map<string, Song>();
      for (const track of now?.queue ?? []) if (isSong(track) && track.id !== song?.id && !next.has(track.id)) next.set(track.id, mapSong(track));
      return { song, next: [...next.values()].slice(0, NEXT) };
    }),
  };
}

/** Spotify can give the same song under another id, for example per country. */
export const sameSong = (a: Song, b: Song) =>
  a.id === b.id || (a.title === b.title && !!a.artists[0] && a.artists[0].name === b.artists[0]?.name);

/** The two answers are about the same moment: one can lag behind the other just after a song starts. */
export const agree = (source: { song?: Song }, queue: { song?: Song }) =>
  source.song && queue.song ? sameSong(source.song, queue.song) : !source.song && !queue.song;
