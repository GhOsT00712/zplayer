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
    expect(await searchAll(spotify, '  ')).toEqual({ songs: [], albums: [], playlists: [], artists: [], hidden: 0 });
    expect(spotify.calls).toEqual([]);
  });
});

describe('playlists Spotify leaves out of search', () => {
  const search = async (query: string) => {
    const library = await createLibrary({ transport: spotify, db: await openLibraryDb(`left-out-${query}`) });
    spotify.calls = [];
    return library.search(query);
  };
  const blank = (n: number) => Array.from({ length: n }, () => null);

  it('asks for ten more only when the blanks leave few', async () => {
    spotify.foundPlaylists = [...blank(9), playlist('a'), playlist('a'), null, playlist('b')];
    const found = await search('few');
    expect([found.playlists.map((p) => p.id), found.hidden]).toEqual([['a', 'b'], 9]);
    expect(spotify.calls).toHaveLength(2);
    expect([sent(1).get('type'), sent(1).get('offset')]).toEqual(['playlist', '10']);
    spotify.foundPlaylists = [null, ...Array.from({ length: 20 }, (_, i) => playlist(`p${i}`))];
    expect((await search('enough')).playlists).toHaveLength(9);
    expect(spotify.calls).toHaveLength(1);
    spotify.foundPlaylists = [playlist('only')];
    expect((await search('no blanks')).playlists).toHaveLength(1);
    expect(spotify.calls).toHaveLength(1);
  });

  it('keeps what it has when asking for more fails', async () => {
    spotify.foundPlaylists = [null, playlist('a')];
    spotify.failOn = (path) => (path.includes('offset=10') ? { status: 500, message: 'down' } : undefined);
    expect((await search('fails')).playlists.map((p) => p.id)).toEqual(['a']);
  });

  it('finds the playlist a link is for, and nothing when Spotify will not open it', async () => {
    const id = '37i9dQZF1DXFlashFMRadi';
    spotify.named.set(id, 'Flash FM');
    const found = await search(`https://open.spotify.com/playlist/${id}?si=x`);
    expect([found.playlists.map((p) => p.title), found.songs, found.hidden]).toEqual([['Flash FM'], [], 0]);
    expect(spotify.calls).toEqual([`GET /playlists/${id}`]);
    spotify.failOn = () => ({ status: 404, message: 'Not found' });
    expect((await search(`spotify:playlist:${id}`)).playlists).toEqual([]);
    spotify.failOn = () => ({ status: 500, message: 'down' });
    await expect(search(`open.spotify.com/playlist/${id}`)).rejects.toMatchObject({ status: 500 });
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
