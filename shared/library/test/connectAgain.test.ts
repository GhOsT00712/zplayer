import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLibrary, openLibraryDb, withBackoff, type Library, type Method, type Transport } from '../src/core';
import { AccountChanged } from '../src/core/sync/accountGuard';
import { connectAgain, signIn } from '../src/react/connect';
import type { AuthPort } from '../src/react/LibraryProvider';
import { syncAndCheck } from '../src/react/useLibrarySync';
import { FakeSpotify, song } from './fakeSpotify';

const latch = () => {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => { open = resolve; });
  return { wait, open };
};
/** Lets everything that can move, move. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 30));

let n = 0;
describe('connecting again', () => {
  let a: FakeSpotify;
  let b: FakeSpotify;
  let token: FakeSpotify;
  /** Runs before a request goes out, or after its answer is in. */
  let before: (path: string) => Promise<void> | void;
  let after: (path: string) => Promise<void> | void;
  let library: Library;
  let auth: AuthPort;
  const transport: Transport = {
    async call<T>(path: string, method?: Method) {
      await before(path);
      const account = token; // Rust reads the saved sign-in when the request leaves
      const answer = await account.call<T>(path, method);
      await after(path);
      return answer;
    },
  };
  const ids = async () => [...(await library.songs()).items, ...(await library.songs(50)).items].map((s) => s.id).sort();

  beforeEach(async () => {
    a = new FakeSpotify();
    a.me = 'a';
    // 60 songs, so liked songs take two pages
    a.liked = Array.from({ length: 60 }, (_, i) => song(`a${i}`));
    a.recent = [{ track: song('a-played'), at: '2026-01-01T00:00:00Z' }];
    b = new FakeSpotify();
    b.me = 'b';
    b.liked = Array.from({ length: 60 }, (_, i) => song(`b${i}`));
    token = a;
    before = after = () => {};
    library = await createLibrary({ transport, db: await openLibraryDb(`again-${(n += 1)}`) });
    auth = {
      settings: async () => ({ clientId: '', redirectUri: '' }),
      restore: async () => true,
      signIn: async () => void (token = b),
      signOut: async () => {},
      scopes: async () => ['user-top-read'],
      clientId: async () => 'saved-id',
    };
  });

  it('uses the saved Client ID, and asks to sign out when there is none', async () => {
    const used: string[] = [];
    auth.signIn = async (id) => void used.push(id);
    await connectAgain(auth, library);
    expect(used).toEqual(['saved-id']);
    auth.clientId = async () => null;
    await expect(connectAgain(auth, library)).rejects.toThrow('Sign out, then connect again.');
  });

  it('a refused or cancelled attempt signs nobody out and lets the running sync finish', async () => {
    const calls: string[] = [];
    auth.signOut = async () => void calls.push('signOut');
    auth.signIn = async () => { throw { status: 403, message: 'User not registered' }; };
    const sync = library.sync();
    await expect(connectAgain(auth, library)).rejects.toEqual({ status: 403, message: 'User not registered' });
    await sync;
    expect(calls).toEqual([]);
    expect(await ids()).toHaveLength(60);
    expect((await ids()).every((id) => id.startsWith('a'))).toBe(true);
  });

  it('a second press while the browser is open is turned down and changes nothing', async () => {
    const browser = latch();
    let open = false;
    auth.signIn = async () => {
      if (open) throw { message: 'A sign-in attempt is already open.' };
      open = true;
      await browser.wait;
      token = b;
    };
    const first = connectAgain(auth, library);
    await settle();
    await expect(connectAgain(auth, library)).rejects.toEqual({ message: 'A sign-in attempt is already open.' });
    browser.open();
    await first;
    await library.sync();
    expect((await ids()).every((id) => id.startsWith('b'))).toBe(true);
  });

  // The switch can fall anywhere in a running sync: before a request, or between its answer and the save.
  for (const when of ['before', 'after'] as const) {
    for (const [name, matches] of [
      ['the account', (p) => p === '/me'],
      ['the first page', (p) => p.startsWith('/me/tracks') && p.includes('offset=0')],
      ['the second page', (p) => p.startsWith('/me/tracks') && p.includes('offset=50')],
      ['the playlists', (p) => p.startsWith('/me/playlists')],
    ] as [string, (path: string) => boolean][]) {
      it(`a different account during a sync, ${when} ${name}, never mixes the two libraries`, async () => {
        const reached = latch();
        const go = latch();
        let held = false;
        const stop = async (path: string) => {
          if (held || !matches(path)) return;
          held = true;
          reached.open();
          await go.wait;
        };
        if (when === 'before') before = stop; else after = stop;
        const old = library.sync().then(() => 'done', () => 'stopped');
        await reached.wait;
        // Rust has saved the new account, but the page hasn't heard yet when the held request goes on.
        const told = latch();
        auth.signIn = async () => { token = b; go.open(); await told.wait; };
        const connected = connectAgain(auth, library);
        await settle();
        told.open();
        await connected;
        await library.sync();
        expect(await old).toBe('stopped');
        expect(await ids()).toEqual(b.liked.map((s) => s.id).sort());
      });
    }
  }

  it('a sync started while the browser is open waits for the outcome', async () => {
    const browser = latch();
    auth.signIn = async () => { await browser.wait; token = b; };
    const connected = connectAgain(auth, library);
    const sync = library.sync();
    await settle();
    expect([...a.calls, ...b.calls]).toEqual([]);
    browser.open();
    await Promise.all([connected, sync]);
    expect((await ids()).every((id) => id.startsWith('b'))).toBe(true);
  });

  it('plays of the old account do not land in the new history', async () => {
    await library.sync();
    const reached = latch();
    const go = latch();
    after = async (p) => { if (p.includes('recently-played')) { after = () => {}; reached.open(); await go.wait; } };
    const merge = library.mergeRecentPlays().catch(() => 'stopped');
    await reached.wait;
    await connectAgain(auth, library);
    go.open();
    expect(await merge).toBe('stopped');
    await library.sync();
    await library.mergeRecentPlays();
    expect((await library.history()).items).toEqual([]);
  });

  it('signing out and in as someone else during a sync does not mix them either', async () => {
    const reached = latch();
    const go = latch();
    before = async (p) => { if (p.includes('offset=50')) { before = () => {}; reached.open(); await go.wait; } };
    const old = library.sync().catch(() => 'stopped');
    await reached.wait;
    await library.changeAccount(() => auth.signOut());
    await signIn(auth, library, 'id');
    go.open();
    await library.sync();
    expect(await old).toBe('stopped');
    expect((await ids()).every((id) => id.startsWith('b'))).toBe(true);
  });

  it('a like waiting out a rate limit is not sent to the new account', async () => {
    let limited = true;
    before = (p) => { if (p.startsWith('/me/library') && limited) { limited = false; throw { status: 429, message: 'Slow down (retry after 1s)' }; } };
    const app = await createLibrary({ transport: withBackoff(transport), db: await openLibraryDb(`again-${(n += 1)}`) });
    const like = app.like({ id: 'x', uri: 'spotify:track:x', title: 'x', artists: [], album: { id: 'al', name: 'al' }, durationMs: 1 }).catch(() => 'stopped');
    await settle();
    await connectAgain(auth, app);
    expect(await like).toBe('stopped');
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    expect(b.calls).toEqual([]);
    expect([...(await app.likedIds())]).toEqual([]);
  });

  it('a new-music check stops without a pause, so the new sign-in is checked right away', async () => {
    await library.sync();
    const reached = latch();
    const go = latch();
    before = async (p) => { if (p.startsWith('/artists/')) { before = () => {}; reached.open(); await go.wait; } };
    const check = library.refreshNewMusic({ canReadTop: false, sleep: async () => {} });
    await reached.wait;
    auth.signIn = async () => {}; // the same account, with one more permission
    await connectAgain(auth, library);
    go.open();
    await check;
    a.calls = [];
    await library.refreshNewMusic({ canReadTop: true, sleep: async () => {} });
    expect(a.calls.some((c) => c.includes('/me/top/artists'))).toBe(true);
    expect((await library.newMusic()).status).toBe('ready');
  });
});

