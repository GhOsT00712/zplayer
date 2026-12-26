import { useEffect, useState } from 'react';
import type { SearchResults } from '../core/model';
import { useLibraryValue, type Value } from './useLibraryValue';

export const SEARCH_DEBOUNCE_MS = 450;

const nothing: SearchResults = { songs: [], albums: [], playlists: [], artists: [], hidden: 0 };

/** The best 10 songs, albums, playlists and artists on Spotify, in one request once typing pauses. `data.query` is what they answer. */
export function useSearch(text: string): Value<SearchResults & { query: string }> {
  const [query, setQuery] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text]);
  return useLibraryValue(async (library) => ({ query, ...(query ? await library.search(query) : nothing) }), [query]);
}
