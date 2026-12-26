import { useCallback, useEffect, useRef, useState } from 'react';
import { messageOf } from '../core/model';
import { TOP_SCOPE } from '../core/spotify/me';
import type { Library } from '../core/library';
import { AccountChanged } from '../core/sync/accountGuard';
import { shouldSyncOnForeground } from '../core/sync/syncLibrary';
import { useLibraryContext, type AuthPort } from './LibraryProvider';

/** One sync, then the new-music check in the background: only after a sync that worked, and not once signed out. */
export async function syncAndCheck(library: Library, auth: AuthPort, signal?: AbortSignal): Promise<void> {
  await library.sync();
  await library.mergeRecentPlays();
  void library.refreshSpotifyPlaylists();
  // It does nothing until artists are due.
  void auth.scopes().catch(() => []).then((scopes: string[]) =>
    library.refreshNewMusic({ canReadTop: scopes.includes(TOP_SCOPE), signal }));
}

/**
 * Syncs when signed in, at app start, when the app returns to the foreground (at most every 10
 * minutes) and on `refresh` (the settings button). Sections fill in as pages arrive. A sync that
 * worked also starts the new-music check, which has nothing to do most of the time.
 */
export function useLibrarySync(signedIn: boolean) {
  const { library, auth } = useLibraryContext();
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string>();
  const lastRef = useRef<number | undefined>(undefined);
  const session = useRef<AbortController | undefined>(undefined);

  // Declared before the effect that syncs, so the session exists when the first sync ends.
  useEffect(() => {
    if (!signedIn) return;
    const mine = (session.current = new AbortController());
    return () => mine.abort();
  }, [signedIn, library]);

  const latest = useRef(0);
  const refresh = useCallback(async () => {
    if (!library) return;
    const mine = (latest.current += 1);
    setSyncing(true);
    setError(undefined);
    let failed: string | undefined;
    try {
      await syncAndCheck(library, auth, session.current?.signal);
      lastRef.current = Date.now();
    } catch (failure) {
      // stopped for a new sign-in, which syncs for itself
      if (!(failure instanceof AccountChanged)) failed = messageOf(failure);
    }
    if (mine !== latest.current) return; // a newer sync has taken over
    setError(failed);
    setSyncing(false);
  }, [library, auth]);

  useEffect(() => {
    if (signedIn && library) void refresh();
  }, [signedIn, library, refresh]);

  useEffect(() => {
    if (!signedIn) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible' && shouldSyncOnForeground(lastRef.current)) void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [signedIn, refresh]);

  return { syncing, error, refresh };
}
