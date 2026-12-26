import { useCallback, useEffect, useState } from 'react';
import { missingScopes, TOP_SCOPE } from '../core/spotify/me';
import { messageOf } from '../core/model';
import { connectAgain, signIn as connect } from './connect';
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
 * The native side tests a new sign-in with one Web API call before it saves it, so a setup
 * problem (most often an account missing from the developer app's User Management) shows on the
 * sign-in screen instead of as failures once the library loads.
 */
export function useAccount() {
  const { auth, library } = useLibraryContext();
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
        await connect(auth, library, clientId);
        await check();
      } catch (error) {
        setStatus({ kind: 'signed-out', error: messageOf(error), cause: error });
      } finally {
        setBusy(false);
      }
    },
    [auth, library, check],
  );

  /** Throws when it didn't work, with the current sign-in as it was. The TV signs in through the phone instead. */
  const reconnect = useCallback(async () => {
    await connectAgain(auth, library);
    await check();
  }, [auth, library, check]);

  const signOut = useCallback(async () => {
    await (library ? library.changeAccount(() => auth.signOut()) : auth.signOut());
    setStatus({ kind: 'signed-out' });
  }, [auth, library]);

  return { status, busy, signIn, signOut, reconnect: auth.clientId ? reconnect : undefined, settings: auth.settings,
    openDashboard: auth.openDashboard ? () => auth.openDashboard!() : undefined };
}
