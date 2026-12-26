import { beforeEach, describe, expect, it } from 'vitest';
import { createHoldOff, type HoldOff } from '../src/core/playback/holdOff';

const slow = (seconds?: number) => ({ status: 429, message: `Too many requests${seconds ? ` (retry after ${seconds}s)` : ''}` });
const quota = (seconds?: number) => ({ ...slow(seconds), reason: 'QUOTA_EXCEEDED' });

describe('what a 429 holds back in the desktop player', () => {
  let clock: number;
  let hold: HoldOff;
  beforeEach(() => {
    clock = 1_000_000;
    hold = createHoldOff(() => clock);
  });
  const state = () => ({ commands: hold.commandsWait() > 0, polling: hold.pollingWait() > 0 });

  it("a playback command's own rate limit holds back both for as long as Spotify says", () => {
    hold.failed(slow(20), 'command');
    expect(state()).toEqual({ commands: true, polling: true });
    expect(hold.commandsWait()).toBe(20);
    clock += 20_000;
    expect(state()).toEqual({ commands: false, polling: false });
  });

  it('the library holds back nothing here, and polling only itself', () => {
    hold.failed(slow(20), 'library');
    hold.failed(quota(36_000), 'library');
    expect(state()).toEqual({ commands: false, polling: false });
    hold.failed(slow(20), 'poll');
    expect(state()).toEqual({ commands: false, polling: true });
  });

  it('a used-up quota leaves commands alone, but stops polling for the stated wait', () => {
    hold.failed(quota(7200), 'command');
    expect(state()).toEqual({ commands: false, polling: true });
    clock += 7_199_000;
    expect(state().polling).toBe(true);
    clock += 1_000;
    expect(state().polling).toBe(false);
    hold.failed(quota(), 'poll'); // no wait stated: still far slower than every four seconds
    clock += 14 * 60_000;
    expect(state()).toEqual({ commands: false, polling: true });
  });

  it('a shorter wait never cuts a longer one short, and other errors hold back nothing', () => {
    hold.failed(slow(60), 'command');
    hold.failed(slow(1), 'command');
    expect(hold.commandsWait()).toBe(60);
    clock += 60_000;
    hold.failed({ status: 500, message: 'Oops' }, 'command');
    hold.failed(new Error('offline'), 'poll');
    expect(state()).toEqual({ commands: false, polling: false });
  });
});
