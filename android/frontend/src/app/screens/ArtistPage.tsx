import { isNameOnly } from '@zplayer/library';
import { useArtist, useArtistReleases } from '@zplayer/library/react';
import { ActionButton, DetailPage, EmptyState, List, PlayIcon, Section } from '@zplayer/theme';
import { artOf } from '../format';
import { AlbumRows, Data, Infinite, SongRows, useLong, type Ctx } from './common';

/** Any artist: your songs by them, grouped by album, then the albums and singles Spotify lists. */
export function ArtistPage({ ctx, id, name, artwork }: { ctx: Ctx; id: string; name: string; artwork?: string }) {
  const artist = useArtist(id);
  const releases = useArtistReleases(id);
  const t = useLong();
  // a song liked before its artist was looked up: your songs still show, but Spotify can't be asked
  const known = !isNameOnly(id);
  const page = artist.data;
  const picture = artwork ?? page?.albums[0]?.album.artwork;
  const count = page?.artist.songCount;
  return <DetailPage onBack={ctx.back} background={picture} art={artOf(picture)} kicker="artist"
    title={t(page?.artist.name ?? name)}
    meta={artist.loading || artist.error ? undefined : count ? `${count} ${count === 1 ? 'song' : 'songs'} in your library` : 'no songs in your library'}
    actions={known && <ActionButton icon={<PlayIcon />} label="play" onClick={() => ctx.run(() => ctx.engine.playContext(`spotify:artist:${id}`))} />}>
    {/* your songs come from this device, so they show at once and without a connection */}
    <Data state={artist.loading ? 'loading' : 'normal'} empty="">
      {page?.albums.map(group => <Section key={group.album.id} title={t(group.album.name).toLowerCase()}>
        <List label={group.album.name}>
          <SongRows ctx={ctx} songs={group.songs} />
        </List>
        <button type="button" className="text-link more"
          onClick={() => ctx.open({ kind: 'album', id: group.album.id, name: group.album.name, artwork: group.album.artwork })}>
          open album
        </button>
      </Section>)}
      <Section title="albums and singles">
        {known
          ? <Infinite list={releases} label="albums and singles" empty="Spotify lists no albums or singles by this artist">
              {albums => <AlbumRows ctx={ctx} albums={albums} withArtist={false} />}
            </Infinite>
          : <EmptyState>Spotify's albums aren't available for this artist</EmptyState>}
      </Section>
    </Data>
  </DetailPage>;
}
