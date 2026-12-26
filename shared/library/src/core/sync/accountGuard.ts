import { withBackoff, type Transport } from '../transport';

/** A job was stopped because the account it worked for may no longer be the one signed in. */
export class AccountChanged extends Error {
  constructor() { super('You signed in again while this was running.'); }
}

/** What belongs to one sign-in. `changed` rejects as soon as it ends. */
interface Session { over: boolean; changed: Promise<never>; end: () => void }

function newSession(): Session {
  let reject!: (error: unknown) => void;
  const changed = new Promise<never>((_, no) => { reject = no; });
  changed.catch(() => {}); // most sessions end with nothing running
  const session: Session = { over: false, changed, end: () => { session.over = true; reject(new AccountChanged()); } };
  return session;
}

/**
 * Keeps one account's data out of another's library. The native side uses the new sign-in from the
 * moment it is saved, which is before the page hears about it, so an answer that arrives while a
 * sign-in is open could be from either account. Jobs therefore hold still until it has ended: if it
 * worked they stop, and if it was cancelled or refused they go on.
 */
export function createAccountGuard() {
  let session = newSession();
  let changing: Promise<unknown> = Promise.resolve();
  const running = new Map<Promise<unknown>, Session>();

  const settled = async () => {
    for (let seen; seen !== changing;) await (seen = changing);
  };
  const track = <T>(job: Promise<T>, mine: Session): Promise<T> => {
    const forget = () => void running.delete(job);
    running.set(job, mine);
    job.then(forget, forget);
    return job;
  };
  const within = (mine: Session, transport: Transport, hold: () => Promise<void> | void): Transport => ({
    async call(...request) {
      const check = async () => { await hold(); if (mine.over) throw new AccountChanged(); };
      await check();
      try {
        return await Promise.race([transport.call<never>(...request), mine.changed]);
      } finally {
        await check(); // an error may be about the other account too
      }
    },
  });

  return {
    /** Runs a sign-in or sign-out. Only when it worked do the jobs under way stop. */
    change<T>(task: () => Promise<T>): Promise<T> {
      const result = task();
      const next = result.then(() => { session.end(); session = newSession(); }, () => {});
      changing = Promise.all([changing, next]);
      return next.then(() => result);
    },
    /** Work that saves what Spotify answers. Starts once the last account's work has ended. */
    async job<T>(transport: Transport, work: (transport: Transport) => Promise<T>): Promise<T> {
      await settled();
      const mine = session;
      const older = [...running].filter(([, owner]) => owner !== mine).map(([job]) => job);
      return track((async () => {
        await Promise.allSettled(older);
        return work(within(mine, transport, settled));
      })(), mine);
    },
    /** Something the user just did. Never waits for a sign-in, but the next account's work waits for it. */
    action<T>(transport: Transport, work: (transport: Transport) => Promise<T>): Promise<T> {
      const mine = session;
      const nobody = () => {};
      // Checked again before every try: a like waiting out a rate limit must not reach the next account.
      const { once } = transport;
      const each = once ? withBackoff(within(mine, { call: once }, nobody)) : transport;
      return track(work(within(mine, each, nobody)), mine);
    },
  };
}
