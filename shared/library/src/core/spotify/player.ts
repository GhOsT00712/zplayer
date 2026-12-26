/** Spotify Connect over the Web API: devices, transfer, play, seek, shuffle, repeat, volume. */
import type { Device, Song } from '../model';
import { agree, createPlayingReader, type PlayingReader } from '../playback/playingReader';
import type { Transport } from '../transport';
import { isSong, mapSong, type RawTrack } from './mappers';

export type RepeatMode = 'off' | 'all' | 'one';

interface RawDevice {
  id: string | null;
  name: string;
  type: string;
  is_active: boolean;
  is_restricted: boolean;
}

export async function fetchDevices(transport: Transport): Promise<Device[]> {
  const result = await transport.call<{ devices: RawDevice[] }>('/me/player/devices');
  return result.devices.map((d) => ({
    id: d.id,
    name: d.name,
    type: d.type,
    active: d.is_active,
    restricted: d.is_restricted,
  }));
}

export interface ConnectState {
  song?: Song;
  playing: boolean;
  positionMs: number;
  shuffle: boolean;
  repeat: RepeatMode;
  volume?: number;
  deviceId?: string | null;
  deviceName?: string;
}

interface RawState {
  device: RawDevice & { volume_percent?: number | null };
  is_playing: boolean;
  progress_ms?: number | null;
  shuffle_state: boolean;
  repeat_state: 'off' | 'track' | 'context';
  item?: RawTrack | null;
}

export async function fetchPlayerState(transport: Transport): Promise<ConnectState | null> {
  const raw = await transport.call<RawState | null>('/me/player');
  if (!raw) return null;
  return {
    song: isSong(raw.item) ? mapSong(raw.item) : undefined,
    playing: raw.is_playing,
    positionMs: raw.progress_ms ?? 0,
    shuffle: raw.shuffle_state,
    repeat: raw.repeat_state === 'track' ? 'one' : raw.repeat_state === 'context' ? 'all' : 'off',
    volume: raw.device.volume_percent ?? undefined,
    deviceId: raw.device.id,
    deviceName: raw.device.name,
  };
}

const withDevice = (path: string, deviceId?: string | null) =>
  deviceId ? `${path}${path.includes('?') ? '&' : '?'}device_id=${encodeURIComponent(deviceId)}` : path;

export const transferTo = (t: Transport, deviceId: string, play = false) =>
  t.call<void>('/me/player', 'PUT', { device_ids: [deviceId], play });
export async function playUris(t: Transport, uris: string[], index: number, deviceId?: string | null) {
  if (!Number.isInteger(index) || !uris[index]) throw new Error('Select a song to play.');
  // Spotify only honours offset for album and playlist contexts.
  await t.call<void>(withDevice('/me/player/play', deviceId), 'PUT', { uris: uris.slice(index) });
}
/** Before asking what is still queued: Spotify needs a moment after a start. */
const QUEUE_SETTLE_MS = 1000;
/** Spotify lists about 20 queued songs at a time. */
const QUEUE_ROUNDS = 3;
/** Quick skipping can go on for longer: a queue of hundreds of songs. */
const UNHEARD_MS = 60_000;

/** A player that skips many songs at once, and without a sound where the device allows that. */
export interface UnheardSkips {
  /** Called again before every batch of skips, so that a player can let the silence run out by itself. */
  mute(): void;
  unmute(): Promise<void>;
  skip(count: number): void;
}

/**
 * Leaves a song playing where it is with nothing after it. Starting it on its own drops the playlist or album it
 * came from. Songs queued by hand outlive that and no request removes them, so they are skipped past, and then the
 * song goes on from where it would have been, or from where it was last heard when the skips are `unheard`. `start` is
 * how this player starts a song.
 */
export async function playAlone(t: Transport, { uri, positionMs, playing, deviceId, start, unheard }: {
  uri: string; positionMs: number; playing: boolean; deviceId?: string | null;
  start?: (body: { uris: string[]; position_ms: number }) => Promise<void>;
  unheard?: UnheardSkips;
}) {
  const began = Date.now();
  let silentFrom: number | undefined;
  const begin = async () => {
    const body = { uris: [uri], position_ms: Math.max(0, Math.round(positionMs + (playing ? (silentFrom ?? Date.now()) - began : 0))) };
    await (start ? start(body) : t.call<void>(withDevice('/me/player/play', deviceId), 'PUT', body));
    if (!playing) await pause(t, deviceId);
  };
  let skipped = false;
  try {
    if (!playing) unheard?.mute(); // starting a paused song makes a sound before it pauses
    await begin();
    for (let round = 0; unheard ? Date.now() - began < UNHEARD_MS : round < QUEUE_ROUNDS; round++) {
      await new Promise((resolve) => setTimeout(resolve, QUEUE_SETTLE_MS));
      const { next } = await createPlayingReader(t).queue();
      if (!next.length) break;
      if (unheard) {
        silentFrom ??= Date.now();
        skipped = true;
        unheard.mute();
        unheard.skip(next.length);
        continue;
      }
      for (let i = 0; i < next.length; i++) {
        skipped = true;
        await skipNext(t, deviceId);
      }
    }
  } finally {
    try { if (skipped) await begin(); } finally { if (skipped || !playing) await unheard?.unmute(); }
  }
}
export const playContext = (t: Transport, contextUri: string, offsetUri?: string, deviceId?: string | null) =>
  t.call<void>(withDevice('/me/player/play', deviceId), 'PUT', {
    context_uri: contextUri,
    ...(offsetUri ? { offset: { uri: offsetUri } } : {}),
  });
