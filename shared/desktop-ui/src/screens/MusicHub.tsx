import { PAGE_SIZE } from '@zplayer/library';
import { useLibraryContext, useAlbums, useArtists, useHistory, usePlaylists, useSongs } from '@zplayer/library/react';
import { DataView, Hub, List, Row, type PivotItem } from '@zplayer/theme';
import { artOf, artistNames, waitOf } from '../format';
import { PIVOT } from '../routes';
import { Infinite, SongRows, stateOfValue, type Ctx } from './common';

function SongsPane({ ctx }: { ctx: Ctx }) {
  const list = useSongs();
  const { library } = useLibraryContext();
  return <Infinite list={list} label="songs" empty="like songs in Spotify, or add them to your playlists, to see them here">
    {songs => <SongRows ctx={ctx} songs={songs} onPlay={async (song, i) => {
      // Fetch across the page boundary without making playback depend on scrolling.
      if (library && !list.done && songs.length - i < PAGE_SIZE) {
        const page = await library.songs(i);
        // A background sync may have moved the row since the user selected it.
        if (page.items[0]?.uri === song.uri) return ctx.engine.playSongs(page.items.map(item => item.uri), 0);
      }
      return ctx.engine.playSongs(songs.map(item => item.uri), i);
    }} />}
  </Infinite>;
}

function HistoryPane({ ctx }: { ctx: Ctx }) {
  const list = useHistory();
  return <Infinite list={list} label="history" empty="nothing played yet">
    {entries => <SongRows ctx={ctx} songs={entries.map(entry => entry.song)} />}
  </Infinite>;
}

function AlbumsPane({ ctx }: { ctx: Ctx }) {
  const list = useAlbums();
  return <Infinite list={list} label="albums" empty="albums with your songs show up here">
    {albums => albums.map((album, i) => <Row key={album.id} index={i} title={album.name} art={artOf(album.artwork)}
      meta={[artistNames(album), `${album.songCount} ${album.songCount === 1 ? 'song' : 'songs'}`].filter(Boolean).join(' · ')}
      onClick={() => ctx.open({ kind: 'album', id: album.id, name: album.name, artwork: album.artwork })} />)}
  </Infinite>;
}

function ArtistsPane({ ctx }: { ctx: Ctx }) {
  const list = useArtists();
  return <Infinite list={list} label="artists" empty="artists on your songs show up here">
    {artists => artists.map((artist, i) => <Row key={artist.id} index={i} title={artist.name} large
      meta={`${artist.songCount} ${artist.songCount === 1 ? 'song' : 'songs'}`}
      onClick={() => ctx.open({ kind: 'artist', id: artist.id, name: artist.name })} />)}
  </Infinite>;
}

function PlaylistsPane({ ctx }: { ctx: Ctx }) {
  const playlists = usePlaylists();
  const items = playlists.data ?? [];
  return <DataView state={stateOfValue(playlists) === 'normal' && !items.length ? 'empty' : stateOfValue(playlists)}
    empty="you have no playlists yet" retryAfter={waitOf(playlists.error)} onRetry={playlists.retry}>
    <List label="playlists">
      {items.map((playlist, i) => <Row key={playlist.id} index={i} title={playlist.title} art={artOf(playlist.artwork)}
        meta={playlist.owner ? `by ${playlist.owner}` : undefined}
        onClick={() => ctx.open({ kind: 'playlist', playlist })} />)}
    </List>
  </DataView>;
}

export function MusicHub({ ctx, pivot = PIVOT.songs }: { ctx: Ctx; pivot?: number }) {
  const pivots: PivotItem[] = [
    { id: 'songs', label: 'songs', render: () => <SongsPane ctx={ctx} /> },
    { id: 'history', label: 'history', render: () => <HistoryPane ctx={ctx} /> },
    { id: 'albums', label: 'albums', render: () => <AlbumsPane ctx={ctx} /> },
    { id: 'playlists', label: 'playlists', render: () => <PlaylistsPane ctx={ctx} /> },
    { id: 'artists', label: 'artists', render: () => <ArtistsPane ctx={ctx} /> },
  ];
  return <Hub title="music" items={pivots} initial={pivot} inputEnabled={ctx.inputEnabled} onBack={ctx.back} onPivot={ctx.onPivot} onEdge={ctx.onEdge} plain={ctx.menuHasPivots} />;
}
