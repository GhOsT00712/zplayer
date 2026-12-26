import { useCallback, useEffect, useRef, useState } from 'react';
import type { Song } from '../core/model';
import { fetchComingUp, learnSongs, type KnownSongs } from '../core/spotify/player';
import { useLibraryContext } from './LibraryProvider';

/** Spotify takes a moment to say what it has just started. */
const AFTER_PLAY_MS = [800, 2000, 4000];
/** A song further on than the time since play was pressed, and this, was playing before. */
const SLACK_MS = 3000;

const NONE: KnownSongs = { songs: [] };

export interface ComingUp {
  songs: Song[];
  /** Still reading what is remembered, or play was pressed and the songs aren't here yet. */
  waiting: boolean;
  /** Play was pressed, and Spotify never said what is coming up. */
  missed: boolean;
  error?: unknown;
  /** Call once this has been told to play; `fromTop` when no song was picked. */
  look: (fromTop?: boolean) => void;
}

/**
 * Songs of a playlist Spotify won't list: the ones remembered, and those that come up while it plays. Looks
 * again at every new song. Remembered until the playlist changes. Pass undefined when there is nothing to look for.
 */
export function useComingUp(id: string | undefined, playingId: string | undefined): ComingUp {
  const { library } = useLibraryContext();
  const [state, setState] = useState<{ id?: string; known: KnownSongs; error?: unknown }>({ known: NONE });
  const [asked, setAsked] = useState(0);
  const [waiting, setWaiting] = useState(false);
  const [missed, setMissed] = useState(false);
  const expecting = useRef(false);
  /** When play was pressed without picking a song. */
  const topAt = useRef<number | undefined>(undefined);
  /** The version Spotify gave last; undefined when it couldn't be read, and then nothing is remembered. */
  const version = useRef<Promise<string | undefined>>(Promise.resolve(undefined));

  // what is remembered shows at once, and goes if the playlist turns out to have changed
  useEffect(() => {
    if (!id || !library) return;
    let stopped = false;
    const kept = library.keptSongs(id).catch((): Song[] => []);
    const checked = kept.then(() => library.checkPlaylistVersion(id));
    version.current = checked.catch(() => undefined);
    void kept.then((songs) => { if (!stopped) setState((before) => (before.id === id ? before : { id, known: { songs } })); });
    void checked.then(() => library.keptSongs(id)).then((songs) => {
      if (!stopped && !songs.length) setState((before) => ({ ...before, id, known: NONE }));
    }).catch(() => {}); // offline: what is remembered stays
    return () => { stopped = true; };
  }, [library, id, asked]);

  useEffect(() => {
    if (!id || !library) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const delays = expecting.current ? [...AFTER_PLAY_MS] : [asked || playingId ? AFTER_PLAY_MS[0]! : 0];
    const settle = () => { expecting.current = false; topAt.current = undefined; setWaiting(false); };
    const lookNow = async () => {
      const found = await fetchComingUp(library.playing, `spotify:playlist:${id}`);
      if (stopped || !found?.songs.length) return false;
      const seen = { ...found, fromTop: topAt.current !== undefined && (found.positionMs ?? Infinity) <= Date.now() - topAt.current + SLACK_MS };
      const current = await version.current;
      const songs = current && await library.keepSongs(id, current, seen).catch(() => undefined);
      if (stopped) return false;
      setMissed(false);
      setState((before) => ({ id, known: songs ? { songs } : learnSongs(before.id === id ? before.known : NONE, seen) }));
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
          if (expecting.current) setState((before) => ({ id, known: before.id === id ? before.known : NONE, error }));
          settle();
        });
      }, delay);
    };
    next();
    return () => { stopped = true; clearTimeout(timer); };
  }, [library, id, playingId, asked]);

  const look = useCallback((fromTop = false) => {
    expecting.current = true;
    topAt.current = fromTop ? Date.now() : undefined;
    setWaiting(true);
    setMissed(false);
    setState((before) => ({ ...before, error: undefined }));
    setAsked((n) => n + 1);
  }, []);
  const mine = state.id === id;
  return { songs: mine ? state.known.songs : [], waiting: waiting || (!!id && !mine), missed, error: mine ? state.error : undefined, look };
}
