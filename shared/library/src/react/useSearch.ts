import { useEffect, useMemo, useState } from 'react';
import type { AlbumSummary, ArtistSummary, PlaylistSummary, Song } from '../core/model';
import { useInfiniteList, type InfiniteList } from './useInfiniteList';
import { useLibraryContext } from './LibraryProvider';

export const SEARCH_DEBOUNCE_MS = 450;

export interface SearchLists {
  /** The query the lists answer. It trails the typed text by SEARCH_DEBOUNCE_MS. */
  query: string;
  songs: InfiniteList<Song>;
  albums: InfiniteList<AlbumSummary>;
  playlists: InfiniteList<PlaylistSummary>;
  artists: InfiniteList<ArtistSummary>;
}

const nothing = { items: [], next: null };

/** Pages in a row with nothing to show (Spotify can send nulls) before a list stops and offers to look further. */
const PAUSE_AFTER = 5;

/**
 * Spotify search for songs, albums, playlists and artists, 10 of each per page. One request fills all
 * four lists, so call this above the pivots: switching between them keeps the query and asks for nothing.
 */
export function useSearch(text: string): SearchLists {
  const { library } = useLibraryContext();
  const [query, setQuery] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text]);

  const results = useMemo(() => (library && query ? library.search(query) : null), [library, query]);
  const songs = useInfiniteList<Song>(async (offset) => results?.songs(offset) ?? nothing, [results], undefined, !!results, PAUSE_AFTER);
  const albums = useInfiniteList<AlbumSummary>(async (offset) => results?.albums(offset) ?? nothing, [results], undefined, !!results, PAUSE_AFTER);
  const playlists = useInfiniteList<PlaylistSummary>(async (offset) => results?.playlists(offset) ?? nothing, [results], undefined, !!results, PAUSE_AFTER);
  const artists = useInfiniteList<ArtistSummary>(async (offset) => results?.artists(offset) ?? nothing, [results], undefined, !!results, PAUSE_AFTER);

  // The four first pages fail together, so a retry on one brings back all of them.
  const retryFirst = () => {
    for (const list of [songs, albums, playlists, artists]) if (list.error && !list.items.length) list.retry();
  };
  const together = <T>(list: InfiniteList<T>) => (list.error && !list.items.length ? { ...list, retry: retryFirst } : list);
  return { query, songs: together(songs), albums: together(albums), playlists: together(playlists), artists: together(artists) };
}
