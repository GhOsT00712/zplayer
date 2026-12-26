import { homeReleases } from '@zplayer/library';
import { useHistory, useNewMusic, usePlaylists, useSongs } from '@zplayer/library/react';
import { HeartIcon, HomeScreen, type HomeTile } from '@zplayer/theme';
import { artistNames, newMusicEmpty } from '../format';
import { PIVOT } from '../routes';
import type { Ctx } from './common';

/** The start page: liked songs, new music by your artists, your playlists and recent history as tiles. */
export function StartPage({ ctx, limit = 9 }: { ctx: Ctx; limit?: number }) {
  const playlists = usePlaylists();
  const history = useHistory();
  const songs = useSongs();
  const music = useNewMusic();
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
  const fresh = music?.releases ?? [];
  const shown = homeReleases(fresh, limit - 1);
  const newTiles: HomeTile[] = shown.map(({ album }, i) => ({
    key: album.id, label: `${album.name} · ${artistNames(album)}`, art: album.artwork, big: i === 0,
    onClick: () => ctx.open({ kind: 'album', id: album.id, name: album.name, artwork: album.artwork }),
  }));
  if (fresh.length > shown.length) newTiles.push({ key: 'all', label: 'all new music', onClick: () => ctx.open({ kind: 'new-music' }) });
  const newEmpty = newMusicEmpty(music, ctx.sync.error);
  const playlistTiles: HomeTile[] = (playlists.data ?? []).slice(0, limit).map((playlist, i) => ({
    key: playlist.id, label: playlist.title, art: playlist.artwork, big: i === 0,
    onClick: () => ctx.open({ kind: 'playlist', playlist }),
  }));
  const entries = history.items.slice(0, limit);
  const uris = history.items.map(entry => entry.song.uri);
  const historyTiles: HomeTile[] = entries.map(({ song }, i) => ({
    key: `${song.id}-${i}`, label: `${song.title} · ${artistNames(song)}`, art: song.album.artwork, big: i === 0,
    onClick: () => ctx.action(() => ctx.engine.playSongs(uris, i)),
  }));

  return <HomeScreen sections={[
    { title: 'songs', accent: true, alignEnd: true, tiles: songTiles, placeholders: songs.loading && !songs.items.length ? 4 : 0 },
    { title: 'new music', tiles: newTiles, placeholders: newEmpty || fresh.length ? 0 : 6, empty: newEmpty },
    { title: 'playlists', tiles: playlistTiles, placeholders: playlists.loading ? 4 : 0, empty: 'you have no playlists yet' },
    { title: 'history', tiles: historyTiles, placeholders: history.loading && !entries.length ? 4 : 0, empty: 'nothing played yet' },
  ]} />;
}
