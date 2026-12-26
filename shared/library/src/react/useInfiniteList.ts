import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPager } from '../core/paging';
import type { Page } from '../core/model';

export interface InfiniteList<T> {
  items: T[];
  loading: boolean;
  done: boolean;
  /** Several pages in a row had nothing to show. `retry` looks further. */
  paused: boolean;
  error?: unknown;
  /**
   * Put this ref on an element after the last row, or on the page while there are no rows yet; the next page
   * loads when it nears the screen. Nothing else loads more, so a list that is not on screen asks for nothing.
   */
  sentinelRef: (node: Element | null) => void;
  /** Re-read from the start, keeping the rows already shown. */
  refresh: () => void;
  /** Try the failed page again, or look further when paused. */
  retry: () => void;
}

/**
 * Shared infinite scrolling. Each app decides where the sentinel sits and how loading looks.
 * `deps` restart the list (a new query or section); `reloadOn` re-reads it quietly (sync progress).
 */
export function useInfiniteList<T>(
  load: (offset: number) => Promise<Page<T>>,
  deps: readonly unknown[],
  reloadOn?: (listener: () => void) => () => void,
  enabled = true,
  pauseAfter?: number,
): InfiniteList<T> {
  const [pager, setPager] = useState(() => createPager<T>(load));

  useEffect(() => {
    // each pager keeps the load it was made with: one left over from an older query must not ask for the new one
    const next = createPager<T>(load, { pauseAfter });
    setPager(next);
    if (enabled) void next.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, enabled]);

  useEffect(() => {
    if (!reloadOn || !enabled) return;
    return reloadOn(() => void pager.refresh());
  }, [pager, reloadOn, enabled]);

  const state = useSyncExternalStore(pager.subscribe, pager.get);

  const node = useRef<Element | null>(null);
  const observer = useRef<IntersectionObserver | null>(null);
  const attach = useCallback(() => {
    observer.current?.disconnect();
    observer.current = null;
    if (!enabled || !node.current || typeof IntersectionObserver === 'undefined') return;
    observer.current = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void pager.loadMore();
      },
      { rootMargin: '400px' },
    );
    observer.current.observe(node.current);
  }, [pager, enabled]);
  const sentinelRef = useCallback(
    (element: Element | null) => {
      node.current = element;
      attach();
    },
    [attach],
  );

  // An observer only reports changes, so a sentinel that is still on screen after a page arrived
  // (a short list on a tall screen) needs a fresh observer to ask for the next page.
  useEffect(() => {
    if (!state.loading && !state.done && !state.error && !state.paused) attach();
  }, [state.items.length, state.loading, state.done, state.error, state.paused, attach]);

  useEffect(() => () => observer.current?.disconnect(), []);

  return {
    items: state.items,
    loading: state.loading,
    done: state.done,
    paused: state.paused,
    error: state.error,
    sentinelRef,
    refresh: () => void pager.refresh(),
    retry: () => void pager.loadMore(),
  };
}
