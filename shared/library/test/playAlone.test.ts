import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { playAlone, type Transport } from '../src/core';

const raw = (id: string) => ({ id, uri: `spotify:track:${id}`, name: id, type: 'track', duration_ms: 1000, artists: [], album: { id: 'al', name: 'Al', images: [] } });

describe('clearing what is next', () => {
  let calls: string[];
  let byHand: string[];
  let failSkip: boolean;
  const transport = { call: async (path: string, method = 'GET', body?: { uris?: string[]; position_ms?: number }) => {
    if (path === '/me/player/queue') return { currently_playing: raw('a'), queue: byHand.map(raw) };
    calls.push(`${method} ${path.replace('/me/player/', '')}${body ? ` ${body.uris} ${body.position_ms}` : ''}`);
    if (path === '/me/player/next') { if (failSkip) throw { status: 500 }; byHand.shift(); }
    return undefined;
  } } as unknown as Transport;
  const clear = async (playing = true) => {
    const done = playAlone(transport, { uri: 'spotify:track:a', positionMs: 5000, playing });
    const settled = done.catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(5000);
    return settled;
  };
  beforeEach(() => { vi.useFakeTimers(); calls = []; byHand = []; failSkip = false; });
  afterEach(() => vi.useRealTimers());

  it('starts the song once, where it was, when nothing was queued by hand', async () => {
    await clear();
    expect(calls).toEqual(['PUT play spotify:track:a 5000']);
  });

  it('skips past songs queued by hand, then goes on where the song would have been', async () => {
    byHand = ['x', 'y'];
    await clear();
    expect(calls).toEqual(['PUT play spotify:track:a 5000', 'POST next', 'POST next', 'PUT play spotify:track:a 7000']);
    expect(byHand).toEqual([]);
  });

  it('a paused song stays paused, at the same place', async () => {
    byHand = ['x'];
    await clear(false);
    expect(calls).toEqual(['PUT play spotify:track:a 5000', 'PUT pause', 'POST next', 'PUT play spotify:track:a 5000', 'PUT pause']);
  });

  it('a player that can skip unheard is silent for all of it, and goes on where it was last heard', async () => {
    byHand = Array.from({ length: 90 }, (_, i) => `x${i}`);
    const unheard = {
      mute: () => { calls.push('mute'); }, unmute: async () => { calls.push('unmute'); },
      skip: (count: number) => { calls.push(`skip ${count}`); byHand.splice(0, count); },
    };
    const done = playAlone(transport, { uri: 'spotify:track:a', positionMs: 5000, playing: true, unheard });
    await vi.advanceTimersByTimeAsync(9000);
    await done;
    expect(calls).toEqual(['PUT play spotify:track:a 5000',
      ...[20, 20, 20, 20, 10].flatMap(count => ['mute', `skip ${count}`]), 'PUT play spotify:track:a 6000', 'unmute']);
  });

  it('comes back to the song when a skip fails', async () => {
    byHand = ['x', 'y'];
    failSkip = true;
    expect(await clear()).toEqual({ status: 500 });
    expect(calls.at(-1)).toBe('PUT play spotify:track:a 6000');
  });
});
