import { useEffect, useState } from 'react';
import type { PlaylistSummary } from '@zplayer/library';
import { useUpNext } from '@zplayer/library/react';
import type { UpNextPanel } from '@zplayer/theme';
import { artOf, artistNames } from './format';
import type { Action } from './routes';

/** Below this the list doesn't fit beside the song. */
const WIDE = '(min-width: 1101px)';

/** Up next for now playing. It starts hidden every time now playing opens. */
export function useUpNextPanel({ enabled, wide, action, openPlaylist }: {
  /** Now playing is showing. */
  enabled: boolean;
  /** A TV has room beside the song, whatever width it reports. */
  wide?: boolean;
  action: Action;
  openPlaylist: (playlist: PlaylistSummary) => void;
}): UpNextPanel & { /** Closes a list that lies over the song. True when it did. */ close: () => boolean } {
  const next = useUpNext(enabled);
  const [fits, setFits] = useState(() => matchMedia(WIDE).matches);
  useEffect(() => {
    const query = matchMedia(WIDE);
    const read = () => setFits(query.matches);
    query.addEventListener('change', read);
    return () => query.removeEventListener('change', read);
  }, []);
  const beside = wide || fits;
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [enabled, beside]);
  const { source } = next;
  return {
    layout: beside ? 'beside' : 'over',
    open,
    onToggle: () => setOpen(!open),
    close: () => {
      if (beside || !open) return false;
      setOpen(false);
      return true;
    },
    status: next.status,
    items: next.songs.map(song => ({ id: song.id, title: song.title, artist: artistNames(song), art: artOf(song.album.artwork) })),
    from: source?.title,
    onFrom: source && (() => openPlaylist(source)),
    onPick: index => { const song = next.songs[index]; if (song) action(() => next.play(song)); },
    onRetry: next.retry,
    onClear: () => action(next.clear),
    resting: next.retryAfter !== undefined,
  };
}