export const resume = (t: Transport, deviceId?: string | null) => t.call<void>(withDevice('/me/player/play', deviceId), 'PUT');
export const pause = (t: Transport, deviceId?: string | null) => t.call<void>(withDevice('/me/player/pause', deviceId), 'PUT');
export const skipNext = (t: Transport, deviceId?: string | null) => t.call<void>(withDevice('/me/player/next', deviceId), 'POST');
export const skipPrevious = (t: Transport, deviceId?: string | null) =>
  t.call<void>(withDevice('/me/player/previous', deviceId), 'POST');
export const seekTo = (t: Transport, ms: number, deviceId?: string | null) =>
  t.call<void>(withDevice(`/me/player/seek?position_ms=${Math.max(0, Math.round(ms))}`, deviceId), 'PUT');
export const setShuffleState = (t: Transport, on: boolean, deviceId?: string | null) =>
  t.call<void>(withDevice(`/me/player/shuffle?state=${on}`, deviceId), 'PUT');
export const setRepeatState = (t: Transport, mode: RepeatMode, deviceId?: string | null) =>
  t.call<void>(
    withDevice(`/me/player/repeat?state=${mode === 'one' ? 'track' : mode === 'all' ? 'context' : 'off'}`, deviceId),
    'PUT',
  );
export const setVolumeLevel = (t: Transport, percent: number, deviceId?: string | null) =>
  t.call<void>(withDevice(`/me/player/volume?volume_percent=${Math.min(100, Math.max(0, Math.round(percent)))}`, deviceId), 'PUT');

/** One look at a playlist while it plays: the song playing and those after it. */
export interface Glimpse {
  songs: Song[];
  /** Shuffle is off: they follow each other in the playlist just as they do here. */
  inOrder: boolean;
  /** How far the first one has played. */
  positionMs?: number;
  /** The first one is the playlist's first song. */
  fromTop?: boolean;
}

/** What has been seen of a playlist, in its own order as far as that is known. */
export interface KnownSongs {
  songs: Song[];
  /** Song id to the id of the one after it. */
  after?: Record<string, string>;
  /** Id of the playlist's first song. */
  first?: string;
}

/**
 * The song playing and those after it, when `contextUri` is what is playing; undefined when it is not. The only
 * way to see songs of a playlist Spotify won't list. Spotify gives about 20 at a time.
 */
export async function fetchComingUp(reader: PlayingReader, contextUri: string): Promise<Glimpse | undefined> {
  const source = await reader.source();
  if (source.uri !== contextUri) return undefined;
  const queue = await reader.queue();
  if (!agree(source, queue)) return undefined;
  const { song, next } = queue;
  return { songs: song ? [song, ...next] : next, inOrder: !source.shuffled, positionMs: source.positionMs };
}

/**
 * Adds a look to what is known. Looks with shuffle off are stretches of the playlist: joined where they overlap
 * they give its own order, whichever song it was started at. Songs only seen shuffled wait at the end.
 */
export function learnSongs(known: KnownSongs, { songs, inOrder, fromTop }: Glimpse): KnownSongs {
  const all = new Map([...known.songs, ...songs].map((song) => [song.id, song]));
  const after = { ...known.after };
  if (inOrder) songs.slice(1).forEach((song, i) => { after[songs[i]!.id] = song.id; });
  const first = inOrder && fromTop && songs[0] ? songs[0].id : known.first;
  const before = new Map(Object.entries(after).map(([id, next]) => [next, id]));

  const ordered = new Map<string, Song>();
  const follow = (start: string | undefined) => {
    for (let id = start; id !== undefined && all.has(id) && !ordered.has(id); id = after[id]) ordered.set(id, all.get(id)!);
  };
  follow(first);
  for (const id of all.keys()) {
    if (ordered.has(id)) continue;
    // back to where its stretch begins; the end of the playlist leads round to its start, so stop after one round
    let start = id;
    for (let prior = before.get(start); prior !== undefined && prior !== id && all.has(prior) && !ordered.has(prior); prior = before.get(start)) start = prior;
    follow(before.get(start) === id ? id : start);
  }
  return { songs: [...ordered.values()], after, first };
}
