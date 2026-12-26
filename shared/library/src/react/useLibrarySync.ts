import { useCallback, useEffect, useRef, useState } from 'react';
import { messageOf } from '../core/model';
import { TOP_SCOPE } from '../core/spotify/me';
import { shouldSyncOnForeground } from '../core/sync/syncLibrary';
import { useLibraryContext } from './LibraryProvider';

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

  const refresh = useCallback(async () => {
    if (!library) return;
    setSyncing(true);
    setError(undefined);
    try {
      await library.sync();
      await library.mergeRecentPlays();
      lastRef.current = Date.now();
      // In the background, only after a sync that worked. It does nothing until artists are due.
      const signal = session.current?.signal;
      void auth.scopes().catch(() => []).then((scopes: string[]) =>
        library.refreshNewMusic({ canReadTop: scopes.includes(TOP_SCOPE), signal }));
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setSyncing(false);
    }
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
