import type { Failure, Page, Playlist, PlaylistSummary, Song } from '../model';
import type { Transport } from '../transport';
import { isSong, mapPlaylist, mapPlaylistSummary, mapSong, nextOffset, type RawPage, type RawPlaylist, type RawTrack } from './mappers';

export const PLAYLIST_PAGE = 50;

/** A song in a playlist and when it was added there. */
export interface PlaylistSong { song: Song; addedAt?: number }

export async function fetchPlaylists(transport: Transport, accountId: string, offset = 0): Promise<Page<Playlist>> {
  const page = await transport.call<RawPage<RawPlaylist | null>>(`/me/playlists?limit=${PLAYLIST_PAGE}&offset=${offset}`);
  return {
    items: page.items.filter((raw): raw is RawPlaylist => !!raw).map((raw) => mapPlaylist(raw, accountId)),
    next: nextOffset(page, offset),
  };
}

/**
 * Spotify will not list this playlist's songs (404 for its own editorial ones), as opposed to a passing problem.
 * A playlist the library knows as readable is never refused: a 404 there means it was deleted.
 */
export function playlistRefused(error: unknown, playlist: object = {}): boolean {
  if ('readable' in playlist && playlist.readable === true) return false;
  const status = (error as Partial<Failure> | undefined)?.status;
  return status === 403 || status === 404;
}

export const fetchPlaylist = async (transport: Transport, id: string): Promise<PlaylistSummary> =>
  mapPlaylistSummary(await transport.call<RawPlaylist>(`/playlists/${encodeURIComponent(id)}`));

/** Songs of one playlist. Spotify refuses its own editorial playlists and any it does not let you see. */
export async function fetchPlaylistSongs(transport: Transport, id: string, offset = 0): Promise<Page<PlaylistSong>> {
  const page = await transport.call<RawPage<{ added_at?: string | null; item?: RawTrack | null; track?: RawTrack | null }>>(
    `/playlists/${encodeURIComponent(id)}/items?limit=${PLAYLIST_PAGE}&offset=${offset}`,
  );
  const items: PlaylistSong[] = [];
  for (const entry of page.items) {
    const track = entry.item ?? entry.track; // Spotify renamed `track` to `item`
    if (isSong(track)) items.push({ song: mapSong(track), addedAt: entry.added_at ? Date.parse(entry.added_at) : undefined });
  }
  return { items, next: nextOffset(page, offset) };
}
