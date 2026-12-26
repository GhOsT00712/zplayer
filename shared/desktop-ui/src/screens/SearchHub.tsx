import { useState } from 'react';
import { playlistIdOf } from '@zplayer/library';
import { useSearch } from '@zplayer/library/react';
import { DataView, HiddenPlaylists, Hub, MoreSection, Row, SearchBox } from '@zplayer/theme';
import { artOf, statusOf, waitOf } from '../format';
import { AlbumRows, SongRows, type Ctx } from './common';

/** Spotify search: the best songs, albums, playlists and artists on one page. */
export function SearchHub({ ctx }: { ctx: Ctx }) {
  const [text, setText] = useState('');
  const { data, error, retry } = useSearch(text);
  const typed = text.trim();
  const found = data ? (['songs', 'albums', 'playlists', 'artists'] as const).filter(kind => data[kind].length) : [];
  // the answer to the last query stays until the next one is in, but "nothing" is only said about what is typed now
  const state = error ? statusOf(error) === 429 ? 'rate-limited' : 'error' : found.length || data?.hidden ? 'normal' : data?.query === typed ? 'empty' : 'loading';
  const status = !typed ? '' : state === 'normal' && found.length ? `found ${found.join(', ')}` : state === 'empty' || state === 'normal' ? 'nothing found' : state === 'loading' ? '' : 'search failed';
  const results = () => !typed ? <p className="empty">search songs, albums, playlists and artists on Spotify, or paste a playlist link</p>
    : <DataView state={state} empty={playlistIdOf(typed) ? "Spotify can't open this playlist" : `nothing matches "${typed}"`} retryAfter={waitOf(error)} onRetry={retry}>
      {data && <div key={data.query}>
        {data.songs.length > 0 && <MoreSection title="songs" items={data.songs} rows={songs => <SongRows ctx={ctx} songs={songs} />} />}
        {data.albums.length > 0 && <MoreSection title="albums" items={data.albums} rows={albums => <AlbumRows ctx={ctx} albums={albums} />} />}
        {data.playlists.length > 0 && <MoreSection title="playlists" items={data.playlists} rows={playlists => playlists.map((playlist, i) =>
          <Row key={playlist.id} index={i} title={playlist.title} art={artOf(playlist.artwork)}
            meta={playlist.owner ? `by ${playlist.owner}` : undefined} onClick={() => ctx.open({ kind: 'playlist', playlist })} />)} />}
        {data.hidden > 0 && <HiddenPlaylists alone={!data.playlists.length} />}
        {data.artists.length > 0 && <MoreSection title="artists" items={data.artists} rows={artists => artists.map((artist, i) =>
          <Row key={artist.id} index={i} title={artist.name} art={artOf(artist.artwork)} onClick={() => ctx.open({ kind: 'artist', ...artist })} />)} />}
      </div>}
    </DataView>;
  return <Hub title="search" items={[{ id: 'search', label: 'search', render: results }]} inputEnabled={ctx.inputEnabled} onBack={ctx.back}
    onEdge={ctx.onEdge} plain={ctx.menuHasPivots}
    subheader={<SearchBox value={text} onChange={setText} autoFocus status={status} />} />;
}
