import { useEffect, useState } from 'react';
import type { PlaylistSummary } from '@zplayer/library';
import { useUpNext } from '@zplayer/library/react';
import type { UpNextPanel } from '@zplayer/theme';
import { artOf, artistNames } from './format';
import type { Action } from './routes';

const KEY = 'zplayer-up-next';
/** Below this the list doesn't fit beside the song. */
const WIDE = '(min-width: 1101px)';

function saved() {
  try { return localStorage.getItem(KEY) === 'open'; } catch { return false; }
}

/**
 * Up next for now playing. Beside the song it stays as the user left it, also after a restart; over the song it
 * starts hidden every time now playing opens.
 */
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
  const [shown, setShown] = useState(saved);
  const [over, setOver] = useState(false);
  useEffect(() => { setOver(false); }, [enabled, beside]);
  const { source } = next;
  return {
    layout: beside ? 'beside' : 'over',
    open: beside ? shown : over,
    onToggle: () => {
      if (!beside) return setOver(!over);
      setShown(!shown);
      try { localStorage.setItem(KEY, shown ? 'hidden' : 'open'); } catch { /* storage unavailable */ }
    },
    close: () => {
      if (beside || !over) return false;
      setOver(false);
      return true;
    },
    status: next.status,
    items: next.songs.map(song => ({ id: song.id, title: song.title, artist: artistNames(song), art: artOf(song.album.artwork) })),
    from: source?.title,
    onFrom: source && (() => openPlaylist(source)),
    onPick: index => { const song = next.songs[index]; if (song) action(() => next.play(song)); },
    onRetry: next.retry,
    resting: next.retryAfter !== undefined,
  };
}
