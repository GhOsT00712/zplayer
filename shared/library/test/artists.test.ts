import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { createLibrary, createPager, mapSong, openLibraryDb, type Library } from '../src/core';
import { FakeSpotify, song, type FakeRelease } from './fakeSpotify';

let spotify: FakeSpotify;
let library: Library;
let n = 0;
beforeEach(async () => {
  spotify = new FakeSpotify();
  library = await createLibrary({ transport: spotify, db: await openLibraryDb(`artists-${(n += 1)}`) });
});
const releases = (count: number, group: FakeRelease['group']) =>
  Array.from({ length: count }, (_, i): FakeRelease => ({ id: `${group}${i}`, name: `${group} ${i}`, date: '2020', group }));

describe("an artist's releases", () => {
  it('lists the albums, then the singles, whatever order Spotify keeps them in', async () => {
    spotify.releases.set('x', [...releases(3, 'single'), ...releases(12, 'album')]);
    const list = createPager((cursor) => library.artistReleases('x', cursor));
    await list.loadMore();
    expect(spotify.calls).toHaveLength(1);
    while (!list.get().done) await list.loadMore();
    expect(list.get().items.map((a) => a.id)).toEqual([...releases(12, 'album'), ...releases(3, 'single')].map((r) => r.id));
    expect(spotify.calls).toHaveLength(3);
  });

  it('brings the first singles at once when there are no albums, because a TV remote cannot scroll to an empty list', async () => {
    spotify.releases.set('x', releases(12, 'single'));
    const list = createPager((cursor) => library.artistReleases('x', cursor));
    await list.loadMore();
    expect(list.get().items.map((a) => a.id)).toEqual(releases(10, 'single').map((r) => r.id));
    expect(spotify.calls).toHaveLength(2);
    await list.loadMore();
    expect(list.get().items).toHaveLength(12);
    expect(list.get().done).toBe(true);
    expect(spotify.calls).toHaveLength(3);
  });

  it('ends after one look at each when there is nothing at all', async () => {
    const list = createPager((cursor) => library.artistReleases('x', cursor));
    await list.loadMore();
    expect(list.get()).toMatchObject({ items: [], done: true });
    expect(spotify.calls).toHaveLength(2);
  });
});

describe("a song's artist", () => {
  const playing = (id: string, artist: { id: string; name: string }) => ({ ...mapSong({ id, name: id, duration_ms: 1 }), artists: [artist] });

  it("looks up a name-only artist by the song, because the Spotify app's names can be cut short", async () => {
    spotify.liked = [song('t1', 'Igor', ['Tyler, The Creator'])];
    expect(await library.songArtist(playing('t1', { id: 'name:Tyler', name: 'Tyler' })))
      .toEqual({ id: 'ar-Tyler, The Creator', name: 'Tyler, The Creator' });
    expect(spotify.calls).toEqual(['GET /tracks/t1']);
  });

  it('asks nothing when the id is known, or there is no artist', async () => {
    expect(await library.songArtist(playing('t1', { id: 'ar-Bob', name: 'Bob' }))).toEqual({ id: 'ar-Bob', name: 'Bob' });
    expect(await library.songArtist({ ...playing('t1', { id: '', name: '' }), artists: [] })).toBeUndefined();
    expect(spotify.calls).toEqual([]);
  });
});
