import type { Method, Transport } from '../src/core';

export interface FakeTrack { id: string; name: string; album: string; artists: string[]; n?: number }

export interface FakeRelease { id: string; name: string; date: string; group?: 'album' | 'single'; by?: string; tracks?: number }

const track = (t: FakeTrack) => ({
  id: t.id,
  uri: `spotify:track:${t.id}`,
  name: t.name,
  type: 'track',
  duration_ms: 180_000,
  track_number: t.n ?? 1,
  disc_number: 1,
  artists: t.artists.map((a) => ({ id: `ar-${a}`, name: a })),
  album: { id: `al-${t.album}`, name: t.album, images: [{ url: `img-${t.album}`, width: 300 }] },
});

/** Just enough of Spotify's Web API for the library, with call logging and failure injection. */
export class FakeSpotify implements Transport {
  /** Liked songs, newest first. */
  liked: FakeTrack[] = [];
  playlists: { id: string; name: string; owner: string; collaborative?: boolean; snapshot: string; songs: FakeTrack[] }[] = [];
  albums = new Map<string, FakeTrack[]>();
  recent: { track: FakeTrack; at: string; from?: string }[] = [];
  /** Other people's playlists whose songs Spotify does list. */
  publicPlaylists = new Map<string, FakeTrack[]>();
  /** What search finds besides songs, as Spotify sends it: playlist results can hold nulls. */
  foundAlbums: unknown[] = [];
  foundPlaylists: unknown[] = [];
  foundArtists: unknown[] = [];
  /** Artists by genre, for genre:"..." searches. */
  genres = new Map<string, string[]>();
  /** Names of playlists that can be looked up by id. */
  named = new Map<string, string>();
  versions = new Map<string, string>();
  /** Releases by artist id, in the order Spotify would return them. */
  releases = new Map<string, FakeRelease[]>();
  top: { short_term: string[]; medium_term: string[] } = { short_term: [], medium_term: [] };
  me = 'me';
  calls: string[] = [];
  /** The error to throw instead of answering. Like the Rust side, it names the request it is about, unless it says otherwise. */
  failOn?: (path: string, method: Method) => object | undefined;

