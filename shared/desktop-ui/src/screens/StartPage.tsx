import { homeReleases } from '@zplayer/library';
import { useHistory, useNewMusic, usePlaylists, useSongs, useSpotifyPlaylists } from '@zplayer/library/react';
import { HeartIcon, HomeScreen, NoteIcon, QueueIcon, type HomeTile } from '@zplayer/theme';
import { artistNames, newMusicEmpty } from '../format';
import { PIVOT } from '../routes';
import type { Ctx } from './common';
import { openRelease } from './NewMusicHub';

/** The start page: liked songs, new music by your artists, your playlists and recent history as tiles. */
export function StartPage({ ctx, limit = 9 }: { ctx: Ctx; limit?: number }) {
  const playlists = usePlaylists();
  const history = useHistory();
  const songs = useSongs();
  const music = useNewMusic();
  const spotify = useSpotifyPlaylists().data?.saved;
  // Four covers beside the songs tile, one per album. Pressing one plays the songs from there.
  const covers = songs.items.map((song, i) => ({ song, i }))
    .filter(({ song }, n, all) => song.album.artwork && all.findIndex(o => o.song.album.artwork === song.album.artwork) === n).slice(0, 4);

  const songTiles: HomeTile[] = [
    { key: 'songs', label: 'songs', icon: <HeartIcon filled />, big: true, onClick: () => ctx.open({ kind: 'music', pivot: PIVOT.songs }) },
    ...covers.map(({ song, i }) => ({
      key: song.id, label: `${song.title} · ${artistNames(song)}`, art: song.album.artwork,
      onClick: () => ctx.action(() => ctx.engine.playSongs(songs.items.map(item => item.uri), i)),
    })),
  ];
  const fresh = music ? homeReleases(music) : [];
  const newTiles: HomeTile[] = [
    { key: 'new', label: 'new music', icon: <NoteIcon />, big: true, onClick: () => ctx.open({ kind: 'new-music' }) },
    ...fresh.map(release => ({
      key: release.album.id, label: `${release.album.name} · ${artistNames(release.album)}`, art: release.album.artwork, onClick: openRelease(ctx, release),
    })),
  ];
  const spotifyTiles: HomeTile[] = [
    { key: 'spotify', label: 'from spotify', icon: <QueueIcon />, big: true, onClick: () => ctx.open({ kind: 'spotify' }) },
    ...(spotify ?? []).slice(0, Math.max(4, limit - 1)).map(playlist => ({ key: playlist.id, label: playlist.title, art: playlist.artwork, onClick: () => ctx.open({ kind: 'playlist', playlist }) })),
  ];
  const newEmpty = newMusicEmpty(music, ctx.sync.error);
  const playlistTiles: HomeTile[] = (playlists.data ?? []).slice(0, limit).map((playlist, i) => ({
    key: playlist.id, label: playlist.title, art: playlist.artwork, big: i === 0,
    onClick: () => ctx.open({ kind: 'playlist', playlist }),
  }));
  const entries = history.items.slice(0, limit);
  const uris = history.items.map(entry => entry.song.uri);
  const historyTiles: HomeTile[] = entries.map(({ song }, i) => ({
    key: song.id, label: `${song.title} · ${artistNames(song)}`, art: song.album.artwork, big: i === 0,
    onClick: () => ctx.action(() => ctx.engine.playSongs(uris, i)),
  }));

  return <HomeScreen sections={[
    { title: 'songs', accent: true, alignEnd: true, tiles: songTiles, placeholders: songs.loading && !songs.items.length ? 4 : 0 },
    { title: 'new music', tiles: newTiles, placeholders: newEmpty || fresh.length ? 0 : 4, hint: fresh.length ? undefined : newEmpty },
    { title: 'from spotify', tiles: spotifyTiles, hint: spotify && !spotify.length ? 'play Release Radar or Discover Weekly in Spotify, and it shows up here' : undefined },
    { title: 'playlists', tiles: playlistTiles, placeholders: playlists.loading ? 4 : 0, empty: 'you have no playlists yet' },
    { title: 'history', tiles: historyTiles, placeholders: history.loading && !entries.length ? 4 : 0, empty: 'nothing played yet' },
  ]} />;
}
