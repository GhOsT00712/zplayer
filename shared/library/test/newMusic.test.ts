import { describe, expect, it } from 'vitest';
import { homeReleases, type AlbumSummary, type NewRelease, type StoredSong } from '../src/core';
import { dayOf, newMusicView, pickGenres, rankArtists } from '../src/core/library/newMusic';
import type { TrackedArtist } from '../src/core/store/newMusic';

const NOW = new Date(2026, 11, 26, 12).getTime();
const DAY = 86_400_000;
const day = (ago: number) => dayOf(NOW - ago * DAY);
const album = (id: string, releaseDate: string, extra: Partial<AlbumSummary> = {}): AlbumSummary =>
  ({ id, name: id, artists: [{ id: 'x', name: 'x' }], kind: 'album', releaseDate, ...extra });

describe('ranking artists', () => {
  const stored = (id: string, artists: string[], likedAt: number | null): StoredSong => ({
    id, uri: id, title: id, artists: artists.map((a) => ({ id: a, name: a })), album: { id: 'a', name: 'a' },
    durationMs: 1, likedAt, playlistIds: [], sortKey: 0,
  });
  const names = (rows: { id: string }[]) => rows.map((r) => r.id);

  it('puts recent plays and likes over old ones, lead artists over guests, and playlist-only songs last', () => {
    const songs = [stored('1', ['old', 'guest'], NOW - 900 * DAY), stored('2', ['fresh'], NOW - DAY), stored('3', ['listed'], null)];
    const history = [{ playedAt: NOW - DAY, song: stored('4', ['played'], null) }];
    expect(names(rankArtists({ songs, history, now: NOW }))).toEqual(['played', 'fresh', 'old', 'listed', 'guest']);
  });

  it("adds Spotify's top artists, even ones not in the library, and skips artists without an id", () => {
    const top = { recent: [{ id: 'elsewhere', name: 'Elsewhere' }], months: [] };
    const songs = [stored('1', ['mine'], NOW), stored('2', ['name:Someone'], NOW)];
    expect(names(rankArtists({ songs, history: [], top, now: NOW }))).toEqual(['elsewhere', 'mine']);
  });

  it('keeps 50', () => {
    const songs = Array.from({ length: 80 }, (_, i) => stored(`${i}`, [`a${i}`], NOW));
    expect(rankArtists({ songs, history: [], now: NOW })).toHaveLength(50);
  });
});

describe('finding genres', () => {
  const refs = (...ids: string[]) => ids.map((id) => ({ id, name: id }));
  const scan = [
    { genre: 'pop', artists: refs('p1', 'mine', 'p2') },
    { genre: 'metal', artists: refs('m1', 'm2') },
    { genre: 'folk', artists: refs('f1', 'mine', 'loved', 'p1') },
  ];

  it('takes the ones whose artists you listen to most, and artists in them you do not know', () => {
    expect(pickGenres(scan, [{ id: 'loved', score: 5 }, { id: 'mine', score: 2 }], refs('loved', 'mine'))).toEqual({
      genres: ['folk', 'pop'], artists: refs('f1', 'p1', 'p2'),
    });
  });

  it("counts Spotify's top artists who are not in the library, and finds nothing when nobody matches", () => {
    expect(pickGenres(scan, [], refs('m1')).genres).toEqual(['metal']);
    expect(pickGenres(scan, [{ id: 'other', score: 9 }], refs('other'))).toEqual({ genres: [], artists: [] });
  });
});

describe('what counts as new', () => {
  const artist = (id: string, releases: AlbumSummary[] = [], checkedAt?: number): TrackedArtist => ({ id, name: id, releases, checkedAt });
  const view = (...releases: AlbumSummary[]) => newMusicView({ version: 1, rankedAt: NOW, artists: [artist('x', releases, NOW)] }, NOW);
  const single = (id: string, date: string, trackCount = 1) => album(id, date, { kind: 'single', trackCount });
  const ids = (releases: NewRelease[]) => releases.map((r) => r.album.id);

  it('keeps the last seven days, newest first, and holds back what is not out yet', () => {
    const music = view(album('b', day(7)), album('old', day(8)), album('a', day(1)), album('soon', day(-2)));
    expect(ids(music.albums)).toEqual(['a', 'b']);
  });

  it('never trusts a bare month or year', () => {
    expect(view(album('month', dayOf(NOW).slice(0, 7)), album('year', '2026')).albums).toEqual([]);
  });

  it('shows singles as songs, and albums and EPs as albums', () => {
    const music = view(single('song', day(1)), single('ep', day(1), 5), album('album', day(2)));
    expect([ids(music.songs), ids(music.albums)]).toEqual([['song'], ['ep', 'album']]);
  });

  it('shows one edition of a release, but keeps an album and its title single apart', () => {
    const music = view(
      album('plain', day(6), { name: 'Tidal Lines' }),
      album('deluxe', day(3), { name: 'Tidal Lines (Deluxe Edition)' }),
      { ...single('single', day(5)), name: 'Tidal Lines' },
      album('live', day(4), { name: 'Tidal Lines (Live)' }),
    );
    expect([ids(music.albums), ids(music.songs)]).toEqual([['deluxe', 'live'], ['single']]);
  });

  it('shows five of each, two by one artist, and your artists before others in your genres', () => {
    const by = (id: string, ago: number) => artist(id, [1, 2, 3].map((i) => album(`${id}${i}`, day(ago), { artists: [{ id, name: id }] })), NOW);
    const music = newMusicView({ version: 1, artists: [by('a', 5), by('b', 6)], genreArtists: [by('g', 1)], genres: ['folk'] }, NOW);
    expect(ids(music.albums)).toEqual(['a1', 'a2', 'b1', 'b2', 'g1']);
    expect(music.genres).toEqual(['folk']);
  });

  it('says why there is nothing to show', () => {
    const status = (patch: object) => newMusicView({ version: 1, rankedAt: NOW, artists: [artist('x', [], NOW)], ...patch }, NOW).status;
    expect(newMusicView(undefined, NOW).status).toBe('checking');
    expect(status({})).toBe('checking'); // genres are still to come
    expect(status({ artists: [] })).toBe('no-artists');
    expect(status({ genres: ['folk'], genreArtists: [artist('g')] })).toBe('checking');
    expect(status({ genres: ['folk'], genreArtists: [artist('g', [], NOW)] })).toBe('ready');
    expect(status({ pausedUntil: NOW + 1, pauseReason: 'limited' })).toBe('limited');
    expect(status({ pausedUntil: NOW - 1, pauseReason: 'limited' })).toBe('limited'); // until a check starts
  });

  it('home shows two songs above two albums, and fills up when there are fewer of one', () => {
    const some = (kind: string, count: number) => Array.from({ length: count }, (_, i) =>
      ({ artistId: 'x', day: day(1), song: kind === 's', album: album(`${kind}${i}`, day(1)) }));
    const home = (songs: number, albums: number) => ids(homeReleases({ songs: some('s', songs), albums: some('a', albums) })).join(' ');
    expect(home(5, 5)).toBe('s0 a0 s1 a1');
    expect(home(5, 1)).toBe('s0 s1 s2 a0');
    expect(home(0, 5)).toBe('a0 a1 a2 a3');
    expect(home(1, 5)).toBe('s0 a0 a1 a2');
    expect(home(1, 1)).toBe('s0 a0');
    expect(home(0, 0)).toBe('');
  });
});
