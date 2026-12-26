import type { ArtistSummary, PlaylistSummary, SearchResults } from '../model';
import type { Transport } from '../transport';
import {
  isSong, mapAlbumSummary, mapArtistSummary, mapPlaylistSummary, mapSong,
  type RawAlbum, type RawArtist, type RawPage, type RawPlaylist, type RawTrack,
} from './mappers';

/** Spotify allows 10 results of each type per search request. */
export const SEARCH_PAGE = 10;
/** Spotify's own limit on the length of the query. */
const QUERY_LENGTH = 250;

/** Playlist results can hold nulls; the other types are treated the same way. */
interface RawResults {
  tracks?: RawPage<RawTrack | null>;
  albums?: RawPage<RawAlbum | null>;
  playlists?: RawPage<RawPlaylist | null>;
  artists?: RawPage<RawArtist | null>;
}

async function request(transport: Transport, type: string, query: string, offset = 0): Promise<RawResults> {
  const text = [...query.trim()].slice(0, QUERY_LENGTH).join(''); // whole characters: half an emoji can't be sent
  if (!text) return {};
  return transport.call<RawResults>(`/search?type=${type}&limit=${SEARCH_PAGE}&offset=${offset}&q=${encodeURIComponent(text)}`);
}

const rows = <R, T>(raw: RawPage<R | null> | undefined, map: (entry: R) => T | null): T[] =>
  (raw?.items ?? []).flatMap((entry) => (entry && map(entry)) ?? []);

const artists = (raw: RawResults) => rows(raw.artists, (artist) => (artist.id ? mapArtistSummary({ ...artist, id: artist.id }) : null));

const blanks = (raw: RawResults) => (raw.playlists?.items ?? []).filter((playlist) => !playlist).length;

/** The playlists after the first 10. */
export const searchMorePlaylists = async (transport: Transport, query: string): Promise<PlaylistSummary[]> =>
  rows((await request(transport, 'playlist', query, SEARCH_PAGE)).playlists, mapPlaylistSummary);

export const searchArtists = async (transport: Transport, query: string, offset = 0): Promise<ArtistSummary[]> =>
  artists(await request(transport, 'artist', query, offset));

const wordsOf = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);

/** The playlists whose name has every word of the query, the last ones perhaps half typed. "spotify" finds the ones it makes. */
export function matchPlaylists(query: string, playlists: PlaylistSummary[]): PlaylistSummary[] {
  const asked = wordsOf(query);
  if (!asked.length) return [];
  const found = playlists.filter(({ title, owner }) => {
    const words = wordsOf(owner === 'Spotify' ? `${title} ${owner}` : title);
    return asked.every((part) => words.some((word) => word.startsWith(part)));
  });
  return [...new Map(found.map((playlist) => [playlist.id, playlist])).values()];
}

/** The best 10 songs, albums, playlists and artists, in one request. */
export async function searchAll(transport: Transport, query: string): Promise<SearchResults> {
  const raw = await request(transport, 'track,album,playlist,artist', query);
  return {
    songs: rows(raw.tracks, (track) => (isSong(track) ? mapSong(track) : null)),
    albums: rows(raw.albums, (album) => (album.id ? mapAlbumSummary({ ...album, id: album.id }) : null)),
    playlists: rows(raw.playlists, mapPlaylistSummary),
    artists: artists(raw),
    hidden: blanks(raw),
  };
}
