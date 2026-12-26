import type { NewRelease } from '@zplayer/library';
import { useNewMusic } from '@zplayer/library/react';
import { Hub, List, Row, type PivotItem } from '@zplayer/theme';
import { artOf, artistNames, newMusicEmpty, releasedOn } from '../format';
import { Data, useLong, type Ctx } from './common';

const open = (ctx: Ctx, { album }: NewRelease) => () => ctx.open({ kind: 'album', id: album.id, name: album.name, artwork: album.artwork });

function YourArtists({ ctx }: { ctx: Ctx }) {
  const music = useNewMusic();
  const t = useLong();
  const releases = music?.releases ?? [];
  const empty = newMusicEmpty(music, ctx.sync.error);
  return <Data state={releases.length ? 'normal' : empty ? 'empty' : 'loading'} empty={empty ?? ''}>
    <List label="new from your artists">
      {releases.map((release, i) => <Row key={release.album.id} index={i} title={t(release.album.name)} art={artOf(release.album.artwork)}
        meta={`${artistNames(release.album)} · ${releasedOn(release)}`} onClick={open(ctx, release)} />)}
    </List>
  </Data>;
}

/** Every recent release by the user's artists, newest first. */
export function NewMusicHub({ ctx }: { ctx: Ctx }) {
  const pivots: PivotItem[] = [{ id: 'artists', label: 'your artists', render: () => <YourArtists ctx={ctx} /> }];
  return <Hub title="new music" items={pivots} inputEnabled={ctx.inputEnabled} onBack={ctx.back} />;
}
