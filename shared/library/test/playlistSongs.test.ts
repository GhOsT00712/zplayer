import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { clearLibrary, createLibrary, mapSong, openLibraryDb, type Library } from '../src/core';
import { FakeSpotify } from './fakeSpotify';

const RADAR = '37i9dQZEVXcReleaseRada';
const songs = (ids: string) => [...ids].map((id) => mapSong({ id, uri: `spotify:track:${id}`, name: id, duration_ms: 1 }));

const seen = (ids: string, fromTop = false) => ({ songs: songs(ids), inOrder: true, fromTop });

let n = 0;
describe('remembered songs of a playlist Spotify will not list', () => {
  let spotify: FakeSpotify;
  let db: IDBDatabase;
  let library: Library;
  const kept = async (id = RADAR) => (await library.keptSongs(id)).map((s) => s.id).join('');

  beforeEach(async () => {
    spotify = new FakeSpotify();
    spotify.named.set(RADAR, 'Release Radar');
    spotify.versions.set(RADAR, 'monday');
    db = await openLibraryDb(`kept-${(n += 1)}`);
    library = await createLibrary({ transport: spotify, db });
  });

  it('is there next time, and grows', async () => {
    expect(await kept()).toBe('');
    const version = (await library.checkPlaylistVersion(RADAR))!;
    await library.keepSongs(RADAR, version, seen('abc'));
    library = await createLibrary({ transport: spotify, db });
    expect(await library.checkPlaylistVersion(RADAR)).toBe(version);
    expect(await kept()).toBe('abc');
    expect((await library.keepSongs(RADAR, version, seen('cde'))).map((s) => s.id).join('')).toBe('abcde');
  });

  it("keeps the playlist's order after a restart", async () => {
    await library.keepSongs(RADAR, 'monday', seen('cdea'));
    await library.keepSongs(RADAR, 'monday', seen('abc', true));
    library = await createLibrary({ transport: spotify, db });
    expect(await kept()).toBe('abcde');
    await library.keepSongs(RADAR, 'monday', seen('dea'));
    expect(await kept()).toBe('abcde');
  });

  it('goes only when Spotify says the playlist changed, not when it cannot be asked', async () => {
    await library.keepSongs(RADAR, 'monday', seen('abc'));
    spotify.failOn = () => ({ status: 500, message: 'down' });
    await expect(library.checkPlaylistVersion(RADAR)).rejects.toBeDefined();
    expect(await kept()).toBe('abc');
    spotify.failOn = undefined;
    spotify.versions.set(RADAR, 'next monday');
    await library.checkPlaylistVersion(RADAR);
    expect(await kept()).toBe('');
  });

  it('never mixes two versions, and keeps two looks at once', async () => {
    await library.keepSongs(RADAR, 'monday', seen('abc'));
    await library.keepSongs(RADAR, 'next monday', seen('xy'));
    expect(await kept()).toBe('xy');
    await Promise.all([library.keepSongs(RADAR, 'next monday', seen('yz')), library.keepSongs(RADAR, 'next monday', seen('w'))]);
    expect(await kept()).toBe('xyzw');
  });

  it('goes with the playlist, at sign-out, and beyond 30 playlists', async () => {
    await library.keepSongs(RADAR, 'monday', seen('abc'));
    await library.removeSpotifyPlaylist(RADAR);
    expect(await kept()).toBe('');
    for (let i = 0; i < 31; i++) await library.keepSongs(`p${i}`, 'v', seen('a'));
    expect([await kept('p0'), await kept('p1')]).toEqual(['', 'a']);
    await clearLibrary(db);
    expect(await kept('p1')).toBe('');
  });
});
