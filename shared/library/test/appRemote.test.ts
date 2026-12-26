import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRemoteEngine } from '../../../android/frontend/src/playback/appRemoteEngine';
import { notInSource, type Transport } from '../src/core';

const PLAYLIST = 'spotify:playlist:p';
const noPlayer = { status: 404, reason: 'NO_ACTIVE_DEVICE', message: 'No active device found' };
type Remote = NonNullable<ConstructorParameters<typeof AppRemoteEngine>[2]>;

describe('starting a playlist at a song on a phone', () => {
  let answers: (object | undefined)[];
  let asked: unknown[];
  let played: string[];
  let engine: AppRemoteEngine;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', globalThis);
    answers = []; asked = []; played = [];
    const transport = { call: async (_path: string, _method: string, body: unknown) => {
      asked.push(body);
      const failure = answers.shift();
      if (failure) throw failure;
    } } as unknown as Transport;
    engine = new AppRemoteEngine(transport, async () => 'id', { opensSpotify: true, play: (uri: string) => { played.push(uri); } } as unknown as Remote);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('asks Spotify once when its app is playing already', async () => {
    await engine.playContext(PLAYLIST, 'spotify:track:c');
    expect([asked, played]).toEqual([[{ context_uri: PLAYLIST, offset: { uri: 'spotify:track:c' } }], []]);
  });

  it('starts the playlist first when nothing is playing, then moves to the song', async () => {
    answers = [noPlayer, noPlayer];
    const done = engine.playContext(PLAYLIST, 'spotify:track:c');
    await vi.advanceTimersByTimeAsync(3000);
    await done;
    expect([asked.length, played]).toEqual([3, [PLAYLIST]]);
  });

  it('leaves the music alone when Spotify refuses the song, so the listed songs can play instead', async () => {
    answers = [{ status: 404, message: 'Not found' }];
    const error = await engine.playContext(PLAYLIST, 'spotify:track:c').catch((e: unknown) => e);
    expect([notInSource(error), played]).toEqual([true, []]);
  });
});
