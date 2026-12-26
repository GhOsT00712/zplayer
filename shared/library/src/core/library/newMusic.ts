import type { AlbumSummary, ArtistRef, HistoryEntry, NewMusic, NewRelease, StoredSong } from '../model';
import { sortName } from '../store/albums';
import type { GenreArtists, NewMusicState } from '../store/newMusic';

const DAY_MS = 86_400_000;
/** How far back a release still counts as new. */
export const NEW_FOR_DAYS = 7;
/** How many artists are looked at. */
export const TRACKED_ARTISTS = 50;
/** How many genres count as the user's, and how many artists new to them are looked at in those. */
const GENRES_KEPT = 3;
export const GENRE_ARTISTS = 30;
/** How many of each kind new music shows. */
export const NEW_SHOWN = 5;

/**
 * Spotify no longer says which genres an artist has, but it can still search artists by genre. So each of
 * these is searched for its artists, and the ones the user already listens to show which genres are theirs.
 */
export const GENRES = [
  'pop', 'indie pop', 'dance pop', 'rock', 'alternative rock', 'indie rock', 'metal', 'punk', 'hip hop', 'r&b', 'soul', 'jazz',
  'classical', 'electronic', 'house', 'techno', 'ambient', 'lo-fi', 'folk', 'singer-songwriter', 'country', 'latin', 'reggaeton',
  'afrobeats', 'k-pop', 'j-pop', 'bollywood', 'punjabi pop', 'tamil pop',
];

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
 * Everyone the user listens to with a score, best first. Logarithms keep one artist with 300 liked songs from burying
 * someone they started playing last week.
 */
export function scoreArtists({ songs, history, top, now }: RankInput): (ArtistRef & { score: number })[] {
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
    .map((r) => ({ id: r.id, name: r.name, score: score(r) }))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}

/** The artists to look at, best first. */
export const rankArtists = (input: RankInput): ArtistRef[] =>
  scoreArtists(input).slice(0, TRACKED_ARTISTS).map(({ id, name }) => ({ id, name }));

/** One from each list in turn, each id once. */
export function takeTurns<T extends { id: string }>(lists: T[][]): T[] {
  const taken = new Map<string, T>();
  for (let i = 0; i < Math.max(0, ...lists.map((list) => list.length)); i += 1) {
    for (const list of lists) {
      const item = list[i];
      if (item && !taken.has(item.id)) taken.set(item.id, item);
    }
  }
  return [...taken.values()];
}

/** The genres whose artists the user listens to most, and artists in them who are not in `tracked`. */
export function pickGenres(scan: GenreArtists[], scored: { id: string; score: number }[], tracked: ArtistRef[]) {
  const scores = new Map(scored.map(({ id, score }) => [id, score]));
  // Spotify's top artists can be missing from the library, and so have no score
  for (const { id } of tracked) if (!scores.has(id)) scores.set(id, 1);
  const best = scan
    .map((entry) => ({ ...entry, score: entry.artists.reduce((sum, { id }) => sum + (scores.get(id) ?? 0), 0) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, GENRES_KEPT);
  const own = new Set(tracked.map(({ id }) => id));
  const artists = takeTurns(best.map((entry) => entry.artists.filter(({ id }) => !own.has(id)))).slice(0, GENRE_ARTISTS);
  return { genres: best.map(({ genre }) => genre), artists };
}

const EDITION = /\s*[([][^)\]]*\b(deluxe|expanded|anniversary|bonus|special edition|clean|explicit|remaster(ed)?)\b[^)\]]*[)\]]/gi;

/** The same release in another edition gives the same key. An album and its title single do not. */
const releaseKey = ({ album }: NewRelease) =>
  [album.artists[0]?.id, album.kind, sortName(album.name.replace(EDITION, '')).trim() || sortName(album.name)].join('|');

/** Spotify files both under "single": up to three tracks is a song, more is an EP. */
const isSingle = ({ kind, trackCount = 1 }: AlbumSummary) => kind === 'single' && trackCount <= 3;

/** The first few, with at most two by one artist so a busy one doesn't fill the list. */
function pick(releases: NewRelease[]): NewRelease[] {
  const shown = new Map<string, number>();
  return releases.filter(({ artistId }) => {
    const count = (shown.get(artistId) ?? 0) + 1;
    shown.set(artistId, count);
    return count <= 2;
  }).slice(0, NEW_SHOWN);
}

/** What to show now: out in the last week, one edition of each, the user's own artists first, then newest first. */
export function newMusicView(state: NewMusicState | undefined, now: number): NewMusic {
  const artists = state?.artists ?? [];
  const own = new Set(artists.map(({ id }) => id));
  const since = newSince(now);
  const today = dayOf(now);
  const best = new Map<string, NewRelease>();
  for (const artist of [...artists, ...(state?.genreArtists ?? [])]) {
    for (const album of artist.releases) {
      const day = album.releaseDate ?? '';
      // a month or a year can't show that something came out last week
      if (day.length < 10 || day < since || day > today) continue;
      const release = { album, day, artistId: artist.id, song: isSingle(album) };
      const key = releaseKey(release);
      const held = best.get(key);
      // the later edition usually has everything the first one had
      if (!held || day > held.day || (day === held.day && album.name.length < held.album.name.length)) best.set(key, release);
    }
  }
  // Map keeps the artist ranking, and sort is stable, so it settles releases from the same day
  const releases = [...best.values()].sort((a, b) =>
    Number(own.has(b.artistId)) - Number(own.has(a.artistId)) || b.day.localeCompare(a.day));
  const status = releases.length ? 'ready'
    : state?.rankedAt !== undefined && !artists.length ? 'no-artists'
    : state?.genres && [...artists, ...(state.genreArtists ?? [])].every(({ checkedAt }) => checkedAt !== undefined) ? 'ready'
    : state?.pauseReason ?? 'checking';
  return {
    status, genres: state?.genres ?? [],
    songs: pick(releases.filter(({ song }) => song)),
    albums: pick(releases.filter(({ song }) => !song)),
  };
}

/** The four tiles on home: two songs and two albums, or more of one when the other falls short. */
export function homeReleases({ songs, albums }: Pick<NewMusic, 'songs' | 'albums'>): NewRelease[] {
  const top = songs.slice(0, Math.max(2, 4 - albums.length));
  const bottom = albums.slice(0, 4 - top.length);
  // tiles fill column by column, so taking turns puts songs above albums
  if (top.length === bottom.length) return top.flatMap((song, i) => [song, bottom[i]!]);
  return [...top, ...bottom];
}
