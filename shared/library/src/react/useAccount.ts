import { useCallback, useEffect, useState } from 'react';
import { missingScopes, TOP_SCOPE } from '../core/spotify/me';
import { messageOf } from '../core/model';
import { connect, RefusedError } from './connect';
import { useLibraryContext } from './LibraryProvider';

export type AccountStatus =
  | { kind: 'loading' }
  /** `cause` is the raw error, so a sign-in screen can turn it into a setup fix (explainSignInError). */
  | { kind: 'signed-out'; error?: string; cause?: unknown }
  | { kind: 'reconnect'; missing: string[] }
  /** `topArtists`: this sign-in also lets new music use what they play elsewhere in Spotify. */
  | { kind: 'signed-in'; topArtists: boolean };

/**
 * Sign-in state. Users signed in before `user-library-modify` existed get `reconnect`: the app asks
 * them to connect again so liking works.
 *
 * A new sign-in is tested with one Web API call before the app counts as signed in, so a setup
 * problem (most often an account missing from the developer app's User Management) shows on the
 * sign-in screen instead of as failures once the library loads.
 */
export function useAccount() {
  const { auth, transport } = useLibraryContext();
  const [status, setStatus] = useState<AccountStatus>({ kind: 'loading' });
  const [busy, setBusy] = useState(false);

  const check = useCallback(async () => {
    try {
      if (!(await auth.restore())) return setStatus({ kind: 'signed-out' });
      const granted = await auth.scopes();
      const missing = missingScopes(granted);
      setStatus(missing.length ? { kind: 'reconnect', missing } : { kind: 'signed-in', topArtists: granted.includes(TOP_SCOPE) });
    } catch (error) {
      setStatus({ kind: 'signed-out', error: messageOf(error), cause: error });
    }
  }, [auth]);

  useEffect(() => void check(), [check]);

  const signIn = useCallback(
    async (clientId: string) => {
      setBusy(true);
      try {
        await connect(auth, transport, clientId);
        await check();
      } catch (failure) {
        const error = failure instanceof RefusedError ? failure.reason : failure;
        setStatus({ kind: 'signed-out', error: messageOf(error), cause: error });
      } finally {
        setBusy(false);
      }
    },
    [auth, transport, check],
  );

  /**
   * Signs in again to grant newer permissions, without signing out first: cancelling it leaves the
   * current sign-in working. The TV doesn't offer it: it signs in through the phone.
   */
  const reconnect = useCallback(async () => {
    const clientId = await auth.clientId?.();
    if (!clientId) throw new Error('Sign out, then connect again.');
    try {
      await connect(auth, transport, clientId);
    } catch (failure) {
      if (failure instanceof RefusedError) return setStatus({ kind: 'signed-out', error: messageOf(failure.reason), cause: failure.reason });
      throw failure;
    }
    await check();
  }, [auth, transport, check]);

  const signOut = useCallback(async () => {
    await auth.signOut();
    setStatus({ kind: 'signed-out' });
  }, [auth]);

  return { status, busy, signIn, signOut, reconnect: auth.clientId ? reconnect : undefined, settings: auth.settings,
    openDashboard: auth.openDashboard ? () => auth.openDashboard!() : undefined };
}
