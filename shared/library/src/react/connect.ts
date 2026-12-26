import type { Failure } from '../core/model';
import type { Transport } from '../core/transport';
import type { AuthPort } from './LibraryProvider';

/** The sign-in went through but Spotify refuses the account, so it was undone. */
export class RefusedError extends Error {
  constructor(readonly reason: unknown) { super('Spotify refused this account.'); }
}

/**
 * Signs in and tests the result with one call. When `auth.signIn` itself fails (cancelled, timed out)
 * the saved sign-in is untouched and the error passes through as it is.
 */
export async function connect(auth: AuthPort, transport: Transport, clientId: string): Promise<void> {
  await auth.signIn(clientId);
  try {
    await transport.call('/me');
  } catch (error) {
    // Spotify refuses accounts the developer app doesn't list: undo the sign-in and say why.
    // Anything else (a dropped connection) doesn't mean the setup is wrong, so carry on.
    if ((error as Partial<Failure> | undefined)?.status !== 403) return;
    await auth.signOut().catch(() => {});
    throw new RefusedError(error);
  }
}
