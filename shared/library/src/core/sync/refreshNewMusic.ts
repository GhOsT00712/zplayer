import type { AlbumSummary, ArtistRef, Failure } from '../model';
import { isQuotaExceeded, retryAfterSeconds, type Transport } from '../transport';
import { newSince, rankArtists } from '../library/newMusic';
import { fetchReleasesSince, fetchTopArtists } from '../spotify/artists';
import { getMeta } from '../store/db';
import { allHistory } from '../store/history';
import { loadNewMusic, saveNewMusic, type NewMusicState } from '../store/newMusic';
import { allSongs } from '../store/songs';
import { AccountChanged } from './accountGuard';
import { syncIdle } from './syncLibrary';

const MINUTE = 60_000;
/** Once a day. A little under 24 hours, so opening the app at the same time each day still checks. */
export const CHECK_EVERY_MS = 20 * 60 * MINUTE;
/** Between artists, so a check never crowds out playback or browsing. */
export const SPACING_MS = 3_000;
/** The very first check reads this many artists without pausing, so home fills in within seconds. */
const FIRST_LOOK = 10;
const PAUSE_MS = 15 * MINUTE;
const QUOTA_PAUSE_MS = 6 * 60 * MINUTE;

export interface NewMusicOptions {
  /** The sign-in has user-top-read. */
  canReadTop: boolean;
  /** Aborted on sign-out. */
  signal?: AbortSignal;
  /** Replaceable in tests. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export interface NewMusicDeps extends NewMusicOptions {
  transport: Transport;
  db: IDBDatabase;
  /** The saved list is worth reading again. Called at most four times per check. */
  onChange?: () => void;
}

/**
 * The status Spotify answered this request with. Undefined when it never got that far: offline, or the
 * sign-in could not be renewed, which fails with the token address's own status.
 */
function answerTo(path: string, error: unknown): number | undefined {
  const failure = error as Partial<Failure> | undefined;
  return failure?.endpoint === `GET /v1${path}` ? failure.status ?? undefined : undefined;
}
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Spotify refusing the request itself is no reason to stop: use nothing from it. Offline and rate limits are. */
async function orNothing<T>(path: string, load: Promise<T[]>, refusals?: number[]): Promise<T[]> {
  try {
    return await load;
  } catch (error) {
    const status = answerTo(path, error);
    if (status === undefined || status === 429 || (refusals && !refusals.includes(status))) throw error;
    return [];
  }
}

/**
 * Looks for new releases by the user's artists, slowly, once a day. Each artist is saved as soon as it
 * is checked, so closing the app loses nothing: the next run goes on with the ones not checked yet.
 * Never throws; a failure pauses further requests and what was saved stays on screen.
 */
export async function refreshNewMusic({ transport, db, canReadTop, signal, onChange, sleep = wait, now = Date.now }: NewMusicDeps): Promise<void> {
  const accountId = await getMeta<string>(db, 'accountId');
  const saved = await loadNewMusic(db);
  const paused = (saved?.pausedAt ?? 0) <= now() && now() < (saved?.pausedUntil ?? 0);
  if (signal?.aborted || !accountId || paused) return;
  const state: NewMusicState = { version: 1, artists: [], ...saved, pausedAt: undefined, pausedUntil: undefined, pauseReason: undefined };
  const save = async () => !signal?.aborted && (await saveNewMusic(db, accountId, state));
  const isFresh = (at: number | undefined) => at !== undefined && Math.abs(now() - at) < CHECK_EVERY_MS;

  try {
    if (saved?.pauseReason && (await save())) onChange?.();
    if (!state.artists.length || !isFresh(state.rankedAt) || (canReadTop && !state.usedTop)) {
      const topOf = (range: 'short_term' | 'medium_term'): Promise<ArtistRef[]> =>
        canReadTop ? orNothing('/me/top/artists', fetchTopArtists(transport, range)) : Promise.resolve([]);
      const top = { recent: await topOf('short_term'), months: await topOf('medium_term') };
      const ranked = rankArtists({ songs: await allSongs(db), history: await allHistory(db), top, now: now() });
      const known = new Map(state.artists.map((artist) => [artist.id, artist]));
      state.artists = ranked.map((artist) => ({ releases: [], ...known.get(artist.id), ...artist }));
      state.rankedAt = now();
      state.usedTop = canReadTop;
      if (!(await save())) return;
      onChange?.();
    }

    const due = state.artists.filter((artist) => !isFresh(artist.checkedAt)).sort((a, b) => (a.checkedAt ?? 0) - (b.checkedAt ?? 0));
    const firstCheck = state.artists.every((artist) => artist.checkedAt === undefined);
    for (const [i, artist] of due.entries()) {
      if (firstCheck ? i >= FIRST_LOOK : i) await sleep(SPACING_MS);
      await syncIdle();
      if (signal?.aborted) return;
      const path = `/artists/${encodeURIComponent(artist.id)}/albums`;
      try {
        artist.releases = await orNothing<AlbumSummary>(path, fetchReleasesSince(transport, artist.id, newSince(now())), [400, 404]);
      } catch (error) {
        // Spotify answered with an error: leave this artist for tomorrow, so it can't hold up the rest
        if (![undefined, 429].includes(answerTo(path, error))) artist.checkedAt = now();
        throw error;
      }
      artist.checkedAt = now();
      if (!(await save())) return;
      if (firstCheck && i + 1 === FIRST_LOOK) onChange?.();
    }
    if (due.length) onChange?.();
  } catch (error) {
    if (error instanceof AccountChanged) return; // nothing went wrong: the next sign-in checks for itself
    const seconds = retryAfterSeconds(error);
    const least = isQuotaExceeded(error) ? QUOTA_PAUSE_MS : PAUSE_MS;
    state.pausedAt = now();
    state.pausedUntil = state.pausedAt + Math.max(least, (seconds ?? 0) * 1000);
    state.pauseReason = seconds === null ? 'failed' : 'limited';
    if (await save()) onChange?.();
  }
}
