import { describe, expect, it } from 'vitest';
import { homeReleases, type AlbumSummary, type NewRelease, type StoredSong } from '../src/core';
import { dayOf, newMusicView, rankArtists } from '../src/core/library/newMusic';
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

describe('what counts as new', () => {
  const view = (...releases: AlbumSummary[]) =>
    newMusicView({ version: 1, rankedAt: NOW, artists: [{ id: 'x', name: 'x', checkedAt: NOW, releases }] }, NOW);
  const ids = (releases: NewRelease[]) => releases.map((r) => r.album.id);

  it('keeps the last 90 days, newest first, and holds back what is not out yet', () => {
    expect(ids(view(album('b', day(40)), album('old', day(91)), album('a', day(1)), album('soon', day(-2))).releases)).toEqual(['a', 'b']);
  });

  it('counts a month from its first day and never trusts a bare year', () => {
    const { releases } = view(album('month', '2026-12'), album('year', '2026'));
    expect(releases.map((r) => [r.album.id, r.day])).toEqual([['month', '2026-12-01']]);
  });

  it('shows one edition of a release, but keeps an album and its title single apart', () => {
    const { releases } = view(
      album('plain', day(20), { name: 'Tidal Lines' }),
      album('deluxe', day(5), { name: 'Tidal Lines (Deluxe Edition)' }),
      album('single', day(30), { name: 'Tidal Lines', kind: 'single' }),
      album('live', day(6), { name: 'Tidal Lines (Live)' }),
    );
    expect(ids(releases)).toEqual(['deluxe', 'live', 'single']);
  });

  it('says why there is nothing to show', () => {
    const artist = (checkedAt?: number): TrackedArtist => ({ id: 'x', name: 'x', releases: [], checkedAt });
    const status = (patch: object) => newMusicView({ version: 1, rankedAt: NOW, artists: [artist()], ...patch }, NOW).status;
    expect(newMusicView(undefined, NOW).status).toBe('checking');
    expect(status({})).toBe('checking');
    expect(status({ artists: [] })).toBe('no-artists');
    expect(status({ artists: [artist(NOW)] })).toBe('ready');
    expect(status({ pausedUntil: NOW + 1, pauseReason: 'limited' })).toBe('limited');
    expect(status({ pausedUntil: NOW - 1, pauseReason: 'limited' })).toBe('limited'); // until a check starts
  });

  it('home shows at most two releases by one artist', () => {
    const releases = ['a', 'a', 'a', 'b'].map((artistId, i) => ({ artistId, day: day(i), album: album(`${i}`, day(i)) }));
    expect(ids(homeReleases(releases, 9))).toEqual(['0', '1', '3']);
    expect(homeReleases(releases, 1)).toHaveLength(1);
  });
});
