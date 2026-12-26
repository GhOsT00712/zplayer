import type { CSSProperties } from 'react';

export interface UpNextItem { id: string; title: string; artist: string; art: string }

export interface UpNextListProps {
  items: UpNextItem[];
  status: 'loading' | 'ready' | 'failed';
  /** Name of the playlist the songs come from; leave out when it isn't one or isn't known. */
  from?: string;
  /** Open that playlist's page. */
  onFrom?: () => void;
  onPick: (index: number) => void;
  onRetry: () => void;
  /** Take every song off the list. */
  onClear: () => void;
  /** Spotify asked for a pause: the list comes back by itself, so there is nothing to press. */
  resting?: boolean;
}

/** The up next button's list: beside the song in a wide window or on a TV, over it in a narrow window. */
export interface UpNextPanel extends UpNextListProps { open: boolean; onToggle: () => void; layout: 'beside' | 'over' }

/** "from <playlist>", under the up next heading. Opens the playlist. */
export function UpNextFrom({ from, onFrom }: Pick<UpNextListProps, 'from' | 'onFrom'>) {
  return from ? <button type="button" className="next-from" onClick={onFrom} aria-label={`from ${from}, open playlist`}>
    <span className="truncate">from <b>{from}</b></span>
  </button> : null;
}

/** The song playing, then the heading of the ones after it with its clear button. */
export function UpNextPlaying({ track, items, onClear }: Pick<UpNextListProps, 'items' | 'onClear'> & { track: { title: string; artist: string; art: string } }) {
  return <>
    <p className="t-meta pane-label">playing</p>
    <div className="next-row is-active">
      <img src={track.art} alt="" />
      <span className="next-copy"><span className="next-title truncate">{track.title}</span><span className="t-meta truncate">{track.artist}</span></span>
    </div>
    <div className="next-head">
      <p className="t-meta pane-label">next</p>
      {items.length > 0 && <button type="button" className="text-link next-clear" aria-label="clear up next" onClick={onClear}>clear</button>}
    </div>
  </>;
}

/** The next songs, or why there are none. */
export function UpNextList({ items, status, onPick, onRetry, resting }: UpNextListProps) {
  return <>
    {items.length ? <ol className="now-next-list">
      {items.map((item, i) => <li key={item.id} style={{ '--i': i } as CSSProperties}>
        <button type="button" className="next-row" onClick={() => onPick(i)}>
          <img src={item.art} alt="" />
          <span className="next-copy">
            <span className="next-title truncate">{item.title}</span>
            <span className="t-meta truncate">{item.artist}</span>
          </span>
        </button>
      </li>)}
    </ol> : <div className="next-state" role="status">
      {status === 'loading' ? <p>loading…</p> : status === 'ready' ? <p>nothing up next</p> : <>
        <p>couldn't load what's next</p>
        {resting ? <p>Spotify asked for a short break. It loads again by itself</p>
          : <button type="button" className="text-link" onClick={onRetry}>try again</button>}
      </>}
    </div>}
  </>;
}
