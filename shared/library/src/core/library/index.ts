import type { PlaylistSummary, SearchResults, Song } from '../model';
import { withBackoff, type Transport } from '../transport';
import { createAccountGuard } from '../sync/accountGuard';
import { refreshNewMusic, type NewMusicOptions } from '../sync/refreshNewMusic';
import { loadNewMusic } from '../store/newMusic';
import { newMusicView } from './newMusic';
import { fetchArtistReleases, fetchSongArtist } from '../spotify/artists';
import { addPlaylist, playlistIdOf, refreshSpotifyPlaylists, removePlaylist, spotifyPlaylists } from './spotifyPlaylists';
import { checkVersion, forgetSongs, keepSongs, keptSongs } from './playlistSongs';
import { createPlayingReader } from '../playback/playingReader';
import type { Glimpse } from '../spotify/player';
import { fetchPlaylist, fetchPlaylistSongs, playlistRefused } from '../spotify/playlists';
import { matchPlaylists, searchAll, searchMorePlaylists, SEARCH_PAGE } from '../spotify/search';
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

/** With fewer playlists than this, search asks for more in place of the blank ones. */
const FEW_PLAYLISTS = 5;

/** One library per signed-in app: sections, sync, like, history and search over one transport. */
export async function createLibrary({ transport, db }: LibraryOptions) {
  const database = db ?? (await openLibraryDb());
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach((listener) => listener());
  /** One merge at a time: two at once would both add the same plays. */
  let merging: Promise<void> | null = null;
  /** Playlists the last merge saw in the recent plays. */
  let playedFrom: string[] = [];
  /** Its own listeners: a new-music check must not make the song lists reload. */
  const newMusicListeners = new Set<() => void>();
  const newMusicChanged = () => newMusicListeners.forEach((listener) => listener());
  let checking: Promise<void> = Promise.resolve();
  const guard = createAccountGuard();
  /** Playlists looked up by id while this account is signed in. */
  let named = new Map<string, PlaylistSummary>();
  /** A whole sync is worth waiting two minutes for, where a screen that is loading gives up after one. */
  const patient = withBackoff(transport, { retries: 1, minWaitSeconds: 61, maxWaitSeconds: 120 });

  return {
    /** Called when the index changes (sync progress, like, history), so open sections can reload. */
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** Runs a sign-in or sign-out so that what is under way for one account never ends up in another's library. */
    changeAccount: <T>(task: () => Promise<T>) => guard.change(task).finally(() => { named = new Map(); }),
    sync: () => guard.job(patient, (mine) => syncLibrary({
      transport: mine, db: database, onProgress: changed, onWiped: () => { changed(); newMusicChanged(); },
    })),
    lastSyncedAt: () => lastSyncedAt(database),
    songs: (offset?: number) => songsPage(database, offset),
    history: (offset?: number) => historyPage(database, offset),
    albums: (offset?: number) => albumsPage(database, offset),
    artists: (offset?: number) => artistsPage(database, offset),
    /** Playlists whose songs Spotify lets us read (yours and collaborative). Ones you only saved are left out. */
    playlists: async () => (await allPlaylists(database)).filter((playlist) => playlist.readable),
    /** Playlists Spotify makes, from what was saved. No requests. */
    spotifyPlaylists: () => spotifyPlaylists(database),
    async addSpotifyPlaylist(link: string) {
      await guard.action(transport, (mine) => addPlaylist(database, mine, link));
      changed();
    },
    async removeSpotifyPlaylist(id: string) {
      await guard.action(transport, async () => { await removePlaylist(database, id); await forgetSongs(database, id); });
      changed();
    },
    /** Picks up the ones the user played, seen by mergeRecentPlays. Never rejects. */
    refreshSpotifyPlaylists: () => guard.job(transport, (mine) => refreshSpotifyPlaylists(database, mine, playedFrom))
      .then((saved) => { if (saved) changed(); }, () => {}),
    /** Songs remembered of a playlist Spotify won't list. No requests. */
    keptSongs: (id: string) => keptSongs(database, id),
    /** The playlist's version now. Forgets the songs remembered of an older one. */
    checkPlaylistVersion: (id: string) => guard.job(transport, (mine) => checkVersion(database, mine, id)),
    keepSongs: (id: string, version: string, seen: Glimpse) => guard.job(transport, () => keepSongs(database, id, version, seen)),
    /** What plays now and what is next, from Spotify. */
    playing: createPlayingReader(transport),
    /** A playlist by id, for its name: from what is saved, else asked for once. Undefined when Spotify doesn't give it. */
    async playlistNamed(id: string): Promise<PlaylistSummary | undefined> {
      const mine = named;
      const { saved, fresh } = await spotifyPlaylists(database);
      const known = mine.get(id) ?? [...await allPlaylists(database), ...saved, ...fresh].find((playlist) => playlist.id === id);
      if (known) return known;
      const found = await fetchPlaylist(transport, id).catch(() => undefined);
      if (found) mine.set(id, found);
      return found;
    },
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
    /**
     * The best 10 songs, albums, playlists and artists on Spotify. Nothing it finds is added to the library.
     * Spotify leaves out the playlists it makes and private ones, so the ones known here come first. A playlist link finds that playlist, also one Spotify leaves out.
     */
    async search(query: string): Promise<SearchResults> {
      const linked = playlistIdOf(query);
      if (linked) {
        const playlist = await fetchPlaylist(transport, linked).catch((error: unknown) => {
          if (playlistRefused(error) || (error as { status?: number }).status === 400) return undefined;
          throw error;
        });
        return { songs: [], albums: [], playlists: playlist ? [playlist] : [], artists: [], hidden: 0 };
      }
      const [found, { saved, fresh }, own] = await Promise.all([searchAll(transport, query), spotifyPlaylists(database), allPlaylists(database)]);
      const known = matchPlaylists(query, [...saved, ...fresh, ...own]);
      const once = (playlists: PlaylistSummary[]) => playlists.filter((playlist, i) => playlists.findIndex(({ id }) => id === playlist.id) === i);
      let playlists = once([...known, ...found.playlists]);
      // what was found already is worth showing even when this fails
      if (found.hidden && playlists.length < FEW_PLAYLISTS) playlists = once([...playlists, ...await searchMorePlaylists(transport, query).catch(() => [])]);
      return { ...found, playlists: playlists.slice(0, SEARCH_PAGE) };
    },
    async like(song: Song) {
      await guard.action(transport, (mine) => like(database, mine, song));
      changed();
    },
    async unlike(song: Song) {
      await guard.action(transport, (mine) => unlike(database, mine, song));
      changed();
    },
    async recordPlay(song: Song) {
      await guard.action(transport, () => recordPlay(database, song));
      changed();
    },
    mergeRecentPlays: () => guard.job(transport, (mine) => {
      merging ??= mergeRecentPlays(database, mine)
        .then(({ added, playlists }) => { playedFrom = playlists; if (added) changed(); })
        .finally(() => { merging = null; });
      return merging;
    }),
    /** What came out last week by the user's artists and in their genres, from what the last check saved. No requests. */
    newMusic: async () => newMusicView(await loadNewMusic(database), Date.now()),
    /** Looks for what is due (once a day), one run after another. Never rejects. */
    refreshNewMusic(options: NewMusicOptions) {
      checking = checking.then(() => guard.job(transport, (mine) => refreshNewMusic({
        ...options, transport: mine, db: database, onChange: newMusicChanged,
      }))).catch(() => {}); // the index was closed under it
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
