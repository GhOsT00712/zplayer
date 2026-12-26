import { describe, expect, it } from 'vitest';
import { createPlayingReader, fetchComingUp, learnSongs, mapSong, sameSong, type KnownSongs, type Transport } from '../src/core';

const RADAR = 'spotify:playlist:37i9dQZEVXcReleaseRada';
const raw = (id: string, type = 'track', artist = 'A') => ({ id, uri: `spotify:${type}:${id}`, name: id, type, duration_ms: 1000, artists: [{ id: artist, name: artist }], album: { id: 'al', name: 'Al', images: [] } });
const songs = (ids: string) => [...ids].map((id) => mapSong(raw(id)));
const names = (list?: { id: string }[]) => list?.map((s) => s.id).join('');

function player(context: string | null, current: unknown, queue: unknown[]) {
  const calls: string[] = [];
  const box = { fail: false, item: current };
  const transport = { call: async (path: string) => {
    calls.push(path);
    if (box.fail) throw { status: 500, message: 'down' };
    return path === '/me/player' ? (context === null ? undefined : { context: { uri: context }, item: box.item }) : { currently_playing: current, queue };
  } } as unknown as Transport;
  return { reader: createPlayingReader(transport), calls, box };
}

describe('the songs of a playlist Spotify will not list, seen while it plays', () => {
  it('gives the song playing and what comes after it, once each, without podcasts', async () => {
    const { reader } = player(RADAR, raw('a'), [raw('b'), raw('ep', 'episode'), null, raw('c'), raw('a'), raw('b')]);
    expect(names((await fetchComingUp(reader, RADAR))!.songs)).toBe('abc');
  });

  it('gives nothing, and leaves the queue alone, when something else or nothing is playing', async () => {
    for (const context of ['spotify:playlist:other', null]) {
      const { reader, calls } = player(context, raw('a'), [raw('b')]);
      expect(await fetchComingUp(reader, RADAR)).toBeUndefined();
      expect(calls).toEqual(['/me/player']);
    }
  });

  it('gives nothing while Spotify names the playlist of one song and the queue of another', async () => {
    const { reader, box } = player(RADAR, raw('a'), [raw('b')]);
    box.item = raw('z');
    expect(await fetchComingUp(reader, RADAR)).toBeUndefined();
  });

  /** Looks one after the other; a capital S in front means shuffled, T that play was pressed for the whole playlist. */
  const after = (...looks: string[]) => names(looks.reduce<KnownSongs>((known, look) => learnSongs(known, {
    songs: songs(look.replace(/[ST]/, '')), inOrder: look[0] !== 'S', fromTop: look[0] === 'T',
  }), { songs: [] }).songs);

  it('grows as the playlist plays on', () => {
    expect(after('abc')).toBe('abc');
    expect(after('abc', 'bcd')).toBe('abcd');
    expect(after('abcdef', 'efgh')).toBe('abcdefgh');
  });

  it("ends up in the playlist's own order whichever song it was started at", () => {
    expect(after('cde', 'abc')).toBe('abcde');
    expect(after('ef', 'ab', 'bcde')).toBe('abcdef');
    expect(after('Tabcd', 'cdefa', 'fab')).toBe('abcdef');
    expect(after('cdefa', 'fab', 'Tabcd')).toBe('abcdef');
    expect(after('cdefa', 'efab', 'bcd')).toBe('cdefab'); // round and round: its first song isn't known yet
    expect(after('Tabcd', 'bcdefa', 'defabc')).toBe('abcdef'); // the last song played doesn't come first
  });

  it('keeps the order when seen shuffled, and puts songs only seen that way last', () => {
    expect(after('Tabcd', 'Sdxab')).toBe('abcdx');
    expect(after('Scab', 'Tabcd')).toBe('abcd');
    expect(after('Tabcd', 'Sdc')).toBe('abcd');
  });

  it('a song added to the queue by hand moves out of the way at the next look', () => {
    expect(after('Tabcd', 'bxcd')).toBe('abxcd');
    expect(after('Tabcd', 'bxcd', 'abcd')).toBe('abcdx');
  });

  it('knows when shuffle is on, smart shuffle included', async () => {
    for (const [state, inOrder] of [[{}, true], [{ shuffle_state: true }, false], [{ shuffle_state: false, smart_shuffle: true }, false]] as const) {
      const reader = createPlayingReader({ call: async (path: string) => path === '/me/player'
        ? { context: { uri: RADAR }, item: raw('a'), progress_ms: 5, ...state } : { currently_playing: raw('a'), queue: [raw('b')] } } as unknown as Transport);
      expect(await fetchComingUp(reader, RADAR)).toMatchObject({ inOrder, positionMs: 5 });
    }
  });
});

describe('reading what is playing', () => {
  it('lists at most 20 next songs, once each, without the one playing', async () => {
    const many = [...'abcdefghijklmnopqrstuvwxyz'].map((id) => raw(id));
    const { song, next } = await player(null, raw('a'), [raw('b'), ...many]).reader.queue();
    expect([song?.id, names(next)]).toEqual(['a', 'bcdefghijklmnopqrstu']);
    expect(names((await player(null, raw('a'), [raw('a'), raw('a')]).reader.queue()).next)).toBe('');
  });

  it('shares a request between screens asking at the same moment, and keeps no answers', async () => {
    const { reader, calls, box } = player(RADAR, raw('a'), [raw('b')]);
    await Promise.all([reader.queue(), reader.queue(), reader.source(), reader.source()]);
    expect(calls).toHaveLength(2);
    await reader.queue();
    expect(calls).toHaveLength(3);
    box.fail = true;
    expect((await Promise.allSettled([reader.queue(), reader.queue()])).map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(calls).toHaveLength(4);
    box.fail = false;
    expect((await reader.queue()).song?.id).toBe('a');
  });

  it('knows a song under another id, and not one of the same name by someone else', () => {
    const one = mapSong(raw('a'));
    expect(sameSong(one, { ...one, id: 'z' })).toBe(true);
    expect(sameSong(one, { ...one, id: 'z', artists: [{ id: 'name:A', name: 'A' }, { id: 'b', name: 'B' }] })).toBe(true);
    expect(sameSong(one, { ...one, id: 'z', artists: [{ id: 'b', name: 'B' }] })).toBe(false);
    expect(sameSong(one, mapSong(raw('b')))).toBe(false);
  });
});
