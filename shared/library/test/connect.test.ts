import { describe, expect, it } from 'vitest';
import { createConnectEngine, type Transport } from '../src/core';

function setup(shuffle = false, repeat: 'off' | 'track' | 'context' = 'off') {
  const calls: [string, unknown][] = [];
  const transport: Transport = {
    async call<T>(path: string, method = 'GET', body?: unknown) {
      if (method === 'GET') return {
        device: { id: 'tv', name: 'TV' }, shuffle_state: shuffle, repeat_state: repeat, is_playing: true,
      } as T;
      calls.push([path, body]);
      if (path.includes('/shuffle')) shuffle = path.includes('state=true');
      if (path.includes('/repeat')) repeat = 'off';
      return undefined as T;
    },
  };
  return { engine: createConnectEngine(transport, { deviceId: () => 'tv' }), calls };
}

describe('Connect playback order', () => {
  it('starts at the selected song, retaining the following rows and duplicates', async () => {
    const { engine, calls } = setup();
    const uris = ['a', 'b', 'c', 'b', 'd'];
    await engine.playSongs(uris, 1);
    expect(calls).toEqual([['/me/player/play?device_id=tv', { uris: ['b', 'c', 'b', 'd'] }]]);
    expect(uris[0]).toBe('a');
    await expect(engine.playSongs(uris, 5)).rejects.toThrow();
    expect(calls).toHaveLength(1);
  });
  it('keeps context offsets and clears inherited shuffle and repeat-one on a new selection', async () => {
    const { engine, calls } = setup(true, 'track');
    await engine.playContext('spotify:playlist:list', 'spotify:track:song');
    expect(calls).toEqual([
      ['/me/player/play?device_id=tv', { context_uri: 'spotify:playlist:list', offset: { uri: 'spotify:track:song' } }],
      ['/me/player/shuffle?state=false&device_id=tv', undefined],
      ['/me/player/repeat?state=off&device_id=tv', undefined],
    ]);
    expect(engine.getState()).toMatchObject({ shuffle: false, repeat: 'off' });
  });
  it('keeps repeat-all and respects manual shuffle on skip and pause', async () => {
    const { engine, calls } = setup(false, 'context');
    await engine.playSongs(['a'], 0);
    await engine.setShuffle(true);
    await engine.next();
    await engine.toggle();
    expect(engine.getState()).toMatchObject({ shuffle: true, repeat: 'all' });
    expect(calls).toHaveLength(4);
  });
});
