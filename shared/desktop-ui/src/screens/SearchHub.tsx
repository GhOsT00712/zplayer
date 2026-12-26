import { useState, type ReactNode } from 'react';
import { useSearch, type InfiniteList, type SearchLists } from '@zplayer/library/react';
import { Hub, Row, SearchBox, type PivotItem } from '@zplayer/theme';
import { artOf } from '../format';
import { AlbumRows, Infinite, SongRows, type Ctx } from './common';

/** For screen readers: which pivots have results, so a match in another one is not missed. */
function statusOf({ songs, albums, playlists, artists }: SearchLists) {
  const found = Object.entries({ songs, albums, playlists, artists }).filter(([, list]) => list.items.length).map(([name]) => name);
  if (found.length) return `found ${found.join(', ')}`;
  if (songs.error) return 'search failed';
  return songs.done ? 'nothing found' : '';
}

/** Spotify search. One request fills all four pivots; each loads its next 10 on scroll. */
export function SearchHub({ ctx }: { ctx: Ctx }) {
  const [text, setText] = useState('');
  const search = useSearch(text);
  const pivot = <T,>(name: string, list: InfiniteList<T>, rows: (items: T[]) => ReactNode): PivotItem => ({
    id: name, label: name, render: () => text.trim()
      ? <Infinite list={list} label={`${name} found`} empty={`no ${name} match "${search.query}"`}>{rows}</Infinite>
      : <p className="empty">search songs, albums, playlists and artists on Spotify</p>,
  });
  const pivots = [
    pivot('songs', search.songs, songs => <SongRows ctx={ctx} songs={songs} />),
    pivot('albums', search.albums, albums => <AlbumRows ctx={ctx} albums={albums} />),
    pivot('playlists', search.playlists, playlists => playlists.map((playlist, i) =>
      <Row key={`${playlist.id}-${i}`} index={i} title={playlist.title} art={artOf(playlist.artwork)}
        meta={playlist.owner ? `by ${playlist.owner}` : undefined}
        onClick={() => ctx.open({ kind: 'playlist', playlist })} />)),
    pivot('artists', search.artists, artists => artists.map((artist, i) =>
      <Row key={`${artist.id}-${i}`} index={i} title={artist.name} art={artOf(artist.artwork)}
        onClick={() => ctx.open({ kind: 'artist', ...artist })} />)),
  ];
  return <Hub title="search" items={pivots} inputEnabled={ctx.inputEnabled} onBack={ctx.back} onEdge={ctx.onEdge} plain={ctx.menuHasPivots} keepHeaders
    subheader={<SearchBox value={text} onChange={setText} autoFocus status={text.trim() && statusOf(search)} />} />;
}
