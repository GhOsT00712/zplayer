import type { PlaylistSummary } from '@zplayer/library';

/** Music hub pivots, in order. History sits right after songs. */
export const PIVOT = { songs: 0, history: 1, albums: 2, playlists: 3, artists: 4 } as const;

export type RouteName =
  | { kind: 'home' }
  | { kind: 'music'; pivot?: number }
  | { kind: 'search' }
  | { kind: 'new-music' }
  | { kind: 'spotify' }
  | { kind: 'devices' }
  | { kind: 'settings' }
  | { kind: 'diagnostics' }
  | { kind: 'album'; id: string; name: string; artwork?: string }
  | { kind: 'artist'; id: string; name: string; artwork?: string }
  | { kind: 'playlist'; playlist: PlaylistSummary };
