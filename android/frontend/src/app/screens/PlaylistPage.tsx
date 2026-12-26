import { playlistRefused, type PlaylistSummary } from '@zplayer/library';
import { useComingUp, useInfiniteList, useLibraryContext, type ComingUp } from '@zplayer/library/react';
import { ActionButton, DetailPage, List, Notice, PlayIcon } from '@zplayer/theme';
import { artOf, statusOf, waitOf } from '../format';
import { Data, Infinite, SongRows, useLong, type Ctx } from './common';

/** Any playlist, yours or found in search. When Spotify won't list its songs, they show up as it plays. */
export function PlaylistPage({ ctx, playlist }: { ctx: Ctx; playlist: PlaylistSummary }) {
  const { library } = useLibraryContext();
  const t = useLong();
  const list = useInfiniteList(
    async offset => library ? library.playlistSongs(playlist.id, offset) : { items: [], next: null },
    [library, playlist.id], undefined, !!library);
  const refused = !list.items.length && playlistRefused(list.error, playlist);
  const comingUp = useComingUp(refused ? playlist.id : undefined, ctx.playingId);
  const play = () => ctx.run(async () => { await ctx.engine.playContext(playlist.uri); if (refused) comingUp.look(true); });
  return <DetailPage onBack={ctx.back} background={playlist.artwork} art={artOf(playlist.artwork)}
    kicker={playlist.owner ? `playlist · by ${playlist.owner}` : 'playlist'} title={t(playlist.title)}
    meta={playlist.total ? `${playlist.total} ${playlist.total === 1 ? 'song' : 'songs'}` : undefined}
    actions={<ActionButton icon={<PlayIcon />} label="play" onClick={play} />}>
    {refused ? <ComingUpSongs ctx={ctx} playlist={playlist} comingUp={comingUp} onRetry={play} />
      : <Infinite list={list} label="playlist songs" empty={playlist.total === 0 ? 'this playlist is empty' : 'no songs to show in this playlist'}>
          {songs => <SongRows ctx={ctx} songs={songs} />}
        </Infinite>}
  </DetailPage>;
}

/** Songs seen coming up while this playlist played: the only ones of it that apps get to see. */
function ComingUpSongs({ ctx, playlist, comingUp, onRetry }: { ctx: Ctx; playlist: PlaylistSummary; comingUp: ComingUp; onRetry: () => void }) {
  const { songs, waiting, missed, error, look } = comingUp;
  if (songs.length) return <>
    <p className="hub-note">Spotify shares this list a few songs at a time. More join as it plays</p>
    <List label="playlist songs"><SongRows ctx={ctx} songs={songs} onPlay={async song => { await ctx.engine.playContext(playlist.uri, song.uri); look(); }} /></List>
  </>;
  if (waiting || error) return <Data state={waiting ? 'loading' : statusOf(error) === 429 ? 'rate-limited' : 'error'} empty="" retryAfter={waitOf(error)} onRetry={onRetry}>{null}</Data>;
  return missed
    ? <Notice title="no songs yet">Spotify hasn't said what is coming up. Press play to ask again.</Notice>
    : <Notice title="press play to see the songs">Spotify only tells other apps which songs are in this playlist while it plays.</Notice>;
}
