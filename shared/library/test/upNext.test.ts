import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLibrary, createUpNext, mapSong, notInSource, openLibraryDb, type PlaybackEngine, type PlaylistSummary, type Song } from '../src/core';
import { FakeSpotify } from './fakeSpotify';

const RADAR = '37i9dQZEVXcReleaseRada';
const PLAYLIST = `spotify:playlist:${RADAR}`;
const song = (id: string): Song => mapSong({ id, uri: `spotify:track:${id}`, name: id, duration_ms: 1000, artists: [{ id: 'x', name: 'X' }] });
const songs = (ids: string) => [...ids].map(song);
const at = (id: string, more: object = {}) => ({ song: song(id), shuffle: false, repeat: 'off' as const, ...more });

describe('up next', () => {
  /** What Spotify answers. */
  let spotify: { source?: string; song: string; next: string; error?: unknown; sourceSong?: string };
  let reads: number;
  let lookups: number;
  let name: (id: string) => Promise<PlaylistSummary | undefined>;
  let started: unknown[][];
  let refuse: unknown;
  let upNext: ReturnType<typeof createUpNext>;
  const list = () => upNext.getState().songs.map((s) => s.id).join('');
  const later = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  beforeEach(() => {
    vi.useFakeTimers();
    spotify = { source: PLAYLIST, song: 'a', next: 'bcd' };
    reads = lookups = 0;
    started = [];
    refuse = undefined;
    name = async (id) => { lookups += 1; return { id, title: 'Release Radar', uri: `spotify:playlist:${id}` }; };
    upNext = createUpNext({
      reader: {
        source: async () => { if (spotify.error) throw spotify.error; return { uri: spotify.source, song: song(spotify.sourceSong ?? spotify.song) }; },
        queue: async () => { reads += 1; if (spotify.error) throw spotify.error; return { song: song(spotify.song), next: songs(spotify.next) }; },
      },
      engine: {
        playContext: async (...args: unknown[]) => { started.push(['context', ...args]); if (refuse) throw refuse; },
        clearNext: async () => { started.push(['clear']); if (refuse) throw refuse; spotify = { song: spotify.song, next: '' }; },
        playSongs: async (uris: string[], index: number) => { started.push(['songs', uris.slice(index).join(' ')]); },
      } as unknown as PlaybackEngine,
      playlist: (id) => name(id),
    });
  });
  afterEach(() => vi.useRealTimers());

  it('clears the list, and shows what Spotify still has after that', async () => {
    upNext.watch(at('a'));
    await later(0);
    await upNext.clear();
    expect(started).toEqual([['clear']]);
    expect(upNext.getState()).toEqual({ status: 'ready', songs: [] });
    spotify.next = 'q';
    await later(1500);
    expect(list()).toBe('q');
  });

  it('keeps the list when it cannot be cleared', async () => {
    upNext.watch(at('a'));
    await later(0);
    refuse = { status: 500, message: 'down' };
    await expect(upNext.clear()).rejects.toBe(refuse);
    expect(list()).toBe('bcd');
  });

  it('lists the next songs and names the playlist as soon as it opens', async () => {
    expect(upNext.getState()).toMatchObject({ status: 'loading', songs: [] });
    upNext.watch(at('a'));
    await later(0);
    expect(list()).toBe('bcd');
    expect(upNext.getState()).toMatchObject({ status: 'ready', source: { id: RADAR, title: 'Release Radar' } });
  });

  it('shows the songs without a name for an album, an artist, or a name that cannot be found', async () => {
    for (const source of ['spotify:album:x', 'spotify:artist:x', undefined]) {
      spotify.source = source;
      upNext.watch(undefined); upNext.watch(at('a'));
      await later(0);
      expect([list(), upNext.getState().source]).toEqual(['bcd', undefined]);
    }
    expect(lookups).toBe(0);
    spotify.source = PLAYLIST;
    name = async () => { throw { status: 404, message: 'gone' }; };
    upNext.watch(undefined); upNext.watch(at('a'));
    await later(0);
    expect([list(), upNext.getState().source, upNext.getState().status]).toEqual(['bcd', undefined, 'ready']);
  });

  it('drops the old name when something else plays', async () => {
    upNext.watch(at('a')); await later(0);
    spotify = { source: 'spotify:album:x', song: 'z', next: 'y' };
    upNext.watch(at('z'));
    expect(upNext.getState()).toEqual({ status: 'loading', songs: [] });
    await later(800);
    expect([list(), upNext.getState().source]).toEqual(['y', undefined]);
  });

  it('reads once after quick skips, for the last song', async () => {
    upNext.watch(at('a')); await later(0);
    for (const id of 'bcdef') { upNext.watch(at(id)); await later(100); }
    expect(reads).toBe(1);
    spotify.song = 'f'; spotify.next = 'gh';
    await later(800);
    expect([reads, list()]).toEqual([2, 'gh']);
  });

  it('reads again for shuffle and repeat, and not for anything else', async () => {
    upNext.watch(at('a')); await later(0);
    upNext.watch(at('a')); await later(5000);
    expect(reads).toBe(1);
    upNext.watch(at('a', { shuffle: true })); await later(800);
    upNext.watch(at('a', { shuffle: true, repeat: 'all' })); await later(800);
    expect(reads).toBe(3);
  });

  it('shows the rest of the list at once when it moves on to a song in it', async () => {
    upNext.watch(at('a')); await later(0);
    upNext.watch(at('c'));
    expect([list(), upNext.getState().status]).toEqual(['d', 'ready']);
  });

  it('asks once more when Spotify answers for another song, then gives up', async () => {
    spotify.song = 'z';
    upNext.watch(at('a')); await later(0);
    expect(upNext.getState().status).toBe('loading');
    await later(1500);
    expect([reads, upNext.getState().status]).toEqual([2, 'failed']);
    await later(60_000);
    expect(reads).toBe(2);
    spotify.song = 'a';
    upNext.retry(); await later(0);
    expect([upNext.getState().status, list()]).toEqual(['ready', 'bcd']);
  });

  it('ignores an answer, and a name, that come after the song changed', async () => {
    let answer!: (p: PlaylistSummary) => void;
    name = () => new Promise((resolve) => { answer = resolve; });
    upNext.watch(at('a')); await later(0);
    spotify = { source: 'spotify:album:x', song: 'z', next: 'y' };
    upNext.watch(at('z'));
    answer({ id: RADAR, title: 'Release Radar', uri: PLAYLIST });
    await later(800);
    expect([list(), upNext.getState().source]).toEqual(['y', undefined]);
  });

  it('stops reading when now playing closes', async () => {
    upNext.watch(at('a')); await later(0);
    upNext.watch(at('b')); upNext.watch(undefined);
    await later(60_000);
    expect(reads).toBe(1);
  });

  it('keeps the list when a read fails for the same song, and says so for a new one', async () => {
    upNext.watch(at('a')); await later(0);
    spotify.error = { status: 500, message: 'down' };
    upNext.watch(at('a', { shuffle: true })); await later(800);
    expect([upNext.getState().status, list()]).toEqual(['ready', 'bcd']);
    upNext.watch(at('b', { shuffle: true })); await later(800);
    expect(upNext.getState()).toEqual({ status: 'failed', songs: [] });
  });

  it('waits the time Spotify asks for, then reads again by itself', async () => {
    spotify.error = { status: 429, message: 'Slow down (retry after 90s)' };
    upNext.watch(at('a')); await later(0);
    expect(upNext.getState()).toMatchObject({ status: 'failed', retryAfter: 90 });
    spotify.error = undefined;
    upNext.retry(); await later(80_000);
    expect(reads).toBe(1);
    await later(10_000);
    expect([reads, list(), upNext.getState().retryAfter]).toEqual([2, 'bcd', undefined]);
  });

  it('leaves a used-up allowance alone, and waits longer each time a limit gives no time', async () => {
    spotify.error = { status: 429, reason: 'QUOTA_EXCEEDED', message: 'Quota exceeded' };
    upNext.watch(at('a')); await later(14 * 60_000);
    expect(reads).toBe(1);
    await later(2 * 60_000);
    expect(reads).toBe(2);
    spotify.error = { status: 429, message: 'Too many requests' };
    await later(15 * 60_000);
    reads = 0;
    await later(10 * 60_000);
    expect(reads).toBeLessThan(6);
  });

  it('keeps saying it is resting when the song changes or now playing is reopened', async () => {
    spotify.error = { status: 429, message: 'Slow down (retry after 600s)' };
    upNext.watch(at('a')); await later(0);
    await later(100_000);
    upNext.watch(at('z'));
    expect(upNext.getState()).toEqual({ status: 'failed', songs: [], retryAfter: 500 });
    upNext.watch(undefined); upNext.watch(at('z'));
    expect(upNext.getState()).toMatchObject({ status: 'failed', retryAfter: 500 });
    expect(reads).toBe(1);
  });

  it('does not name a playlist that Spotify gives for another song', async () => {
    spotify.sourceSong = 'z';
    upNext.watch(at('a')); await later(0);
    expect(upNext.getState()).toEqual({ status: 'loading', songs: [] });
    spotify.sourceSong = undefined; spotify.source = 'spotify:album:x';
    await later(1500);
    expect([list(), upNext.getState().source]).toEqual(['bcd', undefined]);
  });

  it('reads again when now playing opens, for the same song from another playlist', async () => {
    upNext.watch(at('a')); await later(0);
    const other = '1234567890abcdefghijkl';
    spotify = { source: `spotify:playlist:${other}`, song: 'a', next: 'xy' };
    // iPhone: it was watching all along, for the lock screen card
    upNext.reopen();
    expect(upNext.getState().source).toBeUndefined();
    await later(0);
    expect([list(), upNext.getState().source?.id]).toEqual(['xy', other]);
    // elsewhere watching stopped in between
    upNext.watch(undefined);
    spotify.error = { status: 500, message: 'down' };
    upNext.watch(at('a'));
    expect(upNext.getState().source).toBeUndefined();
    await later(0);
    expect(upNext.getState()).toEqual({ status: 'failed', songs: [] });
  });

  it('keeps the list when the playing song turns out to have another id', async () => {
    upNext.watch(at('a')); await later(0);
    upNext.watch({ ...at('a'), song: { ...song('a'), id: 'a2' } });
    expect([list(), upNext.getState().status, upNext.getState().source?.id]).toEqual(['bcd', 'ready', RADAR]);
  });

  it('starts the same playlist or album at the pressed song', async () => {
    for (const source of [PLAYLIST, 'spotify:album:x']) {
      spotify.source = source; started = [];
      upNext.watch(undefined); upNext.watch(at('a')); await later(0);
      await upNext.play(song('c'));
      expect(started).toEqual([['context', source, 'spotify:track:c']]);
    }
  });

  it('plays the listed songs from there for any other source, or when it is refused', async () => {
    upNext.watch(at('a')); await later(0);
    refuse = { status: 403, message: 'Restricted' };
    await upNext.play(song('c'));
    expect(started.at(-1)).toEqual(['songs', 'spotify:track:c spotify:track:d']);
    spotify.source = 'spotify:artist:x'; started = [];
    upNext.watch(undefined); upNext.watch(at('a')); await later(0);
    await upNext.play(song('b'));
    expect(started).toEqual([['songs', 'spotify:track:b spotify:track:c spotify:track:d']]);
  });

  it('passes on other errors, and starts one song for two quick presses', async () => {
    upNext.watch(at('a')); await later(0);
    refuse = { status: 404, reason: 'NO_ACTIVE_DEVICE', message: 'No active device' };
    await expect(upNext.play(song('c'))).rejects.toMatchObject({ reason: 'NO_ACTIVE_DEVICE' });
    refuse = undefined; started = [];
    await Promise.all([upNext.play(song('c')), upNext.play(song('d'))]);
    expect(started).toEqual([['context', PLAYLIST, 'spotify:track:c']]);
  });

  it('knows a refusal from a missing player, a limit or an outage', () => {
    expect([400, 403, 404].map((status) => notInSource({ status }))).toEqual([true, true, true]);
    expect([401, 429, 500, null].map((status) => notInSource({ status }))).toEqual([false, false, false, false]);
    expect(notInSource({ status: 403, reason: 'PREMIUM_REQUIRED' })).toBe(false);
    expect(notInSource(undefined)).toBe(false);
  });
});

describe('the name of the playlist that plays', () => {
  it('comes from what is saved first, then from Spotify once, until another account signs in', async () => {
    const spotify = new FakeSpotify();
    spotify.playlists = [{ id: 'mine', name: 'Mine', owner: 'me', snapshot: '1', songs: [] }];
    spotify.named.set(RADAR, 'Release Radar').set('1234567890abcdefghijkl', 'Theirs');
    const library = await createLibrary({ transport: spotify, db: await openLibraryDb('up-next-names') });
    await library.sync();
    await library.addSpotifyPlaylist(PLAYLIST);
    spotify.calls = [];
    expect([(await library.playlistNamed('mine'))?.title, (await library.playlistNamed(RADAR))?.title]).toEqual(['Mine', 'Release Radar']);
    expect(spotify.calls).toEqual([]);
    await library.playlistNamed('1234567890abcdefghijkl');
    expect((await library.playlistNamed('1234567890abcdefghijkl'))?.title).toBe('Theirs');
    expect(spotify.calls).toHaveLength(1);
    await library.changeAccount(async () => {});
    await library.playlistNamed('1234567890abcdefghijkl');
    expect(spotify.calls).toHaveLength(2);
    expect(await library.playlistNamed('gone')).toBeUndefined();
  });
});
