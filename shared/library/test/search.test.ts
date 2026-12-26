import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { createLibrary, openLibraryDb, playlistRefused } from '../src/core';
import { searchAll, searchArtists } from '../src/core/spotify/search';
import { FakeSpotify, song } from './fakeSpotify';

let spotify: FakeSpotify;
beforeEach(() => { spotify = new FakeSpotify(); });

const album = (id: string) => ({ id, name: id, album_type: 'album', artists: [{ id: 'ar-Bob', name: 'Bob' }] });
const playlist = (id: string) => ({ id, name: id, owner: { id: 'other', display_name: 'Mira' }, items: { total: 3 } });
const artist = (id: string) => ({ id, name: id, images: [{ url: `big-${id}`, width: 640 }, { url: `img-${id}`, width: 320 }] });
/** The parameters of the nth request. */
const sent = (n: number) => new URL(spotify.calls.at(n)!.replace('GET ', ''), 'https://x').searchParams;

describe('search requests', () => {
  it('reads ten of all four types in one request, without the null entries', async () => {
    spotify.liked = [song('hit')];
    spotify.foundAlbums = [album('a'), null, album('b')];
    spotify.foundPlaylists = [null, playlist('p')];
    spotify.foundArtists = [artist('x'), { id: 'y', name: 'y', images: [] }];
    const found = await searchAll(spotify, ' hit ');
    expect(spotify.calls).toHaveLength(1);
    expect([sent(0).get('type'), sent(0).get('q'), sent(0).get('limit')]).toEqual(['track,album,playlist,artist', 'hit', '10']);
    expect(found.songs.map((s) => s.id)).toEqual(['hit']);
    expect(found.albums.map((a) => a.id)).toEqual(['a', 'b']);
    expect(found.playlists).toEqual([
      { id: 'p', uri: 'spotify:playlist:p', title: 'p', owner: 'Mira', snapshotId: undefined, total: 3, artwork: undefined },
    ]);
    expect(found.artists).toEqual([{ id: 'x', name: 'x', artwork: 'img-x' }, { id: 'y', name: 'y', artwork: undefined }]);
  });

  it("stays inside Spotify's limit of 250 characters", async () => {
    await searchArtists(spotify, 'y'.repeat(300));
    expect(sent(-1).get('q')).toHaveLength(250);
    // the cut never lands inside an emoji, which could not be sent
    await searchArtists(spotify, `y${'🎵'.repeat(300)}`);
    expect([...sent(-1).get('q')!]).toHaveLength(250);
  });

  it('sends nothing for a blank query', async () => {
    expect(await searchAll(spotify, '  ')).toEqual({ songs: [], albums: [], playlists: [], artists: [] });
    expect(spotify.calls).toEqual([]);
  });
});

describe('a playlist found in search', () => {
  it('lists its songs when Spotify allows it, and never joins the library', async () => {
    const library = await createLibrary({ transport: spotify, db: await openLibraryDb('found-playlist') });
    spotify.publicPlaylists.set('theirs', [song('s1')]);
    expect((await library.playlistSongs('theirs')).items.map((s) => s.id)).toEqual(['s1']);
    await library.sync();
    expect(await library.playlists()).toEqual([]);
    expect((await library.songs()).items).toEqual([]);
  });

  it('searching, and opening an album or artist from it, adds nothing to the library', async () => {
    const library = await createLibrary({ transport: spotify, db: await openLibraryDb('found-nothing-kept') });
    spotify.foundAlbums = [album('al-Theirs')];
    spotify.foundPlaylists = [playlist('theirs')];
    spotify.foundArtists = [artist('ar-Bob')];
    spotify.albums.set('al-Theirs', [song('t1', 'Theirs', ['Bob'])]);
    spotify.releases.set('ar-Bob', [{ id: 'al-Theirs', name: 'Theirs', date: '2020' }]);
    const found = await library.search('x');
    expect([found.albums.length, found.playlists.length, found.artists.length]).toEqual([1, 1, 1]);
    expect((await library.album('al-Theirs')).songs).toHaveLength(1);
    expect((await library.artistReleases('ar-Bob')).items).toHaveLength(1);
    await library.sync();
    expect([(await library.songs()).items, (await library.albums()).items, (await library.artists()).items, await library.playlists()]).toEqual([[], [], [], []]);
    expect(await library.artist('ar-Bob')).toBeUndefined();
  });

  it('playing a found song adds it to history only; liking it adds that song alone, until it is unliked', async () => {
    const library = await createLibrary({ transport: spotify, db: await openLibraryDb('found-played-liked') });
    const tracks = [song('t1', 'Theirs', ['Bob', 'Amy']), song('t2', 'Theirs', ['Bob']), song('t3', 'Other', ['Cat'])];
    spotify.publicPlaylists.set('theirs', tracks);
    const [first] = (await library.playlistSongs('theirs')).items;
    const sections = async () => ({
      songs: (await library.songs()).items.map((s) => s.id), albums: (await library.albums()).items.map((a) => a.name),
      artists: (await library.artists()).items.map((a) => a.name), playlists: await library.playlists(),
    });
    const nothing = { songs: [], albums: [], artists: [], playlists: [] };
    await library.sync(); // the first sync settles whose library this is
    await library.recordPlay(first!);
    await library.sync();
    expect((await library.history()).items.map((h) => h.song.id)).toEqual(['t1']);
    expect(await sections()).toEqual(nothing);
    await library.like(first!);
    expect(await sections()).toEqual({ songs: ['t1'], albums: ['Theirs'], artists: ['Amy', 'Bob'], playlists: [] });
    await library.unlike(first!);
    expect(await sections()).toEqual(nothing);
  });

  it('tells a refusal from a passing problem', () => {
    expect([403, 404].map((status) => playlistRefused({ status, message: '' }))).toEqual([true, true]);
    expect([429, 500, null].map((status) => playlistRefused({ status, message: '' }))).toEqual([false, false, false]);
    expect(playlistRefused(undefined)).toBe(false);
    // your own playlist is never refused: a 404 means it is gone, which is an error like any other
    expect(playlistRefused({ status: 404, message: '' }, { readable: true })).toBe(false);
    expect(playlistRefused({ status: 404, message: '' }, { readable: false })).toBe(true);
  });
});
