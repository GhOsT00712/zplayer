import type { Song } from '../model';
import type { Transport } from '../transport';
import { learnSongs, type Glimpse, type KnownSongs } from '../spotify/player';
import { fetchPlaylist } from '../spotify/playlists';
import { STORES, done, finished, getMeta } from '../store/db';

/*
 * Songs seen while a playlist Spotify won't list was playing. Good for one version of the playlist: they go as
 * soon as Spotify says it has changed, when it is taken off the list, and with the library at sign-out.
 */

interface Kept extends KnownSongs { id: string; version: string }
const KEY = 'playlistSongs';
/** Playlists remembered; the one played longest ago goes first. */
const KEPT = 30;

/** Reads and writes in one transaction, so two looks at once never lose songs. */
async function update(db: IDBDatabase, change: (rows: Kept[]) => Kept[]): Promise<void> {
  const tx = db.transaction(STORES.meta, 'readwrite');
  const store = tx.objectStore(STORES.meta);
  const row = await done<{ value: Kept[] } | undefined>(store.get(KEY));
  store.put({ key: KEY, value: change(row?.value ?? []) });
  await finished(tx);
}

export const keptSongs = async (db: IDBDatabase, id: string): Promise<Song[]> =>
  ((await getMeta<Kept[]>(db, KEY)) ?? []).find((row) => row.id === id)?.songs ?? [];

export const forgetSongs = (db: IDBDatabase, id: string) => update(db, (rows) => rows.filter((row) => row.id !== id));

/** Asks Spotify for the playlist's version, and forgets the songs of any other one. */
export async function checkVersion(db: IDBDatabase, transport: Transport, id: string): Promise<string | undefined> {
  const { snapshotId } = await fetchPlaylist(transport, id);
  await update(db, (rows) => rows.filter((row) => row.id !== id || row.version === snapshotId));
  return snapshotId;
}

/** Adds a look to what is known of this version. Gives every song known, in the playlist's order. */
export async function keepSongs(db: IDBDatabase, id: string, version: string, seen: Glimpse): Promise<Song[]> {
  let songs: Song[] = [];
  await update(db, (rows) => {
    const known = learnSongs(rows.find((row) => row.id === id && row.version === version) ?? { songs: [] }, seen);
    songs = known.songs;
    return [{ id, version, ...known }, ...rows.filter((row) => row.id !== id)].slice(0, KEPT);
  });
  return songs;
}
