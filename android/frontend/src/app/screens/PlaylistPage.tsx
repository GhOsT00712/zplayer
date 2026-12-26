import { playlistRefused, type PlaylistSummary } from '@zplayer/library';
import { useInfiniteList, useLibraryContext } from '@zplayer/library/react';
import { ActionButton, DetailPage, Notice, PlayIcon } from '@zplayer/theme';
import { artOf } from '../format';
import { Infinite, SongRows, useLong, type Ctx } from './common';

/** Any playlist, yours or found in search. When Spotify won't list its songs, it still plays as a whole. */
export function PlaylistPage({ ctx, playlist }: { ctx: Ctx; playlist: PlaylistSummary }) {
  const { library } = useLibraryContext();
  const t = useLong();
  const list = useInfiniteList(
    async offset => library ? library.playlistSongs(playlist.id, offset) : { items: [], next: null },
    [library, playlist.id], undefined, !!library);
  return <DetailPage onBack={ctx.back} background={playlist.artwork} art={artOf(playlist.artwork)}
    kicker={playlist.owner ? `playlist · by ${playlist.owner}` : 'playlist'} title={t(playlist.title)}
    meta={playlist.total ? `${playlist.total} ${playlist.total === 1 ? 'song' : 'songs'}` : undefined}
    actions={<ActionButton icon={<PlayIcon />} label="play" onClick={() => ctx.run(() => ctx.engine.playContext(playlist.uri))} />}>
    {!list.items.length && playlistRefused(list.error, playlist)
      ? <Notice title="songs not listed">Spotify doesn't share the songs in this playlist with other apps. You can still play it from here.</Notice>
      : <Infinite list={list} label="playlist songs" empty={playlist.total === 0 ? 'this playlist is empty' : 'no songs to show in this playlist'}>
          {songs => <SongRows ctx={ctx} songs={songs} />}
        </Infinite>}
  </DetailPage>;
}
