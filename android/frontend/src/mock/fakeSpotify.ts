// The browser preview's Spotify: the library's transport answering from the design mock's invented
// library (../shared/data.ts), so the real screens and hooks run in a plain browser.
import type { Method, Transport } from '@zplayer/library';
import { albums, allSongs, devices as mockDevices, likedSongs, playlists, recentlyPlayed, searchLibrary, topArtists, type MockPlaylist, type MockSong } from '../shared/data';

export const MOCK_ACCOUNT = { id: 'mock-user-01', display_name: 'Alex Rivera', product: 'premium' };

const raw = (song: MockSong, withAlbum = true) => ({
  id: song.id, uri: `spotify:track:${song.id}`, name: song.title, type: 'track', duration_ms: song.durationMs,
  track_number: song.number, disc_number: 1,
  artists: [{ id: song.album.artist.id, name: song.artist }],
  ...(withAlbum ? { album: { id: song.album.id, name: song.album.title, images: [{ url: song.album.art, width: 300 }] } } : {}),
});

const rawPlaylist = (p: MockPlaylist) => ({
  id: p.id, uri: `spotify:playlist:${p.id}`, name: p.title, snapshot_id: 'v1', collaborative: false,
  owner: { id: p.owned ? MOCK_ACCOUNT.id : 'someone-else', display_name: p.owner }, items: { total: p.count },
  images: [{ url: p.art, width: 300 }],
});

/** Someone else's playlist lists its songs; Spotify's own refuses (undefined). The mock data has none for either. */
export const songsOf = (p: MockPlaylist): MockSong[] | undefined =>
  p.owned ? p.tracks : p.owner === 'Spotify' ? undefined : allSongs.slice(0, p.count);

const byId = new Map(allSongs.map(song => [song.id, song]));

export class FakeSpotify implements Transport {
  /** Liked songs, newest first; likes in the preview change this. */
  liked: MockSong[] = [...likedSongs];
  /** Review panel: make every call fail, or wait forever, to see the error and loading states. */
  mode: 'ok' | 'error' | 'loading' = 'ok';

  async call<T>(path: string, method: Method = 'GET'): Promise<T> {
    if (this.mode === 'loading') return new Promise<T>(() => {});
    if (this.mode === 'error') throw { status: 500, message: 'The preview is set to fail.' };
    const url = new URL(path, 'https://x');
    const offset = Number(url.searchParams.get('offset') ?? 0);
    const limit = Number(url.searchParams.get('limit') ?? 50);
    const page = <R>(rows: R[]) => ({
      items: rows.slice(offset, offset + limit), total: rows.length,
      next: offset + limit < rows.length ? `https://api.spotify.com/v1${url.pathname}?offset=${offset + limit}` : null,
    });

    if (url.pathname === '/me') return MOCK_ACCOUNT as T;
    if (url.pathname === '/me/tracks') {
      const now = Date.parse('2026-11-01T00:00:00Z');
      return page(this.liked.map((song, i) => ({ added_at: new Date(now - i * 86_400_000).toISOString(), track: raw(song) }))) as T;
    }
    if (url.pathname === '/me/library') {
      const ids = (url.searchParams.get('uris') ?? '').split(',').map(uri => uri.replace('spotify:track:', ''));
      if (method === 'PUT') for (const id of ids) { const song = byId.get(id); if (song && !this.liked.includes(song)) this.liked.unshift(song); }
      if (method === 'DELETE') this.liked = this.liked.filter(song => !ids.includes(song.id));
      return undefined as T;
    }
    if (url.pathname === '/me/playlists') {
      return page(playlists.map(rawPlaylist)) as T;
    }
    const items = /^\/playlists\/([^/]+)\/items$/.exec(url.pathname);
    if (items) {
      const playlist = playlists.find(p => p.id === items[1]);
      const songs = playlist && songsOf(playlist);
      if (!songs) throw { status: 404, message: 'Resource not found' };
      return page(songs.map(song => ({ added_at: '2026-06-01T00:00:00Z', item: raw(song) }))) as T;
    }
    const album = /^\/albums\/([^/]+)$/.exec(url.pathname);
    if (album) {
      const found = albums.find(a => a.id === album[1])!;
      return {
        id: found.id, name: found.title, images: [{ url: found.art, width: 300 }], artists: [{ id: found.artist.id, name: found.artist.name }],
        tracks: { items: found.tracks.map(song => raw(song, false)), next: null },
      } as T;
    }
    const releases = /^\/artists\/([^/]+)\/albums$/.exec(url.pathname);
    if (releases) {
      // the last album of each artist came out lately, a few days apart
      const own = albums.filter(a => a.artist.id === releases[1]);
      const n = Number(releases[1]!.slice(2));
      return page(own.filter(a => a.kind === url.searchParams.get('include_groups')).map(a => ({
        id: a.id, name: a.title, album_type: a.kind, images: [{ url: a.art, width: 300 }], artists: [{ id: a.artist.id, name: a.artist.name }],
        ...(a === own.at(-1) ? { release_date: new Date(Date.now() - (n * 5 + 1) * 86_400_000).toISOString().slice(0, 10), release_date_precision: 'day' }
          : { release_date: String(a.year), release_date_precision: 'year' }),
      }))) as T;
    }
    if (url.pathname === '/me/top/artists') return page(topArtists.map(a => ({ id: a.id, name: a.name }))) as T;
    const track = /^\/tracks\/([^/]+)$/.exec(url.pathname);
    if (track) return raw(byId.get(track[1]!) ?? allSongs[0]!) as T;
    if (url.pathname === '/search') {
      const types = (url.searchParams.get('type') ?? '').split(',');
      const found = searchLibrary(url.searchParams.get('q') ?? '');
      return {
        ...(types.includes('track') && { tracks: page(found.songs.map(s => raw(s))) }),
        ...(types.includes('album') && { albums: page(found.albums.map(a => ({
          id: a.id, name: a.title, album_type: a.kind, release_date: String(a.year), release_date_precision: 'year',
          images: [{ url: a.art, width: 300 }], artists: [{ id: a.artist.id, name: a.artist.name }],
        }))) }),
        // Spotify's playlist results can hold nulls
        ...(types.includes('playlist') && { playlists: page([null, ...found.playlists.map(rawPlaylist)]) }),
        ...(types.includes('artist') && { artists: page(found.artists.map(a => ({
          id: a.id, name: a.name, images: a.image ? [{ url: a.image, width: 300 }] : [],
        }))) }),
      } as T;
    }
    if (url.pathname === '/me/player/recently-played') {
      const now = Date.parse('2026-11-22T12:00:00Z');
      return { items: recentlyPlayed.map((song, i) => ({ track: raw(song), played_at: new Date(now - i * 600_000).toISOString() })) } as T;
    }
    if (url.pathname === '/me/player/queue') return { queue: allSongs.slice(20, 30).map(s => raw(s)) } as T;
    if (url.pathname === '/me/player/devices') {
      return { devices: mockDevices.map((d, i) => ({ id: d.id, name: d.name, type: d.type, is_active: i === 0, is_restricted: d.restricted })) } as T;
    }
    if (url.pathname === '/me/player') return undefined as T;
    throw { status: 404, message: `The preview has no ${path}` };
  }
}
