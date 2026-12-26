import type { PlaylistSummary } from '@zplayer/library';
import { useLibraryContext, useSpotifyPlaylists } from '@zplayer/library/react';
import { Hub, LinkBox, List, Row, Section } from '@zplayer/theme';
import { artOf } from '../format';
import { Data, useLong, type Ctx } from './common';

export function SpotifyRows({ ctx, playlists, label, onRemove }: { ctx: Ctx; playlists: PlaylistSummary[]; label: string; onRemove?: (id: string) => void }) {
  const t = useLong();
  return <List label={label}>
    {playlists.map((playlist, i) => <Row key={playlist.id} index={i} title={t(playlist.title)} art={artOf(playlist.artwork)}
      meta={playlist.owner ? `by ${playlist.owner}` : undefined} onClick={() => ctx.open({ kind: 'playlist', playlist })} onRemove={onRemove && (() => onRemove(playlist.id))} />)}
  </List>;
}

function Yours({ ctx }: { ctx: Ctx }) {
  const { library } = useLibraryContext();
  const { data } = useSpotifyPlaylists();
  return <Data state={data ? 'normal' : 'loading'} empty="">
    <p className="hub-note is-low">Spotify keeps these up to date. Open one and press play to see its songs</p>
    <Section title="your spotify playlists">
      {data?.saved.length ? <SpotifyRows ctx={ctx} label="your spotify playlists" playlists={data.saved} onRemove={id => ctx.run(() => library!.removeSpotifyPlaylist(id))} />
        : <p>play Release Radar, Discover Weekly or a daily mix in Spotify for half a minute, and it shows up here the next time ZPLAYER syncs</p>}
    </Section>
    <Section title="add a playlist">
      <p>in Spotify choose share, then copy link, and paste it here</p>
      <LinkBox label="playlist link" placeholder="open.spotify.com/playlist/…" onAdd={link => library!.addSpotifyPlaylist(link)} />
    </Section>
  </Data>;
}

/** Release Radar, Discover Weekly and other playlists Spotify makes: open, add and remove. */
export function SpotifyHub({ ctx }: { ctx: Ctx }) {
  return <Hub title="from spotify" items={[{ id: 'spotify', label: 'from spotify', render: () => <Yours ctx={ctx} /> }]}
    inputEnabled={ctx.inputEnabled} onBack={ctx.back} />;
}
