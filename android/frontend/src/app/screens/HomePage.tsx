import { homeReleases } from '@zplayer/library';
import { useHistory, useNewMusic, usePlaylists, useSongs } from '@zplayer/library/react';
import { HeartIcon, HomeScreen, type HomeTile } from '@zplayer/theme';
import { artistNames, newMusicEmpty } from '../format';
import { PIVOT } from '../routes';
import type { Ctx } from './common';

/** Home: space at the top, the menu, then songs, new music, history and playlists tiles peeking up from below. */
export function HomePage({ ctx }: { ctx: Ctx }) {
  const playlists = usePlaylists();
  const history = useHistory();
  const songs = useSongs();
  const music = useNewMusic();
  // Four covers beside the songs tile, one per album. Pressing one plays the songs from there.
  const covers = songs.items.map((song, i) => ({ song, i }))
    .filter(({ song }, n, all) => song.album.artwork && all.findIndex(o => o.song.album.artwork === song.album.artwork) === n).slice(0, 4);
  const entries = history.items.slice(0, 11);
  const uris = entries.map(entry => entry.song.uri);

  const songTiles: HomeTile[] = [
    { key: 'songs', label: 'songs', icon: <HeartIcon filled />, big: true, onClick: () => ctx.open({ kind: 'music', pivot: PIVOT.songs }) },
    ...covers.map(({ song, i }) => ({
      key: song.id, label: `${song.title} · ${artistNames(song)}`, art: song.album.artwork,
      onClick: () => ctx.run(() => ctx.engine.playSongs(songs.items.map(item => item.uri), i)),
    })),
  ];
  const fresh = music?.releases ?? [];
  const shown = homeReleases(fresh, 8);
  const newTiles: HomeTile[] = shown.map(({ album }, i) => ({
    key: album.id, label: `${album.name} · ${artistNames(album)}`, art: album.artwork, big: i === 0,
    onClick: () => ctx.open({ kind: 'album', id: album.id, name: album.name, artwork: album.artwork }),
  }));
  if (fresh.length > shown.length) newTiles.push({ key: 'all', label: 'all new music', onClick: () => ctx.open({ kind: 'new-music' }) });
  const newEmpty = newMusicEmpty(music, ctx.sync.error);
  const playlistTiles: HomeTile[] = (playlists.data ?? []).slice(0, 9).map((playlist, i) => ({
    key: playlist.id, label: playlist.title, art: playlist.artwork, big: i === 0,
    onClick: () => ctx.open({ kind: 'playlist', id: playlist.id, title: playlist.title }),
  }));
  const historyTiles: HomeTile[] = entries.map(({ song }, i) => ({
    key: `h${i}`, label: `${song.title} · ${artistNames(song)}`, art: song.album.artwork,
    onClick: () => ctx.run(() => ctx.engine.playSongs(uris, i)),
  }));
  const loadingHistory = history.loading && !entries.length;

  const menu: { label: string; go: () => void }[] = [
    { label: 'now playing', go: ctx.openNow },
    { label: 'songs', go: () => ctx.open({ kind: 'music', pivot: PIVOT.songs }) },
    { label: 'albums', go: () => ctx.open({ kind: 'music', pivot: PIVOT.albums }) },
    { label: 'playlists', go: () => ctx.open({ kind: 'music', pivot: PIVOT.playlists }) },
    { label: 'artists', go: () => ctx.open({ kind: 'music', pivot: PIVOT.artists }) },
    { label: 'search', go: () => ctx.open({ kind: 'search' }) },
    { label: 'settings', go: () => ctx.open({ kind: 'settings' }) },
  ];
  return <HomeScreen menu={menu.map(m => ({ label: m.label, onClick: m.go }))} sections={[
    { title: 'songs', accent: true, tiles: songTiles, placeholders: songs.loading && !songs.items.length ? 4 : 0 },
    { title: 'new music', tiles: newTiles, placeholders: newEmpty || fresh.length ? 0 : 6, empty: newEmpty },
    { title: 'history', tiles: historyTiles, placeholders: loadingHistory ? 6 : 0, empty: loadingHistory ? undefined : 'nothing played yet' },
    { title: 'playlists', tiles: playlistTiles, placeholders: playlists.loading ? 6 : 0, empty: playlists.loading ? undefined : 'you have no playlists yet' },
  ]} />;
}
