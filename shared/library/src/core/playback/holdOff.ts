import type { Failure } from '../model';
import { isQuotaExceeded } from '../transport';

/** What sent the request: a playback button, the regular look at what is playing, or the library. */
export type RequestKind = 'command' | 'poll' | 'library';

const SECOND = 1000;
/** When Spotify gives no wait: half a minute, or a quarter of an hour once the daily allowance is gone. */
const RATE_LIMIT_WAIT = 30;
const QUOTA_WAIT = 15 * 60;

/**
 * How long the player leaves Spotify alone after a 429. Only its own requests count: the library waits by
 * itself, and its limit must not hide what is playing. Any of them stops the polling, which nobody asked
 * for. Commands wait only when one of them was told to slow down, and not for a used-up quota, which
 * covers some endpoints and can last for hours.
 */
export function createHoldOff(now: () => number = Date.now) {
  let commandsAt = 0;
  let pollingAt = 0;
  const left = (until: number) => Math.max(0, Math.ceil((until - now()) / SECOND));
  return {
    failed(error: unknown, kind: RequestKind) {
      const failure = error as Partial<Failure> | undefined;
      if (failure?.status !== 429 || kind === 'library') return;
      const quota = isQuotaExceeded(error);
      const stated = /retry after (\d+)s/.exec(failure.message ?? '')?.[1];
      const until = now() + SECOND * (stated ? Math.max(1, Number(stated)) : quota ? QUOTA_WAIT : RATE_LIMIT_WAIT);
      pollingAt = Math.max(pollingAt, until);
      if (kind === 'command' && !quota) commandsAt = Math.max(commandsAt, until);
    },
    /** Seconds until a playback command may be sent; 0 when it may now. */
    commandsWait: () => left(commandsAt),
    pollingWait: () => left(pollingAt),
  };
}

export type HoldOff = ReturnType<typeof createHoldOff>;
