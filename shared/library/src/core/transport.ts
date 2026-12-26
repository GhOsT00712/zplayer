import type { Failure } from './model';

export type Method = 'GET' | 'PUT' | 'POST' | 'DELETE';

/** How the library reaches Spotify: Tauri's `spotify_api` command in the apps, fake data in previews. */
export interface Transport {
  call<T>(path: string, method?: Method, body?: unknown): Promise<T>;
  /** `call` without waiting and trying again, where `call` does that. */
  once?<T>(path: string, method?: Method, body?: unknown): Promise<T>;
}

/** Seconds from "(retry after 12s)" in a Failure message, as the Rust proxy writes it. */
export function retryAfterSeconds(error: unknown): number | null {
  const failure = error as Failure | undefined;
  if (failure?.status !== 429) return null;
  const match = /retry after (\d+)s/.exec(failure.message ?? '');
  return match ? Number(match[1]) : 2;
}

/** The daily allowance is used up. Spotify says not to retry these automatically. */
export const isQuotaExceeded = (error: unknown) => (error as Failure | undefined)?.reason === 'QUOTA_EXCEEDED';

export interface BackoffOptions {
  retries?: number;
  /** Replaceable in tests. */
  sleep?: (ms: number) => Promise<void>;
  /** A longer wait than this is reported at once instead of leaving the caller hanging. */
  maxWaitSeconds?: number;
  /** A shorter wait than this is reported at once: `inner` has already waited those out. */
  minWaitSeconds?: number;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Wraps a transport so a 429 waits out Retry-After and tries again. */
export function withBackoff(inner: Transport, options: BackoffOptions = {}): Transport {
  const { retries = 4, sleep = defaultSleep, maxWaitSeconds = 60, minWaitSeconds = 0 } = options;
  return {
    once: (path, method, body) => inner.call(path, method, body),
    async call<T>(path: string, method?: Method, body?: unknown): Promise<T> {
      for (let attempt = 0; ; attempt += 1) {
        try {
          return await inner.call<T>(path, method, body);
        } catch (error) {
          const wait = retryAfterSeconds(error);
          if (wait === null || wait < minWaitSeconds || wait > maxWaitSeconds || isQuotaExceeded(error) || attempt >= retries) throw error;
          await sleep(wait * 1000);
        }
      }
    },
  };
}
