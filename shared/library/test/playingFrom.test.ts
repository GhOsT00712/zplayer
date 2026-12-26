import { describe, expect, it } from 'vitest';
import { addComingUp, fetchComingUp, mapSong, type Transport } from '../src/core';

const RADAR = 'spotify:playlist:37i9dQZEVXcReleaseRada';
const raw = (id: string, type = 'track') => ({ id, uri: `spotify:${type}:${id}`, name: id, type, duration_ms: 1000, artists: [{ id: 'a', name: 'A' }], album: { id: 'al', name: 'Al', images: [] } });
const songs = (ids: string) => [...ids].map((id) => mapSong(raw(id)));
const names = (list?: { id: string }[]) => list?.map((s) => s.id).join('');

function player(context: string | null, current: unknown, queue: unknown[]) {
  const calls: string[] = [];
  const transport = { call: async (path: string) => {
    calls.push(path);
    return path === '/me/player' ? (context === null ? undefined : { context: { uri: context } }) : { currently_playing: current, queue };
  } } as unknown as Transport;
  return { transport, calls };
}

describe('the songs of a playlist Spotify will not list, seen while it plays', () => {
  it('gives the song playing and what comes after it, once each, without podcasts', async () => {
    const { transport } = player(RADAR, raw('a'), [raw('b'), raw('ep', 'episode'), null, raw('c'), raw('a'), raw('b')]);
    expect(names(await fetchComingUp(transport, RADAR))).toBe('abc');
  });

  it('gives nothing, and leaves the queue alone, when something else or nothing is playing', async () => {
    for (const context of ['spotify:playlist:other', null]) {
      const { transport, calls } = player(context, raw('a'), [raw('b')]);
      expect(await fetchComingUp(transport, RADAR)).toBeUndefined();
      expect(calls).toEqual(['/me/player']);
    }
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
