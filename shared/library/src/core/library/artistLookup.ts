import type { ArtistRef, Song } from '../model';

/**
 * Opens the artist of the song on now playing. Finding the artist can take a request, and a rate limit
 * can hold that up for minutes, so an answer only counts for the latest tap, while its song still shows.
 */
export function createArtistLookup({ find, shown, open }: {
  find: (song: Song) => Promise<ArtistRef | undefined>;
  /** The song now playing shows; undefined while it is closed. */
  shown: () => Song | undefined;
  open: (artist: ArtistRef, song: Song) => void;
}) {
  let turn = 0;
  let asking: string | undefined;
  return {
    async tap(song: Song): Promise<void> {
      if (asking === song.id) return;
      const mine = (turn += 1);
      asking = song.id;
      try {
        const artist = await find(song);
        if (mine === turn && artist && shown()?.id === song.id) open(artist, song);
      } catch (error) {
        if (mine === turn) throw error;
      } finally {
        if (mine === turn) asking = undefined;
      }
    },
    /** Now playing closed, or its song changed: whatever is still being asked no longer matters. */
    cancel() {
      turn += 1;
      asking = undefined;
    },
  };
}
