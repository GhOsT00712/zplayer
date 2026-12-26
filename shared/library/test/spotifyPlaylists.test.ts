import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { createLibrary, openLibraryDb, type Library } from '../src/core';
import { FRESH, playlistIdOf, refreshSpotifyPlaylists, spotifyPlaylists } from '../src/core/library/spotifyPlaylists';
import { FakeSpotify, song } from './fakeSpotify';

const RADAR = '37i9dQZEVXcReleaseRada';
const FLASH = '37i9dQZF1DXFlashFMRadi';
const THEIRS = '1234567890abcdefghijkl';

let n = 0;
describe('playlists Spotify makes', () => {
  let spotify: FakeSpotify;
  let db: IDBDatabase;
  let library: Library;
  const sync = async () => { await library.mergeRecentPlays(); await library.refreshSpotifyPlaylists(); };
  const names = async () => (await library.spotifyPlaylists()).saved.map((p) => p.title);
  const lookups = () => spotify.calls.filter((c) => /playlists\/[^/]+$/.test(c));

  beforeEach(async () => {
    spotify = new FakeSpotify();
    spotify.named.set(RADAR, 'Release Radar').set(FLASH, 'Flash FM').set(THEIRS, 'Theirs');
    for (const id of FRESH) spotify.named.set(id, `fresh ${id}`);
    spotify.recent = [FLASH, RADAR, THEIRS, FLASH].map((from, i) => ({ track: song(`s${i}`), at: new Date(Date.now() - i * 600_000).toISOString(), from }));
    db = await openLibraryDb(`made-${(n += 1)}`);
    library = await createLibrary({ transport: spotify, db });
  });

  it('shows the ones in your recent plays, yours first, and leaves out playlists by other people', async () => {
    await sync();
    const { saved, fresh } = await library.spotifyPlaylists();
    expect(saved.map((p) => [p.title, p.uri, p.artwork])).toEqual([
      ['Release Radar', `spotify:playlist:${RADAR}`, `img-${RADAR}`], ['Flash FM', `spotify:playlist:${FLASH}`, `img-${FLASH}`],
    ]);
    expect(fresh.map((p) => p.id)).toEqual(FRESH);
    expect(await library.playlists()).toEqual([]); // the library itself is untouched
  });

  it('are found in search, before the others, though Spotify leaves them out', async () => {
    await sync();
    const theirs = { id: THEIRS, name: 'Flash hits', owner: { id: 'other', display_name: 'Mira' }, items: { total: 3 } };
    spotify.foundPlaylists = [null, theirs, { ...theirs, id: FLASH, name: 'Flash FM' }];
    const found = async (query: string) => (await library.search(query)).playlists.map((p) => p.title);
    expect(await found('flash')).toEqual(['Flash FM', 'Flash hits']);
    spotify.foundPlaylists = [];
    expect(await found('Flásh f')).toEqual(['Flash FM']);
    expect(await found('radar release')).toEqual(['Release Radar']);
    expect(await found('lash')).toEqual([]);
    expect(await found('!')).toEqual([]);
  });

  it('asks once a day, keeps them after they drop out of the recent plays, and picks up new covers', async () => {
    await sync();
    spotify.calls = [];
    spotify.recent = [];
    await sync();
    expect(lookups()).toEqual([]);
    spotify.named.set(RADAR, 'Release Radar 2');
    await refreshSpotifyPlaylists(db, spotify, [], Date.now() + 86_400_000);
    expect(await names()).toEqual(['Release Radar 2', 'Flash FM']);
  });

  it('adds any playlist by link, and a removed one stays away until it is added again', async () => {
    await library.addSpotifyPlaylist(`https://open.spotify.com/playlist/${THEIRS}?si=abc`);
    expect(await names()).toEqual(['Theirs']);
    await sync();
    await library.removeSpotifyPlaylist(FLASH);
    await sync();
    expect(await names()).toEqual(['Release Radar', 'Theirs']);
    await library.addSpotifyPlaylist(`spotify:playlist:${FLASH}`);
    expect(await names()).toEqual(['Release Radar', 'Flash FM', 'Theirs']);
  });

  it('says what is wrong with a link', async () => {
    await expect(library.addSpotifyPlaylist('https://open.spotify.com/album/1234567890abcdefghijkl')).rejects.toMatchObject({ message: "that isn't a Spotify playlist link" });
    await expect(library.addSpotifyPlaylist('spotify:playlist:0000000000000000000000')).rejects.toMatchObject({ message: "Spotify can't open this playlist" });
    expect(playlistIdOf(`https://open.spotify.com/intl-de/playlist/${THEIRS}`)).toBe(THEIRS);
    expect(await names()).toEqual([]);
  });

  it('keeps what it had when Spotify is out of reach, and tries again at the next sync', async () => {
    spotify.failOn = (path) => (path.includes(FRESH[1]!) ? { status: 429, message: 'Slow down (retry after 1800s)' } : undefined);
    await refreshSpotifyPlaylists(db, spotify, [RADAR]);
    expect((await spotifyPlaylists(db)).fresh).toHaveLength(1);
    spotify.failOn = () => ({ status: null, message: 'Network request failed' });
    await refreshSpotifyPlaylists(db, spotify, []);
    expect((await spotifyPlaylists(db)).saved).toHaveLength(1);
    spotify.failOn = undefined;
    await refreshSpotifyPlaylists(db, spotify, []);
    expect((await spotifyPlaylists(db)).fresh).toHaveLength(FRESH.length);
  });

  it('does not bring back one that is removed while names are being read', async () => {
    await sync();
    const call = spotify.call.bind(spotify);
    spotify.call = async <T,>(path: string, method?: never) => {
      if (path.endsWith(RADAR)) await library.removeSpotifyPlaylist(FLASH);
      return call<T>(path, method);
    };
    await refreshSpotifyPlaylists(db, spotify, [FLASH], Date.now() + 86_400_000);
    expect(await names()).toEqual(['Release Radar']);
  });
});
