import { useArtist, useArtistReleases } from '@zplayer/library/react';
import { ActionButton, DataView, DetailPage, List, PlayIcon, Section } from '@zplayer/theme';
import { artOf } from '../format';
import { AlbumRows, Infinite, SongRows, type Ctx } from './common';

/** Any artist: your songs by them, grouped by album, then the albums and singles Spotify lists. */
export function ArtistPage({ ctx, id, name, artwork }: { ctx: Ctx; id: string; name: string; artwork?: string }) {
  const artist = useArtist(id);
  const releases = useArtistReleases(id);
  const page = artist.data;
  const picture = artwork ?? page?.albums[0]?.album.artwork;
  const count = page?.artist.songCount;
  return <DetailPage onBack={ctx.back} background={picture} art={artOf(picture)} kicker="artist"
    title={page?.artist.name ?? name}
    meta={artist.loading || artist.error ? undefined : count ? `${count} ${count === 1 ? 'song' : 'songs'} in your library` : 'no songs in your library'}
    actions={<ActionButton icon={<PlayIcon />} label="play" onClick={() => ctx.action(() => ctx.engine.playContext(`spotify:artist:${id}`))} />}>
    {/* your songs come from this device, so they show at once and without a connection */}
    <DataView state={artist.loading ? 'loading' : 'normal'} empty="">
      {page?.albums.map(group => <Section key={group.album.id} title={group.album.name.toLowerCase()}>
        <List label={group.album.name}>
          <SongRows ctx={ctx} songs={group.songs} />
        </List>
        <button type="button" className="text-link more"
          onClick={() => ctx.open({ kind: 'album', id: group.album.id, name: group.album.name, artwork: group.album.artwork })}>
          open album
        </button>
      </Section>)}
      <Section title="albums and singles">
        <Infinite list={releases} label="albums and singles" empty="Spotify lists no albums or singles by this artist">
          {albums => <AlbumRows ctx={ctx} albums={albums} withArtist={false} />}
        </Infinite>
      </Section>
    </DataView>
  </DetailPage>;
}
