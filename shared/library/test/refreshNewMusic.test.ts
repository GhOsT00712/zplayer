import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { createLibrary, openLibraryDb, setMeta } from '../src/core';
import { dayOf, newMusicView } from '../src/core/library/newMusic';
import { loadNewMusic } from '../src/core/store/newMusic';
import { mergeSongs } from '../src/core/store/songs';
import { CHECK_EVERY_MS, refreshNewMusic } from '../src/core/sync/refreshNewMusic';
import { FakeSpotify } from './fakeSpotify';

const NOW = new Date(2026, 11, 26, 12).getTime();
const DAY = 86_400_000;
const day = (ago: number) => dayOf(NOW - ago * DAY);

let n = 0;
describe('the daily check', () => {
  let spotify: FakeSpotify;
  let db: IDBDatabase;
  let clock: number;
  let slept: number;
  const liked = (id: string, artist: string, ago: number) =>
    ({ song: { id, uri: id, title: id, artists: [{ id: `ar-${artist}`, name: artist }], album: { id: 'a', name: 'a' }, durationMs: 1 }, likedAt: NOW - ago * DAY });
  const run = (options: Partial<Parameters<typeof refreshNewMusic>[0]> = {}) =>
    refreshNewMusic({ transport: spotify, db, canReadTop: false, genres: [], now: () => clock, sleep: async () => void (slept += 1), ...options });
  const artistCalls = () => spotify.calls.filter((c) => c.includes('/artists/ar-') && c.includes('=album&')).map((c) => /ar-(\w+)/.exec(c)![1]);
  const checked = async () => (await loadNewMusic(db))!.artists.filter((a) => a.checkedAt !== undefined).map((a) => a.name);

  beforeEach(async () => {
    spotify = new FakeSpotify();
    db = await openLibraryDb(`new-${(n += 1)}`);
    clock = NOW;
    slept = 0;
    await setMeta(db, 'accountId', 'me');
    await mergeSongs(db, [liked('1', 'A', 1), liked('2', 'B', 100), liked('3', 'C', 300)]);
    spotify.releases.set('ar-A', [{ id: 'a1', name: 'a1', date: day(2) }]);
  });

  it('works without the new permission, best artist first, then waits a day', async () => {
    await run();
    expect(artistCalls()).toEqual(['A', 'B', 'C']);
    expect(spotify.calls.some((c) => c.includes('/me/top'))).toBe(false);
    expect(newMusicView(await loadNewMusic(db), clock).albums.map((r) => r.album.id)).toEqual(['a1']);
    spotify.calls = [];
    clock += CHECK_EVERY_MS - 1;
    await run();
    expect(spotify.calls).toEqual([]);
    clock += 1;
    await run();
    expect(artistCalls()).toEqual(['A', 'B', 'C']);
    expect(slept).toBe(2); // spaced out, except on the first check
  });

  it('the first check shows its first ten artists before it slows down', async () => {
    await mergeSongs(db, Array.from({ length: 12 }, (_, i) => liked(`more${i}`, `M${i}`, 2)));
    const shownAfter: number[] = [];
    await run({ onChange: () => void shownAfter.push(artistCalls().length) });
    expect(shownAfter).toEqual([0, 10, 15, 15]); // then genres
    expect(slept).toBe(5);
  });

  it('asks for top artists as soon as the permission is there, and carries on if Spotify refuses', async () => {
    await run();
    spotify.calls = [];
    spotify.top.short_term = ['Z'];
    await run({ canReadTop: true });
    expect(artistCalls()).toEqual(['Z']); // the others were checked today
    spotify.failOn = (path) => (path.startsWith('/me/top') ? { status: 403, message: 'Insufficient client scope' } : undefined);
    clock += CHECK_EVERY_MS;
    await run({ canReadTop: true });
    expect(await checked()).toEqual(['A', 'B', 'C']);
  });

  it('stops at a rate limit, sends nothing while paused, then goes on with the artists it missed', async () => {
    spotify.failOn = (path) => (path.includes('ar-B') ? { status: 429, message: 'Slow down (retry after 1800s)' } : undefined);
    await run();
    expect(await checked()).toEqual(['A']);
    expect((await loadNewMusic(db))!.pausedUntil).toBe(clock + 1_800_000);
    spotify.failOn = undefined;
    spotify.calls = [];
    await run();
    expect(spotify.calls).toEqual([]);
    clock += 1_800_001;
    await run();
    expect(artistCalls()).toEqual(['B', 'C']);
  });

  it('leaves Spotify alone for six hours when the quota is used up', async () => {
    spotify.failOn = () => ({ status: 429, message: 'Too many requests', reason: 'QUOTA_EXCEEDED' });
    await run();
    expect((await loadNewMusic(db))!.pausedUntil).toBe(clock + 6 * 3_600_000);
    expect(newMusicView(await loadNewMusic(db), clock).status).toBe('limited');
  });

  it('keeps what it had when offline, and one broken artist does not hold up the others', async () => {
    await run();
    clock += CHECK_EVERY_MS;
    spotify.failOn = () => ({ status: null, message: 'Network request failed' });
    await run();
    expect(newMusicView(await loadNewMusic(db), clock).albums).toHaveLength(1);
    spotify.calls = [];
    spotify.failOn = (path) => (path.includes('ar-A') ? { status: 500, message: 'Oops' } : undefined);
    clock += 16 * 60_000;
    await run();
    clock += 16 * 60_000;
    await run();
    expect(artistCalls()).toEqual(['A', 'B', 'C']);
  });

  it('an artist Spotify no longer knows has nothing new, and the check goes on', async () => {
    await run();
    clock += CHECK_EVERY_MS;
    spotify.calls = [];
    spotify.failOn = (path) => (path.includes('ar-A') ? { status: 404, message: 'Not found' } : undefined);
    await run();
    expect(artistCalls()).toEqual(['A', 'B', 'C']);
    expect(newMusicView(await loadNewMusic(db), clock).albums).toEqual([]);
  });

  // The proxy may have to renew the sign-in first, and passes on what the token address said.
  it.each([
    ['the sign-in expired', { status: 400, message: 'Your Spotify session expired', reauthenticate: true }],
    ['the token address refuses the app', { status: 400, message: 'invalid_client' }],
  ])('keeps its releases when %s during a check', async (_, failure) => {
    await run();
    const before = (await loadNewMusic(db))!.artists;
    clock += CHECK_EVERY_MS;
    const token = { endpoint: 'https://accounts.spotify.com/api/token', ...failure };
    spotify.failOn = (path) => (path.includes('/artists/') ? token : undefined);
    await run();
    const { artists, pauseReason } = (await loadNewMusic(db))!;
    expect(artists).toEqual(before); // nothing dropped, and nobody counted as checked
    expect(pauseReason).toBe('failed');
    // the same while asking for top artists
    clock += CHECK_EVERY_MS;
    spotify.calls = [];
    spotify.failOn = (path) => (path.includes('/me/top') ? token : undefined);
    await run({ canReadTop: true });
    expect(artistCalls()).toEqual([]);
    expect((await loadNewMusic(db))!.usedTop).toBe(false);
  });

  it('ignores a pause that began with the clock ahead', async () => {
    spotify.failOn = () => ({ status: null, message: 'Network request failed' });
    clock = NOW + 365 * DAY;
    await run();
    clock = NOW;
    spotify.failOn = undefined;
    await run();
    expect(await checked()).toEqual(['A', 'B', 'C']);
  });

  it('keeps saying why nothing shows until the next check starts, then says it is looking', async () => {
    spotify.releases.clear();
    spotify.failOn = (path) => (path.includes('ar-A') ? { status: 429, message: 'Slow down (retry after 1800s)' } : undefined);
    await run();
    clock += 1_800_001;
    const status = async () => newMusicView(await loadNewMusic(db), clock).status;
    expect(await status()).toBe('limited');
    spotify.failOn = undefined;
    const seen: string[] = [];
    const reads: Promise<void>[] = [];
    await run({ onChange: () => void reads.push(status().then((s) => void seen.push(s))) });
    await Promise.all(reads);
    expect(seen).toEqual(['checking', 'checking', 'ready']);
  });

  it('writes nothing for the old account after another one signs in, and stops on sign-out', async () => {
    const original = spotify.call.bind(spotify);
    spotify.call = async <T,>(path: string, method?: never) => {
      if (path.includes('ar-B')) await setMeta(db, 'accountId', 'someone-else');
      return original<T>(path, method);
    };
    await run();
    expect(await checked()).toEqual(['A']);
    const gone = new AbortController();
    gone.abort();
    await setMeta(db, 'accountId', 'me');
    spotify.calls = [];
    clock += CHECK_EVERY_MS;
    await run({ signal: gone.signal });
    expect(artistCalls()).toEqual([]);
  });

  it('is wiped with the library when another account syncs, and does not reload the song lists', async () => {
    const library = await createLibrary({ transport: spotify, db });
    let songs = 0;
    let music = 0;
    library.subscribe(() => { songs += 1; });
    library.subscribeNewMusic(() => { music += 1; });
    await library.refreshNewMusic({ canReadTop: false, genres: [], sleep: async () => {} });
    expect([songs, music]).toEqual([0, 3]);
    expect((await library.newMusic()).albums).toHaveLength(1);
    spotify.me = 'other';
    await library.sync();
    expect((await library.newMusic()).albums).toEqual([]);
    expect(music).toBe(4); // home drops the old account's releases at once
  });

  describe('in your genres', () => {
    const genres = ['folk', 'metal'];
    const searches = () => spotify.calls.filter((c) => c.includes('/search')).map((c) => new URL(c.slice(4), 'https://x').searchParams.get('q'));
    const view = async () => newMusicView(await loadNewMusic(db), clock);
    beforeEach(() => {
      spotify.genres.set('folk', ['A', 'New']).set('metal', ['Loud']);
      spotify.releases.set('ar-New', [{ id: 'n1', name: 'n1', date: day(1), group: 'single' }]);
      spotify.releases.set('ar-Loud', [{ id: 'l1', name: 'l1', date: day(1) }]);
    });

    it('works out the genres from your artists, then finds others in them', async () => {
      await run({ genres });
      const music = await view();
      expect(music.genres).toEqual(['folk']);
      expect(music.songs.map((r) => r.album.id)).toEqual(['n1']);
      expect(music.albums.map((r) => r.album.id)).toEqual(['a1']); // nothing by Loud
    });

    it('reads the genres once a month and the rest once a day', async () => {
      await run({ genres });
      expect(searches()).toEqual(['genre:"folk"', 'genre:"folk"', 'genre:"metal"', 'genre:"metal"']);
      spotify.calls = [];
      await run({ genres });
      expect(spotify.calls).toEqual([]);
      clock += CHECK_EVERY_MS;
      await run({ genres });
      expect(artistCalls()).toEqual(['A', 'B', 'C', 'New']);
      expect(searches()).toEqual([]);
      clock += 30 * DAY;
      await run({ genres });
      expect(searches()).toHaveLength(4);
    });

    it('goes on where a rate limit stopped it', async () => {
      const limit = (q: string) => (path: string) => (path.includes(encodeURIComponent(q)) ? { status: 429, message: 'Slow down (retry after 1800s)' } : undefined);
      spotify.failOn = limit('genre:"metal"');
      await run({ genres });
      expect((await view()).albums).toHaveLength(1); // your artists show meanwhile
      expect((await view()).genres).toEqual([]);
      clock += 1_800_001;
      spotify.calls = [];
      spotify.failOn = undefined;
      await run({ genres });
      expect(artistCalls()).toEqual(['New']);
      expect(searches()).toEqual(['genre:"metal"', 'genre:"metal"']);
    });

    it('still shows your artists when none of the genres match', async () => {
      await run({ genres: ['metal'] });
      expect(await view()).toMatchObject({ status: 'ready', genres: [], songs: [] });
      expect((await view()).albums).toHaveLength(1);
      expect(searches()).toHaveLength(2);
    });
  });
});
