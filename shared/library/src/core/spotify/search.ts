import type { AlbumSummary, ArtistSummary, Page, PlaylistSummary, Song } from '../model';
import type { Transport } from '../transport';
import {
  isSong, mapAlbumSummary, mapArtistSummary, mapPlaylistSummary, mapSong,
  type RawAlbum, type RawArtist, type RawPage, type RawPlaylist, type RawTrack,
} from './mappers';

/** Spotify allows 10 results of each type per search request. */
export const SEARCH_PAGE = 10;
/** Spotify's own limits: offset plus page size, and the length of the query. */
const SEARCH_DEPTH = 1000;
const QUERY_LENGTH = 250;

/** Playlist results can hold nulls; the other types are treated the same way. */
interface RawResults {
  tracks?: RawPage<RawTrack | null>;
  albums?: RawPage<RawAlbum | null>;
  playlists?: RawPage<RawPlaylist | null>;
  artists?: RawPage<RawArtist | null>;
}

async function request(transport: Transport, type: string, query: string, offset: number): Promise<RawResults> {
  const text = [...query.trim()].slice(0, QUERY_LENGTH).join(''); // whole characters: half an emoji can't be sent
  if (!text) return {};
  return transport.call<RawResults>(`/search?type=${type}&limit=${SEARCH_PAGE}&offset=${offset}&q=${encodeURIComponent(text)}`);
}

/** The next offset counts the entries that were dropped, or the following page would repeat rows. */
function toPage<R, T>(raw: RawPage<R | null> | undefined, offset: number, map: (entry: R) => T | null): Page<T> {
  const next = offset + SEARCH_PAGE;
  return {
    items: (raw?.items ?? []).flatMap((entry) => (entry && map(entry)) ?? []),
    next: raw?.next && next + SEARCH_PAGE <= SEARCH_DEPTH ? next : null,
  };
}

const songs = (raw: RawResults, offset: number) => toPage(raw.tracks, offset, (track) => (isSong(track) ? mapSong(track) : null));
const albums = (raw: RawResults, offset: number) =>
  toPage(raw.albums, offset, (album) => (album.id ? mapAlbumSummary({ ...album, id: album.id }) : null));
const playlists = (raw: RawResults, offset: number) => toPage(raw.playlists, offset, mapPlaylistSummary);
const artists = (raw: RawResults, offset: number) =>
  toPage(raw.artists, offset, (artist) => (artist.id ? mapArtistSummary({ ...artist, id: artist.id }) : null));

export const searchSongs = async (transport: Transport, query: string, offset = 0): Promise<Page<Song>> =>
  songs(await request(transport, 'track', query, offset), offset);

export const searchAlbums = async (transport: Transport, query: string, offset = 0): Promise<Page<AlbumSummary>> =>
  albums(await request(transport, 'album', query, offset), offset);

export const searchPlaylists = async (transport: Transport, query: string, offset = 0): Promise<Page<PlaylistSummary>> =>
  playlists(await request(transport, 'playlist', query, offset), offset);

export const searchArtists = async (transport: Transport, query: string, offset = 0): Promise<Page<ArtistSummary>> =>
  artists(await request(transport, 'artist', query, offset), offset);

/** The first page of all four types in one request. */
export async function searchAll(transport: Transport, query: string) {
  const raw = await request(transport, 'track,album,playlist,artist', query, 0);
  return { songs: songs(raw, 0), albums: albums(raw, 0), playlists: playlists(raw, 0), artists: artists(raw, 0) };
}