describe('what follows a sync', () => {
  const setup = async () => {
    const spotify = new FakeSpotify();
    spotify.liked = [song('x')];
    const library = await createLibrary({ transport: spotify, db: await openLibraryDb(`after-${(n += 1)}`) });
    const auth = { scopes: async () => ['user-top-read'] } as unknown as AuthPort;
    const checked = () => spotify.calls.filter((c) => c.includes('/artists'));
    return { spotify, library, auth, checked };
  };

  it('starts the new-music check, with top artists when the sign-in allows it', async () => {
    const { library, auth, checked } = await setup();
    await syncAndCheck(library, auth);
    await settle();
    expect(checked().filter((c) => c.includes('/me/top/artists'))).toHaveLength(2);
    expect(checked().some((c) => c.includes('ar-Artist'))).toBe(true);
  });

  it('starts no check after a sync that failed', async () => {
    const { spotify, library, auth, checked } = await setup();
    spotify.failOn = (path) => (path.startsWith('/me/tracks') ? { status: 500, message: 'Oops' } : undefined);
    await expect(syncAndCheck(library, auth)).rejects.toMatchObject({ status: 500 });
    await settle();
    expect(checked()).toEqual([]);
  });

  it('starts no check once signed out', async () => {
    const { library, auth, checked } = await setup();
    const session = new AbortController();
    const done = syncAndCheck(library, auth, session.signal);
    session.abort();
    await done.catch(() => {});
    await settle();
    expect(checked()).toEqual([]);
  });
});

