import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLibrary, openLibraryDb, withBackoff, type Library, type Method, type Transport } from '../src/core';
import { connectAgain } from '../src/react/connect';
import type { AuthPort } from '../src/react/LibraryProvider';
import { FakeSpotify, song } from './fakeSpotify';

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 30));

let n = 0;
/** Search and artist pages beside what came with new music: connecting again, rate limits and the new-music list. */
describe('search and artist lists', () => {
  let a: FakeSpotify;
  let b: FakeSpotify;
  let token: FakeSpotify;
  /** Runs once the answer is in, before the app gets it. */
  let after: (path: string) => Promise<void> | void;
  let library: Library;
  let auth: AuthPort;
  const transport: Transport = {
    async call<T>(path: string, method?: Method) {
      const answer = await token.call<T>(path, method);
      await after(path);
      return answer;
    },
  };
  const songIds = async () => (await library.songs()).items.map((s) => s.id);

  beforeEach(async () => {
    a = new FakeSpotify();
    a.me = 'a';
    a.liked = [song('a1', 'Mine', ['Ann'])];
    a.publicPlaylists.set('found', [song('hit', 'Theirs', ['Bob'])]);
    a.foundArtists = [{ id: 'ar-Bob', name: 'Bob', images: [] }];
    a.releases.set('ar-Bob', [{ id: 'r1', name: 'First', date: '2020' }]);
    b = new FakeSpotify();
    b.me = 'b';
    b.liked = [song('b1', 'Other', ['Cat'])];
    token = a;
    after = () => {};
    library = await createLibrary({ transport: withBackoff(transport), db: await openLibraryDb(`meets-${(n += 1)}`) });
    auth = {
      settings: async () => ({ clientId: '', redirectUri: '' }), restore: async () => true, signOut: async () => {},
      signIn: async () => void (token = b), scopes: async () => [], clientId: async () => 'saved-id',
    };
    await library.sync();
  });
  afterEach(() => { vi.useRealTimers(); });

  it('still loading when another account signs in: they finish, and leave nothing in its library', async () => {
    let go!: () => void;
    const held = new Promise<void>((resolve) => { go = resolve; });
    after = () => held;
    const found = library.search('bob');
    const releases = library.artistReleases('ar-Bob');
    const songs = library.playlistSongs('found');
    await settle();
    await connectAgain(auth, library); // must not wait for a list on screen
    after = () => {};
    go();
    expect((await found).artists.map((artist) => artist.id)).toEqual(['ar-Bob']);
    expect((await releases).items.map((album) => album.id)).toEqual(['r1']);
    expect((await songs).items.map((s) => s.id)).toEqual(['hit']);
    await library.sync();
    expect(await songIds()).toEqual(['b1']);
    expect((await library.artists()).items.map((artist) => artist.name)).toEqual(['Cat']);
  });

  it('keep loading while the browser is open for a sign-in', async () => {
    let finish!: () => void;
    auth.signIn = () => new Promise<void>((resolve) => { finish = resolve; });
    const connecting = connectAgain(auth, library);
    await settle();
    expect((await library.search('bob')).artists).toHaveLength(1);
    expect((await library.artistReleases('ar-Bob')).items).toHaveLength(1);
    finish();
    await connecting;
  });

  it('a found song liked after connecting again goes to the new account only', async () => {
    const [hit] = (await library.playlistSongs('found')).items;
    await connectAgain(auth, library);
    await library.sync();
    a.calls = [];
    await library.like(hit!);
    expect(await songIds()).toEqual(expect.arrayContaining(['b1', 'hit']));
    expect(b.liked.map((t) => t.id)).toEqual(['hit', 'b1']);
    expect(a.calls).toEqual([]);
  });

  it.each([
    ['search', '/search', async () => ({ items: (await library.search('bob')).artists })],
    ['an artist page', '/artists/', () => library.artistReleases('ar-Bob')],
  ] as const)('%s waits out a short rate limit, and reports a long one or a used-up quota at once', async (_, path, read) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const limit = (message: string, reason?: string) => { a.failOn = (p) => (p.startsWith(path) ? { status: 429, message, reason } : undefined); };
    limit('Slow down (retry after 40s)');
    a.calls = [];
    let rows: unknown[] | undefined;
    const waiting = (read() as Promise<{ items: unknown[] }>).then((page) => { rows = page.items; });
    await vi.advanceTimersByTimeAsync(39_000);
    expect([a.calls.length, rows]).toEqual([1, undefined]);
    a.failOn = undefined;
    await vi.advanceTimersByTimeAsync(1_000);
    await waiting;
    expect(rows).toHaveLength(1);
    for (const [message, reason] of [['Slow down (retry after 75s)'], ['Too many requests (retry after 5s)', 'QUOTA_EXCEEDED']]) {
      limit(message!, reason);
      a.calls = [];
      await expect(read()).rejects.toMatchObject({ status: 429, message }); // no timer has to run
      expect(a.calls).toHaveLength(1);
    }
  });

  it("a new-music album leads to its artist's page, and opening both adds nothing to the library", async () => {
    const today = new Date().toISOString().slice(0, 10);
    a.releases.set('ar-Ann', [{ id: 'al-new', name: 'New One', date: today }]);
    a.albums.set('al-new', [song('n1', 'New One', ['Ann']), song('n2', 'New One', ['Ann'], 2)]);
    await library.refreshNewMusic({ canReadTop: false, genres: [], sleep: async () => {} });
    const [release] = (await library.newMusic()).albums;
    const { album } = await library.album(release!.album.id);
    expect(album.artists).toEqual([{ id: 'ar-Ann', name: 'Ann' }]);
    expect((await library.artistReleases(album.artists[0]!.id)).items.map((r) => r.id)).toEqual(['al-new']);
    expect((await library.artist('ar-Ann'))!.albums.map((group) => group.album.name)).toEqual(['Mine']);
    expect(await songIds()).toEqual(['a1']);
  });
});
