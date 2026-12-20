import { useCallback, useEffect, useState } from 'react';
import { missingScopes } from '../core/spotify/me';
import { messageOf, type Failure } from '../core/model';
import { useLibraryContext } from './LibraryProvider';

export type AccountStatus =
  | { kind: 'loading' }
  /** `cause` is the raw error, so a sign-in screen can turn it into a setup fix (explainSignInError). */
  | { kind: 'signed-out'; error?: string; cause?: unknown }
  | { kind: 'reconnect'; missing: string[] }
  | { kind: 'signed-in' };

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
      const missing = missingScopes(await auth.scopes());
      setStatus(missing.length ? { kind: 'reconnect', missing } : { kind: 'signed-in' });
    } catch (error) {
      setStatus({ kind: 'signed-out', error: messageOf(error), cause: error });
    }
  }, [auth]);

  useEffect(() => void check(), [check]);

  const signIn = useCallback(
    async (clientId: string) => {
      setBusy(true);
      try {
        await auth.signIn(clientId);
        try {
          await transport.call('/me');
        } catch (error) {
          // Spotify refuses accounts the developer app doesn't list: undo the sign-in and say why.
          // Anything else (a dropped connection) doesn't mean the setup is wrong, so carry on.
          if ((error as Partial<Failure> | undefined)?.status === 403) {
            await auth.signOut().catch(() => {});
            throw error;
          }
        }
        await check();
      } catch (error) {
        setStatus({ kind: 'signed-out', error: messageOf(error), cause: error });
      } finally {
        setBusy(false);
      }
    },
    [auth, transport, check],
  );

  const signOut = useCallback(async () => {
    await auth.signOut();
    setStatus({ kind: 'signed-out' });
  }, [auth]);

  return { status, busy, signIn, signOut, settings: auth.settings,
    openDashboard: auth.openDashboard ? () => auth.openDashboard!() : undefined };
}
