import type { AlbumSummary } from '../core/model';
import { isNameOnly } from '../core/spotify/artists';
import { useInfiniteList, type InfiniteList } from './useInfiniteList';
import { useLibraryContext } from './LibraryProvider';

/** What Spotify lists by an artist, in your library or not: albums, then singles, 10 per request. */
export function useArtistReleases(id: string): InfiniteList<AlbumSummary> {
  const { library } = useLibraryContext();
  return useInfiniteList<AlbumSummary>(
    async (cursor) => (library ? library.artistReleases(id, cursor) : { items: [], next: null }),
    [library, id], undefined, !!library && !isNameOnly(id));
}
