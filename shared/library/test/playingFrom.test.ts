import { describe, expect, it } from 'vitest';
import { addComingUp, createPlayingReader, fetchComingUp, mapSong, sameSong, type Transport } from '../src/core';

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
    expect(names(await fetchComingUp(reader, RADAR))).toBe('abc');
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

  it('grows as the playlist plays on', () => {
    expect(names(addComingUp([], songs('abc')))).toBe('abc');
    expect(names(addComingUp(songs('abc'), songs('bcd')))).toBe('abcd');
    expect(names(addComingUp(songs('abcdef'), songs('efgh')))).toBe('abcdefgh');
  });

  it('leaves the rows where they are when the order changed or it started over', () => {
    expect(names(addComingUp(songs('abcd'), songs('cadb')))).toBe('abcd');
    expect(names(addComingUp(songs('abcd'), songs('dab')))).toBe('abcd');
    expect(names(addComingUp(songs('abc'), songs('xy')))).toBe('abcxy');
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
