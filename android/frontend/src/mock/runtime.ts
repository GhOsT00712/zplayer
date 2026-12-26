import type { AuthPort } from '@zplayer/library/react';
import { REQUIRED_SCOPES, TOP_SCOPE, type Song } from '@zplayer/library';
import { FakeEngine } from './fakeEngine';
import { FakeSpotify, MOCK_ACCOUNT, songsOf, spotifyMadeSongs } from './fakeSpotify';
import { albums, allSongs, playlists as mockPlaylists, type MockSong } from '../shared/data';

const toSong = (song: MockSong): Song => ({
  id: song.id, uri: `spotify:track:${song.id}`, title: song.title, durationMs: song.durationMs, trackNumber: song.number,
  artists: [{ id: song.album.artist.id, name: song.artist }],
  album: { id: song.album.id, name: song.album.title, artwork: song.album.art },
});

/** A plain browser: invented library and a player that makes no sound. */
export function mockRuntime() {
  const fake = new FakeSpotify();
  const byUri = new Map(allSongs.map(song => [`spotify:track:${song.id}`, toSong(song)]));
  const engine = new FakeEngine({
    song: uri => byUri.get(uri),
    context: uri => {
      const [, kind, id] = uri.split(':');
      const playlist = mockPlaylists.find(p => p.id === id);
      const found = kind === 'album' ? albums.find(a => a.id === id)?.tracks
        : kind === 'artist' ? allSongs.filter(song => song.album.artist.id === id) : playlist ? songsOf(playlist) : spotifyMadeSongs(uri);
      return (found ?? []).map(toSong);
    },
  });
  fake.player = () => engine.from;
  const auth: AuthPort = {
    settings: async () => ({ clientId: '', redirectUri: 'preview' }),
    restore: async () => true,
    signIn: async () => {},
    signOut: async () => {},
    scopes: async () => [...REQUIRED_SCOPES, TOP_SCOPE],
  };
  const runtime = { engine, fake, upcoming: () => engine.upcoming };
  void MOCK_ACCOUNT;
  return { runtime, transport: fake, auth };
}
