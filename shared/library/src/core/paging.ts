import type { Page } from './model';

export interface PagerState<T> {
  items: T[];
  loading: boolean;
  /** No more pages. */
  done: boolean;
  /** Several pages in a row had nothing to show; more are left, and the next one waits until it is asked for. */
  paused: boolean;
  error?: unknown;
}

/**
 * Infinite-list state without React: loads a page at a time, never two at once, and can reload while
 * keeping as many rows as were already on screen (so a sync refresh does not jump the scroll position).
 *
 * A page can have nothing to show (nulls, episodes, local files) while more follow. The list then stays
 * open, and whoever shows it asks for the next page, so a list nobody looks at reads no further.
 * `pauseAfter` is for lists with no useful end, such as search: that many such pages in a row pause it.
 */
export function createPager<T>(load: (offset: number) => Promise<Page<T>>, { pauseAfter = Infinity }: { pauseAfter?: number } = {}) {
  const fresh: PagerState<T> = { items: [], loading: false, done: false, paused: false };
  let state = fresh;
  let blank = 0;
  let next: number | null = 0;
  let generation = 0;
  const listeners = new Set<() => void>();
  const set = (patch: Partial<PagerState<T>>) => {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
  };

  async function loadMore() {
    if (state.loading || next === null) return;
    const mine = generation;
    const from = next;
    set({ loading: true, error: undefined, paused: false });
    try {
      const page = await load(from);
      if (mine !== generation) return;
      next = page.next === from ? null : page.next; // a page that points at itself would never end
      blank = page.items.length ? 0 : blank + 1;
      const paused = next !== null && blank >= pauseAfter;
      if (paused) blank = 0;
      set({ items: [...state.items, ...page.items], loading: false, done: next === null, paused });
    } catch (error) {
      if (mine === generation) set({ loading: false, error });
    }
  }

  return {
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    loadMore,
    /** Forget everything and start from the first page (the query or section changed). */
    reset() {
      generation += 1;
      next = 0;
      blank = 0;
      state = fresh;
      listeners.forEach((listener) => listener());
      return loadMore();
    },
    /** Re-read from the start, up to the number of rows already shown. */
    async refresh() {
      const wanted = state.items.length;
      const mine = (generation += 1);
      const items: T[] = [];
      let offset: number | null = 0;
      set({ loading: true, error: undefined });
      try {
        do {
          const page: Page<T> = await load(offset);
          if (mine !== generation) return;
          items.push(...page.items);
          offset = page.next;
        } while (offset !== null && items.length < wanted);
        next = offset;
        blank = 0;
        set({ items, loading: false, done: offset === null, paused: false });
      } catch (error) {
        if (mine === generation) set({ loading: false, error });
      }
    },
  };
}

export type Pager<T> = ReturnType<typeof createPager<T>>;
