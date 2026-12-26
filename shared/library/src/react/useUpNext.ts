import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { Song } from '../core/model';
import { createUpNext, type UpNextState } from '../core/playback/upNext';
import { useLibraryContext } from './LibraryProvider';

const waiting: UpNextState = { status: 'loading', songs: [] };
const never = () => () => {};

/** The next songs and the playlist they come from. Asks Spotify only while `enabled`. */
export function useUpNext(enabled: boolean): UpNextState & { retry: () => void; play: (song: Song) => Promise<void> } {
  const { library, engine } = useLibraryContext();
  const upNext = useMemo(() => library && createUpNext({ reader: library.playing, engine, playlist: library.playlistNamed }), [library, engine]);
  const state = useSyncExternalStore(upNext?.subscribe ?? never, upNext?.getState ?? (() => waiting));
  useEffect(() => {
    if (!upNext || !enabled) return;
    const look = () => {
      const { song, shuffle, repeat } = engine.getState();
      upNext.watch(song && { song, shuffle, repeat });
    };
    look();
    const stop = engine.subscribe(look);
    return () => { stop(); upNext.watch(undefined); };
  }, [upNext, engine, enabled]);
  return { ...state, retry: () => upNext?.retry(), play: async (song) => upNext?.play(song) };
}
