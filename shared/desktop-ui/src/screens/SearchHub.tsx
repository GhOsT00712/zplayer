import { useState } from 'react';
import { useSearch } from '@zplayer/library/react';
import { Hub, SearchBox, type PivotItem } from '@zplayer/theme';
import { Infinite, SongRows, type Ctx } from './common';

function Results({ ctx, query }: { ctx: Ctx; query: string }) {
  const list = useSearch(query);
  const text = query.trim();
  if (!text) return <p className="empty">search songs on Spotify</p>;
  return <Infinite list={list} label="search results" empty={`no songs match "${text}"`}>
    {songs => <SongRows ctx={ctx} songs={songs} />}
  </Infinite>;
}

/** Spotify song search: 10 results per request, the next page loads on scroll. */
export function SearchHub({ ctx }: { ctx: Ctx }) {
  const [draft, setDraft] = useState('');
  const pivots: PivotItem[] = [{ id: 'songs', label: ctx.menuHasPivots ? 'search' : 'songs', render: () => <Results ctx={ctx} query={draft} /> }];
  return <Hub title="search" items={pivots} inputEnabled={ctx.inputEnabled} onBack={ctx.back} onEdge={ctx.onEdge} plain={ctx.menuHasPivots}
    subheader={<SearchBox value={draft} onChange={setDraft} autoFocus />} />;
}
