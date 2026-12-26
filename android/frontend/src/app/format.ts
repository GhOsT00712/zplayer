import { retryAfterSeconds, type AlbumSummary, type NewMusic, type NewRelease, type Song } from '@zplayer/library';
import type { TrackInfo } from '@zplayer/theme';

export const artistNames = (song: Pick<Song, 'artists'>) => song.artists.map(artist => artist.name).join(', ');

/** Flat grey square with a note, for anything Spotify returns without artwork. */
const PLACEHOLDER = `data:image/svg+xml;utf8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#2a2a2a"/>'
  + '<path d="M44 30v32a9 9 0 1 1-5-8V30l26-6v8z" fill="#6b6b6b"/></svg>',
)}`;
export const artOf = (url?: string) => url || PLACEHOLDER;

export function trackInfo(song: Song): TrackInfo {
  return {
    title: song.title,
    artist: artistNames(song) || 'unknown artist',
    album: song.album.name,
    art: artOf(song.album.artwork),
    durationMs: song.durationMs,
  };
}

/** HTTP status carried by a Spotify API error, if any. */
export function statusOf(error: unknown): number | undefined {
  return error && typeof error === 'object' && 'status' in error && typeof error.status === 'number' ? error.status : undefined;
}

/** Seconds Spotify asked us to wait, when a 429 says so. */
export function waitOf(error: unknown): number | undefined {
  const seconds = retryAfterSeconds(error);
  return seconds && seconds > 2 ? seconds : undefined; // 2 is the library's guess when Spotify gave no time
}

/** "12 Dec", or "December 2026" when Spotify only gives the month. */
export const releasedOn = ({ album, day }: NewRelease) => new Date(`${day}T00:00`).toLocaleDateString(undefined,
  album.releaseDate!.length < 10 ? { month: 'long', year: 'numeric' } : { day: 'numeric', month: 'short' });

/** An album row's second line: "Amber Coast · single · 2024". Plain albums don't say so. */
export const albumMeta = (album: AlbumSummary, withArtist = true) =>
  [withArtist && artistNames(album), album.kind !== 'album' && album.kind, album.releaseDate?.slice(0, 4)].filter(Boolean).join(' · ');

/** Why the new music list is empty; undefined while it is still loading. */
export function newMusicEmpty(music: NewMusic | undefined, syncError?: string): string | undefined {
  switch (music?.status) {
    case 'ready': return 'nothing new from your artists in the last three months';
    case 'no-artists': return 'like songs in Spotify, and new music by their artists shows up here';
    case 'limited': return 'Spotify asked us to slow down. new music is checked again later';
    case 'failed': return "couldn't check for new music. we'll try again later";
    default: return music && syncError ? "couldn't check for new music. we'll try again later" : undefined;
  }
}
