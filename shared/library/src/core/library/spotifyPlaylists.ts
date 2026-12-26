import type { PlaylistSummary, SpotifyPlaylists } from '../model';
import { retryAfterSeconds, type Transport } from '../transport';
import { fetchPlaylist, playlistRefused } from '../spotify/playlists';
import { STORES, done, finished, getMeta } from '../store/db';

/*
 * Spotify leaves the playlists it makes (Release Radar, Discover Weekly, New Music Friday) out of search and of
 * the user's list, and never lists their songs. With the id it does give the name and cover, and plays them.
 */

/** Spotify's new-release playlists: New Music Friday India, New Music Friday, All New Pop, Pop Rising, All New Indie. */
export const FRESH = ['37i9dQZF1DX4ghkRUdIogy', '37i9dQZF1DX4JAvHpjipBk', '37i9dQZF1DX11otjJ7crqp', '37i9dQZF1DWUa8ZRTfalHk', '37i9dQZF1DXdbXrPNafg9d'];
/** Found ones beyond this drop off the end. */
const KEPT = 30;
/** Covers change every week. */
const READ_EVERY_MS = 20 * 60 * 60_000;

/** One row of the meta store, wiped with the library. */
interface State extends SpotifyPlaylists {
  /** Taken off by the user: not added again just because they were played. */
  removed: string[];
  readAt?: number;
}
const KEY = 'spotifyPlaylists';
const EMPTY: State = { saved: [], fresh: [], removed: [] };

export const isSpotifyMade = (id: string) => id.startsWith('37i9dQZ');
/** Made for this user (Discover Weekly, Release Radar, daily mixes), not for everyone. */
const isPersonal = (id: string) => /^37i9dQZ(EVX|F1E)/.test(id);

/** The id in a playlist link or URI. */
export const playlistIdOf = (link: string): string | undefined => /playlist[/:]([A-Za-z0-9]{22})(?![A-Za-z0-9])/.exec(link)?.[1];

/** Reads and writes in one transaction, so what the user just did is never lost to a reading under way. */
async function update(db: IDBDatabase, change: (state: State) => State): Promise<void> {
  const tx = db.transaction(STORES.meta, 'readwrite');
  const store = tx.objectStore(STORES.meta);
  const row = await done<{ value: State } | undefined>(store.get(KEY));
  store.put({ key: KEY, value: change(row?.value ?? EMPTY) });
  await finished(tx);
}

/** The ones made for the user first, then the latest found or added. */
export async function spotifyPlaylists(db: IDBDatabase): Promise<SpotifyPlaylists> {
  const { saved, fresh } = (await getMeta<State>(db, KEY)) ?? EMPTY;
  return { saved: [...saved].sort((a, b) => Number(isPersonal(b.id)) - Number(isPersonal(a.id))), fresh };
}

export async function addPlaylist(db: IDBDatabase, transport: Transport, link: string): Promise<void> {
  const id = playlistIdOf(link);
  if (!id) throw { message: "that isn't a Spotify playlist link" };
  const playlist = await fetchPlaylist(transport, id).catch((error: unknown) => {
    throw playlistRefused(error) ? { message: "Spotify can't open this playlist" } : error;
  });
  await update(db, (state) => ({
    ...state, saved: [playlist, ...state.saved.filter((p) => p.id !== id)], removed: state.removed.filter((other) => other !== id),
  }));
}

export const removePlaylist = (db: IDBDatabase, id: string) =>
  update(db, (state) => ({ ...state, saved: state.saved.filter((p) => p.id !== id), removed: [...state.removed.filter((other) => other !== id), id] }));

/**
 * Adds the ones among `played` (latest first) that are new, and once a day reads every name and cover again.
 * True when something was saved. Stops quietly when offline or limited: the next sync tries again.
 */
export async function refreshSpotifyPlaylists(db: IDBDatabase, transport: Transport, played: string[], now = Date.now()): Promise<boolean> {
  const state = (await getMeta<State>(db, KEY)) ?? EMPTY;
  const due = Math.abs(now - (state.readAt ?? 0)) >= READ_EVERY_MS;
  const held = new Set([...state.saved.map((p) => p.id), ...state.removed]);
  const found = [...new Set(played)].filter((id) => isSpotifyMade(id) && !held.has(id));
  const wanted = due ? [...found, ...FRESH, ...state.saved.map((p) => p.id)] : found;
  if (!wanted.length) return false;
  const read = new Map<string, PlaylistSummary>();
  let complete = true;
  for (const id of new Set(wanted)) {
    try {
      read.set(id, await fetchPlaylist(transport, id));
    } catch (error) {
      if (playlistRefused(error)) continue; // gone, or not for this account
      complete = false;
      if (retryAfterSeconds(error) !== null || !(error as { status?: number }).status) break;
    }
  }
  await update(db, (latest) => {
    const known = new Set([...latest.saved.map((p) => p.id), ...latest.removed]);
    const added = found.flatMap((id) => (known.has(id) ? [] : read.get(id) ?? []));
    const current = (p: PlaylistSummary) => read.get(p.id) ?? p;
    return {
      ...latest,
      saved: [...added, ...latest.saved.map(current)].slice(0, KEPT),
      fresh: due ? FRESH.flatMap((id) => read.get(id) ?? latest.fresh.find((p) => p.id === id) ?? []) : latest.fresh,
      readAt: due && complete ? now : latest.readAt,
    };
  });
  return true;
}
