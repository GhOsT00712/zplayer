import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SdkEngine } from '../../../desktop/src/playback/sdkEngine';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
// no in-app player, so the desktop controls another device
vi.mock('../../../desktop/src/playback/sdk', () => ({ loadSdk: () => Promise.reject(new Error('No SDK here.')) }));

const MINUTE = 60_000;
const quota = { status: 429, message: 'Too many requests (retry after 36000s)', reason: 'QUOTA_EXCEEDED' };
const slow = { status: 429, message: 'Too many requests (retry after 50s)' };

describe('the desktop player controlling another device', () => {
  let engine: SdkEngine;
  let failOn: (path: string) => object | undefined;
  /** What the speaker plays; it starts with nothing. */
  let playing: string | undefined;
  let looks: number;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('addEventListener', () => {});
    failOn = () => undefined;
    playing = undefined;
    looks = 0;
    const device = { id: 'speaker', name: 'Speaker', type: 'Speaker', is_active: true, is_restricted: false };
    invoke.mockImplementation(async (command: string, args: { path: string; method: string; body: { uris: string[] } }) => {
      if (command === 'auth_restore') return true;
      if (command !== 'spotify_api') return null;
      const path = args.path.split('?')[0]!;
      if (path === '/me/player') looks += 1;
      const failure = failOn(path);
      if (failure) throw failure;
      if (path === '/me/player/devices') return { devices: [device] };
      if (path === '/me/player/play') playing = args.body.uris[0];
      if (path === '/me/player') return playing ? { device, item: { uri: playing, name: playing, artists: [], album: { id: 'al', name: 'al' } }, is_playing: true, progress_ms: 1 } : null;
      return null;
    });
    engine = new SdkEngine();
    await engine.restore();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(engine.getSnapshot().mode).toBe('remote control');
  });
  afterEach(async () => {
    await engine.signOut();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const shown = () => engine.getState().song?.id;

  it.each([['a used-up quota', quota], ['a rate limit', slow]])('%s of the library or search never hides or freezes the player', async (_, failure) => {
    failOn = (path) => (path === '/search' ? failure : undefined);
    await engine.playSongs(['spotify:track:one'], 0);
    await vi.advanceTimersByTimeAsync(1_000);
    void engine.transport.call('/search?q=x').catch(() => {});
    await engine.playSongs(['spotify:track:two'], 0);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(shown()).toBe('two');
    playing = 'spotify:track:three'; // changed on the speaker itself
    await vi.advanceTimersByTimeAsync(4_000);
    expect(shown()).toBe('three');
  });

  it('a used-up quota of the player itself stops the regular looks, but each command still gets one', async () => {
    failOn = (path) => (path === '/me/player' ? quota : undefined);
    await vi.advanceTimersByTimeAsync(4_000);
    looks = 0;
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(looks).toBe(0);
    failOn = () => undefined; // Spotify is back before it said it would be
    await engine.playSongs(['spotify:track:one'], 0);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(shown()).toBe('one');
    await engine.playSongs(['spotify:track:two'], 0);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(shown()).toBe('two');
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(looks).toBe(2);
  });

  it('a second command while the look for the first is under way still gets its own', async () => {
    failOn = (path) => (path === '/me/player' ? quota : undefined);
    await vi.advanceTimersByTimeAsync(4_000);
    failOn = () => undefined;
    const answer = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (command: string, args: { path: string }) => {
      const result = await answer(command, args);
      if (args?.path === '/me/player') await new Promise((resolve) => setTimeout(resolve, 1_500));
      return result;
    });
    await engine.playSongs(['spotify:track:one'], 0);
    await vi.advanceTimersByTimeAsync(700);
    await engine.playSongs(['spotify:track:two'], 0);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(shown()).toBe('two');
  });
});
