import type { ArtistRef, HistoryEntry, NewMusic, NewRelease, StoredSong } from '../model';
import { padDate } from '../spotify/artists';
import { sortName } from '../store/albums';
import type { NewMusicState } from '../store/newMusic';

const DAY_MS = 86_400_000;
/** How far back a release still counts as new. */
export const NEW_FOR_DAYS = 90;
/** How many artists are looked at. */
export const TRACKED_ARTISTS = 50;

/** The local calendar day, YYYY-MM-DD. */
export function dayOf(ms: number): string {
  const date = new Date(ms);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
}
export const newSince = (now: number) => dayOf(now - NEW_FOR_DAYS * DAY_MS);

/** 1 today, a half after `halfLifeDays`, a quarter after twice that. */
const fade = (ageMs: number, halfLifeDays: number) => 2 ** (-Math.max(0, ageMs) / (halfLifeDays * DAY_MS));

export interface RankInput {
  songs: StoredSong[];
  history: HistoryEntry[];
  /** Spotify's top artists, best first. Empty lists without the scope. */
  top?: { recent: ArtistRef[]; months: ArtistRef[] };
  now: number;
}

/**
 * The artists to look at, best first. Logarithms keep one artist with 300 liked songs from burying
 * someone they started playing last week.
 */
export function rankArtists({ songs, history, top, now }: RankInput): ArtistRef[] {
  const rows = new Map<string, ArtistRef & { liked: number; listed: number; played: number; top: number }>();
  const row = ({ id, name }: ArtistRef) => {
    const known = rows.get(id) ?? { id, name, liked: 0, listed: 0, played: 0, top: 0 };
    rows.set(id, known);
    return known;
  };
  const credit = (artists: ArtistRef[], add: (artist: ReturnType<typeof row>, share: number) => void) =>
    artists.forEach((artist, i) => {
      // the Spotify app on Android gives names without ids, stored as "name:..."
      if (artist.id && !artist.id.startsWith('name:')) add(row(artist), i === 0 ? 1 : 0.4);
    });
  for (const song of songs) {
    const { likedAt } = song;
    if (likedAt === null) credit(song.artists, (artist, share) => { artist.listed += share; });
    else credit(song.artists, (artist, share) => { artist.liked += share * (0.5 + 0.5 * fade(now - likedAt, 180)); });
  }
  for (const { playedAt, song } of history) {
    credit(song.artists, (artist, share) => { artist.played += share * fade(now - playedAt, 30); });
  }
  top?.recent.forEach((artist, i) => { row(artist).top += 3 * (1 - i / 50); });
  top?.months.forEach((artist, i) => { row(artist).top += 2 * (1 - i / 50); });

  const score = (r: { liked: number; listed: number; played: number; top: number }) =>
    2 * Math.log1p(r.liked) + Math.log1p(r.listed) + 3 * Math.log1p(r.played) + r.top;
  return [...rows.values()]
    .sort((a, b) => score(b) - score(a) || a.id.localeCompare(b.id))
    .slice(0, TRACKED_ARTISTS)
    .map(({ id, name }) => ({ id, name }));
}

const EDITION = /\s*[([][^)\]]*\b(deluxe|expanded|anniversary|bonus|special edition|clean|explicit|remaster(ed)?)\b[^)\]]*[)\]]/gi;

/** The same release in another edition gives the same key. An album and its title single do not. */
const releaseKey = ({ album }: NewRelease) =>
  [album.artists[0]?.id, album.kind, sortName(album.name.replace(EDITION, '')).trim() || sortName(album.name)].join('|');

/** What to show now: recent, already out, one edition of each, newest first. */
export function newMusicView(state: NewMusicState | undefined, now: number): NewMusic {
  const artists = state?.artists ?? [];
  const since = newSince(now);
  const today = dayOf(now);
  const best = new Map<string, NewRelease>();
  for (const artist of artists) {
    for (const album of artist.releases) {
      // a date that is only a year can't show that something is new
      if (!album.releaseDate || album.releaseDate.length < 7) continue;
      const release = { album, day: padDate(album.releaseDate), artistId: artist.id };
      if (release.day < since || release.day > today) continue;
      const key = releaseKey(release);
      const held = best.get(key);
      // the later edition usually has everything the first one had
      if (!held || release.day > held.day || (release.day === held.day && album.name.length < held.album.name.length)) best.set(key, release);
    }
  }
  // Map keeps the artist ranking, and sort is stable, so it settles releases from the same day
  const releases = [...best.values()].sort((a, b) => b.day.localeCompare(a.day));
  const status = releases.length ? 'ready'
    : state?.rankedAt !== undefined && !artists.length ? 'no-artists'
    : artists.length && artists.every((artist) => artist.checkedAt !== undefined) ? 'ready'
    : state?.pausedUntil !== undefined && state.pausedUntil > now ? state.pauseReason ?? 'failed'
    : 'checking';
  return { status, releases };
}

/** The first few for home, with at most two by one artist so a busy one doesn't fill it. */
export function homeReleases(releases: NewRelease[], limit: number): NewRelease[] {
  const shown = new Map<string, number>();
  return releases.filter(({ artistId }) => {
    const count = (shown.get(artistId) ?? 0) + 1;
    shown.set(artistId, count);
    return count <= 2;
  }).slice(0, limit);
}
