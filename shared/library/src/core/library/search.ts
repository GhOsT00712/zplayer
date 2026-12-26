import type { Transport } from '../transport';
import { searchAlbums, searchAll, searchArtists, searchPlaylists, searchSongs } from '../spotify/search';

/**
 * One query's results as four lists. Their first pages share one request, so showing another type
 * costs nothing; each list then pages by itself. After a failure the next read asks again.
 */
export function createSearch(transport: Transport, query: string) {
  let shared: ReturnType<typeof searchAll> | null = null;
  const first = () =>
    (shared ??= searchAll(transport, query).catch((error: unknown) => {
      shared = null;
      throw error;
    }));
  return {
    songs: async (offset = 0) => (offset ? searchSongs(transport, query, offset) : (await first()).songs),
    albums: async (offset = 0) => (offset ? searchAlbums(transport, query, offset) : (await first()).albums),
    playlists: async (offset = 0) => (offset ? searchPlaylists(transport, query, offset) : (await first()).playlists),
    artists: async (offset = 0) => (offset ? searchArtists(transport, query, offset) : (await first()).artists),
  };
}
