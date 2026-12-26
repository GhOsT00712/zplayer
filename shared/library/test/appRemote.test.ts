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
    vi.stubGlobal('document', { addEventListener() {}, removeEventListener() {} });
    answers = []; asked = []; played = [];
    const transport = { call: async (_path: string, _method: string, body: unknown) => {
      asked.push(body);
      const failure = answers.shift();
      if (failure) throw failure;
    } } as unknown as Transport;
    engine = new AppRemoteEngine(transport, async () => 'id', { connect() {}, disconnect() {}, refreshState() {}, play: (uri: string) => { played.push(uri); } } as unknown as Remote);
    engine.start();
    window.zpRemoteEvent!({ type: 'connected' });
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

describe('songs on an iPhone whose Spotify app is asleep', () => {
  const uris = ['spotify:track:a', 'spotify:track:b'];
  let calls: string[];
  let engine: AppRemoteEngine;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('document', { addEventListener() {}, removeEventListener() {} });
    calls = [];
    const transport = { call: async (_path: string, _method: string, body: { uris: string[] }) => { calls.push(`list ${body.uris}`); } } as unknown as Transport;
    engine = new AppRemoteEngine(transport, async () => 'id', { opensSpotify: true, connect() {}, disconnect() {}, refreshState() {},
      play: (uri: string) => calls.push(`app play ${uri}`), playTracks: () => calls.push('one by one') } as unknown as Remote);
    engine.start();
    window.zpRemoteEvent!({ type: 'asleep' });
  });
  afterEach(() => { engine.stop(); vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('opens Spotify with the song, then gives it the whole list once it is back', async () => {
    const done = engine.playSongs(uris, 0);
    await vi.advanceTimersByTimeAsync(6000);
    expect(calls).toEqual(['app play spotify:track:a']);
    window.zpRemoteEvent!({ type: 'connected' });
    await vi.advanceTimersByTimeAsync(1500);
    await done;
    expect(calls).toEqual(['app play spotify:track:a', `list ${uris}`]);
  });

  it('leaves it there when Spotify never opens', async () => {
    const done = engine.playSongs(uris, 0);
    await vi.advanceTimersByTimeAsync(21000);
    await done;
    expect(calls).toEqual(['app play spotify:track:a']);
  });
});

describe('songs and clearing on an Android phone', () => {
  const A = 'spotify:track:a', B = 'spotify:track:b';
  const raw = (id: string) => ({ id, uri: `spotify:track:${id}`, name: id, type: 'track', duration_ms: 1000, artists: [], album: { id: 'al', name: 'Al', images: [] } });
  let calls: string[];
  let byHand: string[];
  let failures: object[];
  let engine: AppRemoteEngine;
  const plays = (uri: string, positionMs = 0) => window.zpRemoteEvent!({ type: 'state', paused: false, positionMs, at: Date.now(), shuffle: false, repeat: 0, canSeek: true,
    track: { uri, name: uri, artist: 'x', artists: 'x', album: '', albumUri: '', durationMs: 1, image: '', isEpisode: false } });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('document', { addEventListener() {}, removeEventListener() {} });
    calls = []; byHand = []; failures = [];
    const transport = { call: async (path: string, method = 'GET', body?: { uris: string[] }) => {
      if (path === '/me/player/queue') return { currently_playing: raw('a'), queue: byHand.map(raw) };
      if (method === 'GET') return undefined;
      calls.push(`${path.replace('/me/player/', '')} ${body?.uris ?? ''}`.trim());
      if (path !== '/me/player/play') return undefined;
      const failure = failures.shift();
      if (failure) throw failure;
      plays(body!.uris[0]!);
      return undefined;
    } } as unknown as Transport;
    engine = new AppRemoteEngine(transport, async () => 'id', {
      connect() {}, disconnect() {}, refreshState() {},
      play: (uri: string) => calls.push(`app play ${uri}`),
      playTracks: (json: string) => calls.push(`one by one ${JSON.parse(json)}`),
      seek: (ms: number) => { calls.push(`seek ${ms}`); plays(A, ms); },
      mute: (on: boolean) => calls.push(on ? 'mute' : 'unmute'),
      next: () => { calls.push('app next'); const id = byHand.shift(); if (id) plays(`spotify:track:${id}`); },
    } as unknown as Remote);
    engine.start();
    window.zpRemoteEvent!({ type: 'connected' });
  });
  afterEach(() => { engine.stop(); vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('starts songs as one list, so none of them stay in the queue', async () => {
    await engine.playSongs(['spotify:track:z', A, B], 1);
    expect(calls).toEqual([`play ${A},${B}`]);
  });

  it('wakes the Spotify app with the first song when nothing is playing', async () => {
    failures = [noPlayer];
    const done = engine.playSongs([A, B], 0);
    await vi.advanceTimersByTimeAsync(1300);
    await done;
    expect(calls).toEqual([`play ${A},${B}`, `app play ${A}`, `play ${A},${B}`]);
  });

  it('still plays when the list is refused', async () => {
    failures = [{ status: 429 }];
    await engine.playSongs([A, B], 0);
    expect(calls).toEqual([`play ${A},${B}`, `one by one ${A},${B}`]);
  });

  it('a song with only a list after it goes on where it was', async () => {
    plays(A, 90000);
    const done = engine.clearNext();
    await vi.advanceTimersByTimeAsync(4000);
    await done;
    expect(calls).toEqual(['mute', `play ${A}`, 'seek 90000', 'unmute', 'unmute']);
  });

  it('clears queued songs without a sound, and without showing them', async () => {
    plays(A, 90000);
    byHand = ['x', 'y'];
    const shown = new Set<string | undefined>();
    engine.subscribe(() => shown.add(engine.getState().song?.uri));
    const done = engine.clearNext();
    await vi.advanceTimersByTimeAsync(4000);
    await done;
    expect(calls).toEqual(['mute', `play ${A}`, 'seek 90000', 'unmute', 'mute', 'app next', 'app next', 'mute', `play ${A}`, 'seek 91000', 'unmute']);
    expect([...shown]).toEqual([A]);
  });

  it('gives way to a song started while it clears, with the sound back on', async () => {
    plays(A);
    byHand = ['x', 'y'];
    const done = engine.clearNext();
    await vi.advanceTimersByTimeAsync(1100);
    byHand = ['v', 'w'];
    await engine.playSongs([B], 0);
    await vi.advanceTimersByTimeAsync(4000);
    await done;
    expect(calls).toEqual(['mute', `play ${A}`, 'unmute', 'mute', 'app next', 'app next', `play ${B}`, 'unmute']);
    expect(engine.getState().song?.uri).toBe(B);
  });
});
