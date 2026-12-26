import { describe, expect, it } from 'vitest';
import { fetchArtistAlbums, fetchReleasesSince } from '../src/core/spotify/artists';
import { FakeSpotify } from './fakeSpotify';

const day = (ago: number) => new Date(Date.UTC(2026, 11, 26) - ago * 86_400_000).toISOString().slice(0, 10);

describe("reading an artist's releases", () => {
  const pages = (spotify: FakeSpotify) => spotify.calls.length;
  const many = (n: number, date: (i: number) => string) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, name: `r${i}`, date: date(i) }));

  it('asks for albums and singles apart and stops after one page each when they run newest first', async () => {
    const spotify = new FakeSpotify();
    spotify.releases.set('x', many(40, (i) => day(i * 30)));
    expect((await fetchReleasesSince(spotify, 'x', day(90))).map((r) => r.id)).toEqual(['r0', 'r1', 'r2', 'r3']);
    expect(spotify.calls).toEqual([
      'GET /artists/x/albums?include_groups=album&limit=10&offset=0',
      'GET /artists/x/albums?include_groups=single&limit=10&offset=0',
    ]);
  });

  it('reads on when the page is not in date order, up to three pages', async () => {
    const spotify = new FakeSpotify();
    spotify.releases.set('x', [...many(15, (i) => `${2000 + i}-01-01`), { id: 'new', name: 'new', date: day(3) }]);
    expect((await fetchReleasesSince(spotify, 'x', day(90))).map((r) => r.id)).toEqual(['new']);
    expect(pages(spotify)).toBe(3); // two of albums, one of singles
    spotify.calls = [];
    spotify.releases.set('x', many(100, (i) => `${1900 + i}-01-01`));
    await fetchReleasesSince(spotify, 'x', day(90));
    expect(pages(spotify)).toBe(4);
  });

  it('an album without a date does not count as reaching past the window', async () => {
    const spotify = new FakeSpotify();
    spotify.releases.set('x', [...many(9, () => day(1)), { id: 'undated', name: 'undated', date: '0000' }, { id: 'next', name: 'next', date: day(2) }]);
    expect((await fetchReleasesSince(spotify, 'x', day(90))).map((r) => r.id)).toContain('next');
  });

  it('leaves out releases credited to someone else', async () => {
    const spotify = new FakeSpotify();
    spotify.releases.set('x', [{ id: 'guest', name: 'guest', date: day(1), by: 'other' }]);
    expect(await fetchReleasesSince(spotify, 'x', day(90))).toEqual([]);
  });
});

describe("paging an artist's albums", () => {
  it('reads one group, ten at a time, and says where the next page starts', async () => {
    const spotify = new FakeSpotify();
    spotify.releases.set('x', [
      ...Array.from({ length: 12 }, (_, i) => ({ id: `a${i}`, name: `a${i}`, date: day(i) })),
      { id: 's0', name: 's0', date: day(0), group: 'single' as const },
    ]);
    const first = await fetchArtistAlbums(spotify, 'x', 'album');
    expect([first.items.length, first.next]).toEqual([10, 10]);
    expect(first.items[0]).toMatchObject({ id: 'a0', kind: 'album', releaseDate: day(0), releasePrecision: 'day' });
    const second = await fetchArtistAlbums(spotify, 'x', 'album', 10);
    expect([second.items.map((a) => a.id), second.next]).toEqual([['a10', 'a11'], null]);
    expect((await fetchArtistAlbums(spotify, 'x', 'single')).items.map((a) => a.id)).toEqual(['s0']);
  });
});
