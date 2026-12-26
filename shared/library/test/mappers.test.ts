import { describe, expect, it } from 'vitest';
import { mapAlbumSummary } from '../src/core';

const album = (id: string): Parameters<typeof mapAlbumSummary>[0] => ({
  id, name: id, album_type: 'album', release_date: '2026-12-18', release_date_precision: 'day',
  images: [{ url: `img-${id}`, width: 300 }], artists: [{ id: 'ar-Bob', name: 'Bob' }],
});

describe('mapAlbumSummary', () => {
  it('keeps the kind and the release date with its precision', () => {
    expect(mapAlbumSummary(album('a'))).toEqual({
      id: 'a', name: 'a', artwork: 'img-a', artists: [{ id: 'ar-Bob', name: 'Bob' }],
      kind: 'album', releaseDate: '2026-12-18', releasePrecision: 'day',
    });
  });

  it('leaves out what Spotify does not know', () => {
    const bare = mapAlbumSummary({ id: 'a', name: 'a', release_date: '0000', release_date_precision: 'year' });
    expect(bare).toMatchObject({ id: 'a', artists: [] });
    expect([bare.kind, bare.releaseDate, bare.releasePrecision, bare.artwork]).toEqual([undefined, undefined, undefined, undefined]);
  });
});