  async call<T>(path: string, method: Method = 'GET'): Promise<T> {
    this.calls.push(`${method} ${path}`);
    const failure = this.failOn?.(path, method);
    if (failure) throw { endpoint: `${method} /v1${path.split('?')[0]}`, ...failure };
    const url = new URL(path, 'https://x');
    const offset = Number(url.searchParams.get('offset') ?? 0);
    const limit = Number(url.searchParams.get('limit') ?? 50);
    const page = <R>(rows: R[], base: string) => ({
      items: rows.slice(offset, offset + limit),
      total: rows.length,
      next: offset + limit < rows.length ? `https://api.spotify.com/v1${base}?offset=${offset + limit}&limit=${limit}` : null,
    });

    if (url.pathname === '/me') return { id: this.me, display_name: 'Me' } as T;
    if (url.pathname === '/me/tracks') {
      const rows = this.liked.map((t, i) => ({ added_at: new Date(2026, 0, 1, 0, 0, this.liked.length - i).toISOString(), track: track(t) }));
      return page(rows, '/me/tracks') as T;
    }
    if (url.pathname === '/me/library') {
      const ids = (url.searchParams.get('uris') ?? '').split(',').map((u) => u.replace('spotify:track:', ''));
      if (method === 'PUT') for (const id of ids) if (!this.liked.some((t) => t.id === id)) this.liked.unshift({ id, name: id, album: 'x', artists: ['x'] });
      if (method === 'DELETE') this.liked = this.liked.filter((t) => !ids.includes(t.id));
      return undefined as T;
    }
    if (url.pathname === '/me/playlists') {
      const rows = this.playlists.map((p) => ({
        id: p.id,
        name: p.name,
        owner: { id: p.owner },
        collaborative: p.collaborative ?? false,
        snapshot_id: p.snapshot,
        items: { total: p.songs.length },
      }));
      return page(rows, '/me/playlists') as T;
    }
    const items = /^\/playlists\/([^/]+)\/items$/.exec(url.pathname);
    if (items) {
      const open = this.publicPlaylists.get(items[1]!);
      if (open) return page(open.map((t) => ({ item: track(t) })), url.pathname) as T;
      const playlist = this.playlists.find((p) => p.id === items[1])!;
      if (playlist.owner !== this.me && !playlist.collaborative) throw { status: 403, message: 'Forbidden' };
      const rows = [...playlist.songs.map((t) => ({ added_at: '2025-06-01T00:00:00Z', item: track(t) })), { item: { id: 'ep', name: 'Episode', type: 'episode', duration_ms: 1 } }, { item: null }];
      return page(rows, url.pathname) as T;
    }
    const named = /^\/playlists\/([^/]+)$/.exec(url.pathname)?.[1];
    if (named) {
      if (!this.named.has(named)) throw { status: 404, message: 'Resource not found' };
      return { id: named, name: this.named.get(named), snapshot_id: this.versions.get(named), owner: { id: 'spotify', display_name: 'Spotify' }, images: [{ url: `img-${named}`, width: 300 }] } as T;
    }
    const album = /^\/albums\/([^/]+)$/.exec(url.pathname);
    if (album) {
      const songs = this.albums.get(album[1]!)!;
      const first = songs.slice(0, 50).map((t) => ({ ...track(t), album: undefined }));
      return {
        id: album[1],
        name: songs[0]!.album,
        images: [{ url: `img-${songs[0]!.album}`, width: 300 }],
        artists: [{ id: `ar-${songs[0]!.artists[0]}`, name: songs[0]!.artists[0] }],
        tracks: {
          items: first,
          next: songs.length > 50 ? `https://api.spotify.com/v1/albums/${album[1]}/tracks?offset=50&limit=50` : null,
        },
      } as T;
    }
    const albumTracks = /^\/albums\/([^/]+)\/tracks$/.exec(url.pathname);
    if (albumTracks) {
      const songs = this.albums.get(albumTracks[1]!)!;
      return { items: songs.slice(offset, offset + 50).map((t) => ({ ...track(t), album: undefined })), next: null } as T;
    }
    const releases = /^\/artists\/([^/]+)\/albums$/.exec(url.pathname);
    if (releases) {
      const id = decodeURIComponent(releases[1]!);
      const rows = (this.releases.get(id) ?? []).filter((r) => (r.group ?? 'album') === url.searchParams.get('include_groups'));
      return page(rows.map((r) => ({
        id: r.id, name: r.name, album_type: r.group ?? 'album', images: [], artists: [{ id: r.by ?? id, name: r.by ?? id }],
        total_tracks: r.tracks, release_date: r.date, release_date_precision: (['year', 'month', 'day'] as const)[r.date.split('-').length - 1],
      })), url.pathname) as T;
    }
    if (url.pathname === '/me/top/artists') {
      const range = url.searchParams.get('time_range') as 'short_term' | 'medium_term';
      return page(this.top[range].map((name) => ({ id: `ar-${name}`, name })), '/me/top/artists') as T;
    }
    const found = /^\/tracks\/([^/]+)$/.exec(url.pathname);
    if (found) return track(this.liked.find((t) => t.id === found[1])!) as T;
    if (url.pathname === '/search') {
      const q = url.searchParams.get('q')!.toLowerCase();
      const all = [...this.liked, ...this.playlists.flatMap((p) => p.songs)].filter((t) => t.name.toLowerCase().includes(q));
      const types = url.searchParams.get('type')!.split(',');
      const genre = /^genre:"(.+)"$/.exec(q)?.[1];
      if (genre) return { artists: page((this.genres.get(genre) ?? []).map((name) => ({ id: `ar-${name}`, name })), '/search') } as T;
      return {
        ...(types.includes('track') && { tracks: page(all.map(track), '/search') }),
        ...(types.includes('album') && { albums: page(this.foundAlbums, '/search') }),
        ...(types.includes('playlist') && { playlists: page(this.foundPlaylists, '/search') }),
        ...(types.includes('artist') && { artists: page(this.foundArtists, '/search') }),
      } as T;
    }
    if (url.pathname === '/me/player/recently-played') {
      return { items: this.recent.map((r) => ({ track: track(r.track), played_at: r.at, context: r.from ? { type: 'playlist', uri: `spotify:playlist:${r.from}` } : null })) } as T;
    }
    throw { status: 404, message: `Unhandled ${path}` };
  }
}

export const song = (id: string, album = 'Album A', artists = ['Artist A'], n = 1): FakeTrack => ({ id, name: id, album, artists, n });
