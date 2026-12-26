import type { Song } from '../model';
import type { Transport } from '../transport';
import { refreshNewMusic, type NewMusicOptions } from '../sync/refreshNewMusic';
import { loadNewMusic } from '../store/newMusic';
import { newMusicView } from './newMusic';
import { createSearch } from './search';
import { fetchArtistReleases, fetchSongArtist } from '../spotify/artists';
import { fetchPlaylistSongs } from '../spotify/playlists';
import { likedIds } from '../store/songs';
import { allPlaylists } from '../store/playlists';
import { openLibraryDb } from '../store/db';
import { syncLibrary, lastSyncedAt } from '../sync/syncLibrary';
import { like, unlike } from './like';
import { mergeRecentPlays, recordPlay } from './history';
import { albumPage, albumsPage, artistPage, artistsPage, historyPage, songsPage } from './queries';

export interface LibraryOptions {
  transport: Transport;
  /** Open database; defaults to the shared IndexedDB one. */
  db?: IDBDatabase;
}

/** One library per signed-in app: sections, sync, like, history and search over one transport. */
export async function createLibrary({ transport, db }: LibraryOptions) {
  const database = db ?? (await openLibraryDb());
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach((listener) => listener());
  /** One merge at a time: two at once would both add the same plays. */
  let merging: Promise<void> | null = null;
  /** Its own listeners: a new-music check must not make the song lists reload. */
  const newMusicListeners = new Set<() => void>();
  const newMusicChanged = () => newMusicListeners.forEach((listener) => listener());
  let checking: Promise<void> = Promise.resolve();

  return {
    /** Called when the index changes (sync progress, like, history), so open sections can reload. */
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    sync: () => syncLibrary({ transport, db: database, onProgress: changed, onWiped: newMusicChanged }),
    lastSyncedAt: () => lastSyncedAt(database),
    songs: (offset?: number) => songsPage(database, offset),
    history: (offset?: number) => historyPage(database, offset),
    albums: (offset?: number) => albumsPage(database, offset),
    artists: (offset?: number) => artistsPage(database, offset),
    /** Playlists whose songs Spotify lets us read (yours and collaborative). Ones you only saved are left out. */
    playlists: async () => (await allPlaylists(database)).filter((playlist) => playlist.readable),
    likedIds: () => likedIds(database),
    album: (id: string) => albumPage(database, transport, id),
    /** Your songs by one artist; undefined when you have none. */
    artist: (id: string) => artistPage(database, id),
    /** What Spotify lists by any artist: albums, then singles. */
    artistReleases: (id: string, cursor?: number) => fetchArtistReleases(transport, id, cursor),
    songArtist: (song: Song) => fetchSongArtist(transport, song),
    playlistSongs: async (id: string, offset?: number) => {
      const page = await fetchPlaylistSongs(transport, id, offset);
      return { items: page.items.map((entry) => entry.song), next: page.next };
    },
    /** Songs, albums, playlists and artists on Spotify. Nothing it finds is added to the library. */
    search: (query: string) => createSearch(transport, query),
    async like(song: Song) {
      await like(database, transport, song);
      changed();
    },
    async unlike(song: Song) {
      await unlike(database, transport, song);
      changed();
    },
    async recordPlay(song: Song) {
      await recordPlay(database, song);
      changed();
    },
    mergeRecentPlays() {
      merging ??= mergeRecentPlays(database, transport)
        .then((added) => { if (added) changed(); })
        .finally(() => { merging = null; });
      return merging;
    },
    /** Recent releases by the user's artists, from what the last check saved. No requests. */
    newMusic: async () => newMusicView(await loadNewMusic(database), Date.now()),
    /** Checks artists that are due (once a day), one run after another. Never rejects. */
    refreshNewMusic(options: NewMusicOptions) {
      checking = checking.then(() => refreshNewMusic({
        ...options, transport, db: database, onChange: newMusicChanged,
      })).catch(() => {}); // the index was closed under it
      return checking;
    },
    subscribeNewMusic(listener: () => void) {
      newMusicListeners.add(listener);
      return () => void newMusicListeners.delete(listener);
    },
    close: () => database.close(),
  };
}

export type Library = Awaited<ReturnType<typeof createLibrary>>;
