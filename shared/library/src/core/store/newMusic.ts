import type { AlbumSummary, ArtistRef } from '../model';
import { STORES, done, finished, getMeta } from './db';

/** One artist we look for new releases by, and what the last look found. */
export interface TrackedArtist {
  id: string;
  name: string;
  checkedAt?: number;
  releases: AlbumSummary[];
}

/** The artists Spotify finds for a genre. */
export interface GenreArtists { genre: string; artists: ArtistRef[] }

/** Saved as one row of the meta store, so it needs no database upgrade and is wiped with the library. */
export interface NewMusicState {
  version: 1;
  /** Best first. */
  artists: TrackedArtist[];
  rankedAt?: number;
  /** The ranking used Spotify's top artists (the sign-in has user-top-read). */
  usedTop?: boolean;
  /** Which artists belong to which genre, read once a month. A reading under way is kept in `scanning`, so closing the app loses little. */
  scan?: GenreArtists[];
  scanning?: GenreArtists[];
  scannedAt?: number;
  /** The user's genres, best first, and artists in them that the user doesn't know yet. */
  genres?: string[];
  genreArtists?: TrackedArtist[];
  /** No requests between these two times. A pause that began in the future came from a wrong clock and doesn't count. */
  pausedAt?: number;
  pausedUntil?: number;
  /** Why the last check stopped early. Stays after the pause, until the next check starts. */
  pauseReason?: 'limited' | 'failed';
}

const KEY = 'newMusic';

export async function loadNewMusic(db: IDBDatabase): Promise<NewMusicState | undefined> {
  const state = await getMeta<NewMusicState>(db, KEY);
  return state?.version === 1 ? state : undefined;
}

/** False, and nothing saved, when another account has signed in since the check began. */
export async function saveNewMusic(db: IDBDatabase, accountId: string, state: NewMusicState): Promise<boolean> {
  const tx = db.transaction(STORES.meta, 'readwrite');
  const store = tx.objectStore(STORES.meta);
  const owner = await done<{ value: string } | undefined>(store.get('accountId'));
  const mine = owner?.value === accountId;
  if (mine) store.put({ key: KEY, value: state });
  await finished(tx);
  return mine;
}
