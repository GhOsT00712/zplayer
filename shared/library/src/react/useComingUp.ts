import { useCallback, useEffect, useRef, useState } from 'react';
import type { Song } from '../core/model';
import { addComingUp, fetchComingUp } from '../core/spotify/player';
import { useLibraryContext } from './LibraryProvider';

/** Spotify takes a moment to say what it has just started. */
const AFTER_PLAY_MS = [800, 2000, 4000];

export interface ComingUp {
  songs: Song[];
  /** Still reading what is remembered, or play was pressed and the songs aren't here yet. */
  waiting: boolean;
  /** Play was pressed, and Spotify never said what is coming up. */
  missed: boolean;
  error?: unknown;
  /** Call once this has been told to play. */
  look: () => void;
}

/**
 * Songs of a playlist Spotify won't list: the ones remembered, and those that come up while it plays. Looks
 * again at every new song. Remembered until the playlist changes. Pass undefined when there is nothing to look for.
 */
export function useComingUp(id: string | undefined, playingId: string | undefined): ComingUp {
  const { transport, library } = useLibraryContext();
  const [state, setState] = useState<{ id?: string; songs: Song[]; error?: unknown }>({ songs: [] });
  const [asked, setAsked] = useState(0);
  const [waiting, setWaiting] = useState(false);
  const [missed, setMissed] = useState(false);
  const expecting = useRef(false);
  /** The version Spotify gave last; undefined when it couldn't be read, and then nothing is remembered. */
  const version = useRef<Promise<string | undefined>>(Promise.resolve(undefined));

  // what is remembered shows at once, and goes if the playlist turns out to have changed
  useEffect(() => {
    if (!id || !library) return;
    let stopped = false;
    const kept = library.keptSongs(id).catch((): Song[] => []);
    const checked = kept.then(() => library.checkPlaylistVersion(id));
    version.current = checked.catch(() => undefined);
    void kept.then((songs) => { if (!stopped) setState((before) => (before.id === id ? before : { id, songs })); });
    void checked.then(() => library.keptSongs(id)).then((songs) => {
      if (!stopped && !songs.length) setState((before) => ({ ...before, id, songs: [] }));
    }).catch(() => {}); // offline: what is remembered stays
    return () => { stopped = true; };
  }, [library, id, asked]);

  useEffect(() => {
    if (!id || !library) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const delays = expecting.current ? [...AFTER_PLAY_MS] : [asked || playingId ? AFTER_PLAY_MS[0]! : 0];
    const settle = () => { expecting.current = false; setWaiting(false); };
    const lookNow = async () => {
      const found = await fetchComingUp(transport, `spotify:playlist:${id}`);
      if (stopped || !found?.length) return false;
      const current = await version.current;
      const songs = current && await library.keepSongs(id, current, found).catch(() => undefined);
      if (stopped) return false;
      setMissed(false);
      setState((before) => ({ id, songs: songs || addComingUp(before.id === id ? before.songs : [], found) }));
      return true;
    };
    const next = () => {
      const delay = delays.shift();
      if (delay === undefined) { if (expecting.current) setMissed(true); return settle(); }
      timer = setTimeout(() => {
        lookNow().then((got) => {
          if (stopped) return;
          if (got) settle(); else next();
        }, (error: unknown) => {
          if (stopped) return;
          // a look nobody asked for fails quietly
          if (expecting.current) setState((before) => ({ id, songs: before.id === id ? before.songs : [], error }));
          settle();
        });
      }, delay);
    };
    next();
    return () => { stopped = true; clearTimeout(timer); };
  }, [transport, library, id, playingId, asked]);

  const look = useCallback(() => {
    expecting.current = true;
    setWaiting(true);
    setMissed(false);
    setState((before) => ({ ...before, error: undefined }));
    setAsked((n) => n + 1);
  }, []);
  const mine = state.id === id;
  return { songs: mine ? state.songs : [], waiting: waiting || (!!id && !mine), missed, error: mine ? state.error : undefined, look };
}
