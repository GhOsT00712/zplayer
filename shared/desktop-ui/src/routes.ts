import type { PlaylistSummary } from '@zplayer/library';

/** Music hub pivots, in the order of every app's menu. History sits right after songs. */
export const PIVOT = { songs: 0, history: 1, albums: 2, playlists: 3, artists: 4 } as const;

export type RouteName =
  | { kind: 'home' }
  | { kind: 'music'; pivot?: number }
  | { kind: 'search' }
  | { kind: 'new-music' }
  | { kind: 'spotify' }
  | { kind: 'settings' }
  | { kind: 'diagnostics' }
  | { kind: 'album'; id: string; name: string; artwork?: string }
  | { kind: 'artist'; id: string; name: string; artwork?: string }
  | { kind: 'playlist'; playlist: PlaylistSummary };

/** Runs one task at a time; its failure shows as a short notice. */
export type Action = (task: () => Promise<unknown>) => void;
