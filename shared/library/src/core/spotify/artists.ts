import type { AlbumSummary, ArtistRef, Page } from '../model';
import type { Transport } from '../transport';
import { mapAlbumSummary, nextOffset, type RawAlbum, type RawArtist, type RawPage } from './mappers';

export type TopRange = 'short_term' | 'medium_term';

/** The artists they play most, best first. Needs the user-top-read scope. */
export async function fetchTopArtists(transport: Transport, range: TopRange): Promise<ArtistRef[]> {
  const page = await transport.call<RawPage<RawArtist | null>>(`/me/top/artists?limit=50&time_range=${range}`);
  return page.items.flatMap((artist) => (artist?.id ? [{ id: artist.id, name: artist.name }] : []));
}

/** Spotify allows 10 per request. */
const RELEASE_PAGE = 10;
/** Most pages read per group for one artist, so a huge catalogue can't use up the quota. */
const MAX_PAGES = 3;

/** One page of an artist's own albums or singles, in Spotify's order (which it does not document). */
export async function fetchArtistAlbums(
  transport: Transport, artistId: string, group: 'album' | 'single', offset = 0,
): Promise<Page<AlbumSummary>> {
  const page = await transport.call<RawPage<RawAlbum | null>>(
    `/artists/${encodeURIComponent(artistId)}/albums?include_groups=${group}&limit=${RELEASE_PAGE}&offset=${offset}`,
  );
  return {
    items: page.items.flatMap((raw) => (raw?.id ? [mapAlbumSummary({ ...raw, id: raw.id })] : [])),
    next: nextOffset(page, offset),
  };
}

/** Fills a partial date with its first day: "2026-12" is 2026-12-01 and "1975" is 1975-01-01. */
export const padDate = (date = '') => `${date}-01-01`.slice(0, 10);

/**
 * An artist's own albums and singles released on or after `since` (YYYY-MM-DD).
 *
 * Spotify documents no order for this list, so nothing assumes one: reading stops early only when the
 * page it just returned runs newest to oldest and already reaches past `since`. Albums and singles are
 * asked for separately because one mixed list would put them in two runs.
 */
export async function fetchReleasesSince(transport: Transport, artistId: string, since: string): Promise<AlbumSummary[]> {
  const found: AlbumSummary[] = [];
  for (const group of ['album', 'single'] as const) {
    let offset: number | null = 0;
    for (let read = 0; offset !== null && read < MAX_PAGES; read += 1) {
      const { items, next }: Page<AlbumSummary> = await fetchArtistAlbums(transport, artistId, group, offset);
      const dated = items.filter((album) => album.releaseDate);
      found.push(...dated.filter((album) => padDate(album.releaseDate) >= since && album.artists.some((artist) => artist.id === artistId)));
      const dates = dated.map((album) => padDate(album.releaseDate));
      const newestFirst = dates.every((date, i) => i === 0 || date <= dates[i - 1]!);
      if (dates.length && newestFirst && dates[dates.length - 1]! < since) break;
      offset = next;
    }
  }
  return found;
}
