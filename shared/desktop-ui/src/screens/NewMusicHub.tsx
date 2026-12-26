import type { NewRelease } from '@zplayer/library';
import { useNewMusic, useSpotifyPlaylists } from '@zplayer/library/react';
import { DataView, Hub, List, Row, Section } from '@zplayer/theme';
import { artOf, newMusicEmpty, releaseMeta } from '../format';
import { type Ctx } from './common';
import { SpotifyRows } from './SpotifyHub';

/** What a new release does: a song plays, an album opens. */
export const openRelease = (ctx: Ctx, { album, song }: NewRelease) => () => song
  ? ctx.action(() => ctx.engine.playContext(`spotify:album:${album.id}`))
  : ctx.open({ kind: 'album', id: album.id, name: album.name, artwork: album.artwork });

function LastWeek({ ctx }: { ctx: Ctx }) {
  const music = useNewMusic();
  const fresh = useSpotifyPlaylists().data?.fresh ?? [];
  const empty = newMusicEmpty(music, ctx.sync.error);
  const releases = (title: string, items: NewRelease[]) => <Section title={title}>
    {items.length ? <List label={title}>
      {items.map((release, i) => <Row key={release.album.id} index={i} title={release.album.name} art={artOf(release.album.artwork)}
        meta={releaseMeta(release)} onClick={openRelease(ctx, release)} />)}
    </List> : <p>none last week</p>}
  </Section>;
  const found = !!music && !!(music.songs.length || music.albums.length);
  return <DataView state={found || fresh.length ? 'normal' : empty ? 'empty' : 'loading'} empty={empty ?? ''}>
    <p className="hub-note">{!found ? empty ?? 'looking for last week\'s releases. this can take a few minutes'
      : music.genres.length ? `last week, from your artists and in ${music.genres.join(', ')}` : 'last week, from your artists'}</p>
    {found && releases('new songs', music.songs)}
    {found && releases('new albums', music.albums)}
    {fresh.length > 0 && <Section title="new playlists"><SpotifyRows ctx={ctx} label="new playlists" playlists={fresh} /></Section>}
  </DataView>;
}

/** Last week's songs and albums by the user's artists and in their genres, and Spotify's new-release playlists. */
export function NewMusicHub({ ctx }: { ctx: Ctx }) {
  return <Hub title="new music" items={[{ id: 'new', label: 'new music', render: () => <LastWeek ctx={ctx} /> }]}
    inputEnabled={ctx.inputEnabled} onBack={ctx.back} plain={ctx.menuHasPivots} />;
}
