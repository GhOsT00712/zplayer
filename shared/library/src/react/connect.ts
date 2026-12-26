import type { Library } from '../core/library';
import type { AuthPort } from './LibraryProvider';

type Guard = Pick<Library, 'changeAccount'> | null;

/** Signs in without letting a running sync save one account's songs in the other's library. */
export const signIn = (auth: AuthPort, library: Guard, clientId: string): Promise<void> =>
  library ? library.changeAccount(() => auth.signIn(clientId)) : auth.signIn(clientId);

/**
 * Signs in again to grant newer permissions, without signing out first. The saved sign-in is replaced
 * only once Spotify has accepted the new one, so cancelling or being refused leaves it working.
 */
export async function connectAgain(auth: AuthPort, library: Guard): Promise<void> {
  const clientId = await auth.clientId?.();
  if (!clientId) throw new Error('Sign out, then connect again.');
  await signIn(auth, library, clientId);
}