describe('a long wait during a library sync', () => {
  const setup = async (seconds: number) => {
    const spotify = new FakeSpotify();
    spotify.liked = [song('x')];
    let once = true;
    spotify.failOn = (path) => {
      if (!once || !path.startsWith('/me/tracks')) return undefined;
      once = false;
      return { status: 429, message: `Slow down (retry after ${seconds}s)` };
    };
    return createLibrary({ transport: spotify, db: await openLibraryDb(`wait-${(n += 1)}`) });
  };
  afterEach(() => void vi.useRealTimers());

  it('is waited out when it is just over a minute', async () => {
    const library = await setup(75);
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    let state = 'running';
    const sync = library.sync().then(() => { state = 'done'; }, () => { state = 'failed'; });
    await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1), { interval: 1 });
    await vi.advanceTimersByTimeAsync(74_000);
    expect(state).toBe('running');
    await vi.advanceTimersByTimeAsync(2_000);
    await sync;
    expect(state).toBe('done');
    expect((await library.songs()).items.map((s) => s.id)).toEqual(['x']);
  });

  it('a short limit that lasts gets no more tries than anywhere else', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const spotify = new FakeSpotify();
    spotify.failOn = (path) => (path === '/me' ? { status: 429, message: 'Slow down (retry after 5s)' } : undefined);
    const library = await createLibrary({ transport: withBackoff(spotify), db: await openLibraryDb(`wait-${(n += 1)}`) });
    let failed = false;
    const sync = library.sync().catch(() => { failed = true; });
    while (!failed) await vi.advanceTimersByTimeAsync(5_000);
    await sync;
    expect(spotify.calls).toHaveLength(5);
  });

  it('is reported at once when it is longer than two minutes', async () => {
    const library = await setup(121);
    await expect(library.sync()).rejects.toMatchObject({ status: 429 });
  });

  it('ends at once when they sign out', async () => {
    const library = await setup(75);
    const sync = library.sync();
    const ended = expect(sync).rejects.toBeInstanceOf(AccountChanged);
    await settle();
    await library.changeAccount(async () => {});
    await ended;
  });
});
