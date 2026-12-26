/** The data model shared by both apps. Plain data only: no wording shown to users. */

export interface ArtistRef { id: string; name: string }
export interface AlbumRef { id: string; name: string; artwork?: string }

export interface Song {
  id: string;
  uri: string;
  title: string;
  artists: ArtistRef[];
  album: AlbumRef;
  durationMs: number;
  /** Position on the album, used to order an album page. */
  trackNumber?: number;
  discNumber?: number;
}

/** A song as stored in the local index. */
export interface StoredSong extends Song {
  /** When it was liked, in ms since epoch; null when it is only in a playlist. */
  likedAt: number | null;
  /** Playlists (that we could read) that contain it. */
  playlistIds: string[];
  /** Newest-first ordering key: liked time, else the time it was first indexed. */
  sortKey: number;
}

/** A song as listed in the app, with the heart state. */
export interface LibrarySong extends Song { liked: boolean }

/** A song on an album page: the full album, with the user's own songs marked. */
export interface AlbumSong extends LibrarySong { inLibrary: boolean }

export interface Album {
  id: string;
  name: string;
  artwork?: string;
  artists: ArtistRef[];
  /** Number of the user's songs on it. */
  songCount: number;
}

/** An album as Spotify lists it (an artist's releases, search results): not tied to the user's songs. */
export interface AlbumSummary {
  id: string;
  name: string;
  artwork?: string;
  artists: ArtistRef[];
  kind?: 'album' | 'single' | 'compilation';
  /** As precise as Spotify knows it: YYYY, YYYY-MM or YYYY-MM-DD. */
  releaseDate?: string;
  releasePrecision?: 'year' | 'month' | 'day';
}

export interface Artist {
  id: string;
  name: string;
  songCount: number;
}

/** An artist as Spotify lists it, in the library or not. */
export interface ArtistSummary extends ArtistRef { artwork?: string }

/** Any playlist on Spotify: your own, or one found in search. */
export interface PlaylistSummary {
  id: string;
  title: string;
  owner?: string;
  snapshotId?: string;
  total?: number;
  artwork?: string;
  uri: string;
}

/** A playlist from your Spotify library. */
export interface Playlist extends PlaylistSummary {
  /** Created by the user or collaborative: sync reads its songs and the library lists it. */
  readable: boolean;
  total: number;
}

export interface HistoryEntry {
  /** Auto-increment key, higher is newer. */
  seq?: number;
  playedAt: number;
  song: Song;
}

/** A recent release by one of the user's artists. */
export interface NewRelease {
  album: AlbumSummary;
  /** The day it counts from, YYYY-MM-DD. */
  day: string;
  /** Which of the user's artists it was found under. */
  artistId: string;
}

/**
 * checking: nothing to show yet. ready: checked (the list may be empty). no-artists: the library is
 * empty. limited: Spotify asked us to wait. failed: Spotify couldn't be reached.
 */
export type NewMusicStatus = 'checking' | 'ready' | 'no-artists' | 'limited' | 'failed';
export interface NewMusic { status: NewMusicStatus; releases: NewRelease[] }

export interface Device {
  id: string | null;
  name: string;
  type: string;
  active: boolean;
  restricted: boolean;
}

export interface Page<T> {
  items: T[];
  /** Offset or cursor for the next page; null at the end. */
  next: number | null;
}

export interface Account { id: string; name: string }

/** Error shape from the Rust side (`Failure`). */
export interface Failure {
  status?: number | null;
  message: string;
  endpoint?: string | null;
  reauthenticate?: boolean;
  /** Spotify's own reason code, for example QUOTA_EXCEEDED. */
  reason?: string | null;
}

export function messageOf(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object' && 'message' in error) return String((error as { message: unknown }).message);
  return 'Unexpected error';
}
