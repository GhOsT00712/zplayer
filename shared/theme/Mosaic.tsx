import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { BackButton, RoundButton } from './Controls';
import { HeartIcon, NextIcon, PauseIcon, PlayIcon, PreviousIcon } from './Icons';
import { useLayer } from './layer';
import { formatTime, type PlayerControls, type TrackInfo } from './Player';
import './mosaic.css';

/**
 * Full-screen mode: a wall of album covers in mixed sizes, greyscale and tinted with the accent
 * (dark or light with the theme), with the current song in the bottom-left corner. Covers keep flipping to new ones at random. The current album
 * fills the largest tiles.
 * Controls, the back button and the pointer hide after a few idle seconds.
 */

interface Tile { x: number; y: number; span: number; cover: number; next?: number; ready?: boolean }
const NOW = -1; // tile shows the current album

/** Tiles that touch tile `t` (sides or corners). */
const touching = (tiles: Tile[], t: Tile) => tiles.filter(o => o !== t
  && o.x < t.x + t.span + 1 && t.x < o.x + o.span + 1 && o.y < t.y + t.span + 1 && t.y < o.y + o.span + 1);

/** Prefer less common covers and avoid neighbouring duplicates when possible. */
function pickCover(tiles: Tile[], t: Tile, coverCount: number, avoid: number) {
  // `avoid`: the playing album, which already fills the big tiles
  const near = new Set([...touching(tiles, t).map(o => o.next ?? o.cover), avoid]);
  const seen = new Array<number>(coverCount).fill(0);
  tiles.forEach(o => { if (o.cover >= 0 && o !== t) seen[o.cover]!++; });
  let best: number[] = []; let min = Infinity;
  for (let c = 0; c < coverCount; c++) {
    if (near.has(c) || c === t.cover) continue;
    if (seen[c]! < min) { min = seen[c]!; best = [c]; } else if (seen[c] === min) best.push(c);
  }
  // In small libraries allow a neighbouring cover, then the playing album, but never the same image.
  if (!best.length) {
    for (let c = 0; c < coverCount; c++) if (c !== t.cover && c !== avoid) best.push(c);
    if (!best.length && avoid >= 0 && avoid !== t.cover) best.push(avoid);
  }
  return best[Math.floor(Math.random() * best.length)] ?? t.cover;
}

/** Pack a fresh arrangement of squares each time the wall opens. */
function packWall(cols: number, rows: number, coverCount: number, avoid: number): Tile[] {
  const used = Array.from({ length: rows }, () => new Array<boolean>(cols).fill(false));
  const fits = (x: number, y: number, s: number) => {
    for (let dy = 0; dy < s; dy++) for (let dx = 0; dx < s; dx++) {
      if (y + dy >= rows || x + dx >= cols || used[y + dy]![x + dx]) return false;
    }
    return true;
  };
  const tiles: Tile[] = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    if (used[y]![x]) continue;
    const roll = Math.random();
    let span = roll < .03 ? 4 : roll < .1 ? 3 : roll < .34 ? 2 : 1;
    while (span > 1 && !fits(x, y, span)) span--;
    for (let dy = 0; dy < span; dy++) for (let dx = 0; dx < span; dx++) used[y + dy]![x + dx] = true;
    const tile: Tile = { x, y, span, cover: -2 };
    tiles.push(tile);
  }
  // The current album takes the two biggest tiles away from the bottom-left card.
  const big = tiles.map((t, i) => ({ t, i }))
    .filter(({ t }) => t.span >= 2 && !(t.x < cols * .4 && t.y > rows * .55))
    .sort((a, b) => b.t.span - a.t.span || a.i - b.i);
  big.slice(0, 2).forEach(({ i }) => { tiles[i]!.cover = NOW; });
  // Big tiles first, so the largest squares get the widest choice.
  [...tiles].sort((a, b) => b.span - a.span).forEach(t => { if (t.cover !== NOW) t.cover = pickCover(tiles, t, coverCount, avoid); });
  return tiles;
}

/** data-motion on <html>: "reduced" stops motion, "full" keeps it whatever the system says, unset follows the system. */
const reducedMotion = () => {
  const motion = document.documentElement.dataset.motion;
  return motion === 'reduced' || (motion !== 'full' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
};

function useViewport() {
  const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return size;
}

/** How to make the window full screen. The default uses the browser's Fullscreen API. */
export interface FullscreenAdapter {
  enter: () => Promise<void>;
  exit: () => Promise<void>;
  /** Called when the platform leaves full screen by itself (Esc in a browser). Returns an unsubscribe. */
  onExternalExit?: (exit: () => void) => () => void;
}

const documentFullscreen: FullscreenAdapter = {
  enter: async () => { if (!document.fullscreenElement) await document.documentElement.requestFullscreen?.(); },
  exit: async () => { if (document.fullscreenElement) await document.exitFullscreen(); },
  onExternalExit: exit => {
    let entered = false;
    const onChange = () => { if (document.fullscreenElement) entered = true; else if (entered) exit(); };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  },
};

const CoverTile = memo(function CoverTile({ tile, src, incoming, updateTile }: {
  tile: Tile; src?: string; incoming?: string; updateTile: (tile: Tile, replacement: Tile) => void;
}) {
  const cls = `mosaic-tile${tile.cover === NOW ? ' is-now' : ''}${tile.ready ? ' is-flip' : ''}`;
  const next = tile.next;
  return <div className={cls} style={{ '--x': tile.x, '--y': tile.y, '--s': tile.span } as CSSProperties}>
    <img key={tile.cover} src={src} alt="" draggable={false} />
    {next !== undefined && <img key={next} className="incoming" src={incoming} alt="" draggable={false}
      onLoad={() => updateTile(tile, { ...tile, ready: true })}
      onError={() => updateTile(tile, { ...tile, next: undefined, ready: false })}
      onAnimationEnd={() => updateTile(tile, { ...tile, cover: next, next: undefined, ready: false })} />}
  </div>;
});

// Playback progress changes twice a second. Only artwork, layout and flips affect the wall.
const MosaicWall = memo(function MosaicWall({ source, art, w, h, cell }: {
  source: string[]; art: string; w: number; h: number; cell: number;
}) {
  const covers = useMemo(() => source.length ? [...new Set(source)] : [art], [source, art]);
  const cols = Math.ceil(w / cell);
  const rows = Math.ceil(h / cell);
  // The playing album stays out of the small tiles. Read through a ref so a song change
  // doesn't repack the wall; flips keep it out from then on.
  const playingRef = useRef(-2);
  playingRef.current = covers.indexOf(art);
  const initial = useMemo(() => packWall(cols, rows, covers.length, playingRef.current), [cols, rows, covers.length]);
  const [tiles, setTiles] = useState(initial);
  useEffect(() => { setTiles(initial); }, [initial]);
  const tilesRef = useRef(tiles);
  tilesRef.current = tiles;

  // Preload the second face before turning. Only an animation completion commits the swap.
  const updateTile = useCallback((tile: Tile, replacement: Tile) => {
    setTiles(wall => wall.map(t => t === tile ? replacement : t));
  }, []);

  useEffect(() => {
    if (covers.length < 2) return;
    let last: Tile | undefined;
    let timer: number;
    const flipOne = () => {
      const wall = tilesRef.current;
      if (!reducedMotion()) {
        const available = wall.filter(t => t.cover !== NOW && t.next === undefined && (t.x !== last?.x || t.y !== last?.y));
        const tile = available[Math.floor(Math.random() * available.length)];
        if (tile) {
          const next = pickCover(wall, tile, covers.length, playingRef.current);
          if (next !== tile.cover) {
            last = tile;
            updateTile(tile, { ...tile, next });
          }
        }
      }
      timer = window.setTimeout(flipOne, 350 + Math.random() * 850);
    };
    timer = window.setTimeout(flipOne, 700 + cols * 22 + Math.random() * 500);
    return () => window.clearTimeout(timer);
  }, [initial, cols, covers.length, updateTile]);

  return <div className="mosaic-wall" aria-hidden="true">
    {tiles.map((tile, i) => <CoverTile key={tile.cover === NOW ? i + '-' + art : i} tile={tile}
      src={tile.cover === NOW ? art : covers[tile.cover]}
      incoming={tile.next === undefined ? undefined : covers[tile.next]} updateTile={updateTile} />)}
  </div>;
});

export function Mosaic({ track, covers: source, controls, onClose, fullscreen = documentFullscreen, idleMs = 3000, viewport, expandedControls, modal = true, exitHint = 'full screen · esc to exit' }: {
  track: TrackInfo;
  /** Cover art to build the wall from (your liked songs' and playlists' albums). */
  covers: string[];
  controls: PlayerControls;
  onClose: () => void;
  fullscreen?: FullscreenAdapter;
  idleMs?: number;
  viewport?: { w: number; h: number };
  expandedControls?: boolean;
  /** False when another layer (the phone's lock screen) holds the wall and takes the focus itself. */
  modal?: boolean;
  exitHint?: string;
}) {
  const [idle, setIdle] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useLayer(ref, modal);
  const windowSize = useViewport();
  const { w, h } = viewport ?? windowSize;
  const cell = Math.round(Math.max(44, Math.min(96, w / 22)));

  // Hide the controls and pointer after inactivity.
  const idleTimer = useRef(0);
  const wake = useCallback(() => {
    setIdle(false);
    window.clearTimeout(idleTimer.current);
    idleTimer.current = window.setTimeout(() => setIdle(true), idleMs);
  }, [idleMs]);
  useEffect(() => {
    wake();
    window.addEventListener('pointermove', wake);
    window.addEventListener('pointerdown', wake); // a tap on a touch screen doesn't move
    window.addEventListener('keydown', wake);
    return () => { window.removeEventListener('pointermove', wake); window.removeEventListener('pointerdown', wake); window.removeEventListener('keydown', wake); window.clearTimeout(idleTimer.current); };
  }, [wake]);

  // Real full screen where the platform allows it; leaving it from outside closes the mode.
  useEffect(() => {
    const unsubscribe = fullscreen.onExternalExit?.(onClose);
    fullscreen.enter().catch(() => { /* not allowed here: stay in-window */ });
    return () => {
      unsubscribe?.();
      fullscreen.exit().catch(() => {});
    };
  }, [fullscreen, onClose]);

  const progress = track.durationMs ? controls.positionMs / track.durationMs : 0;

  return <div ref={ref} tabIndex={-1} className={`mosaic${idle ? ' is-idle' : ''}`} role={modal ? 'dialog' : undefined}
    aria-modal={modal || undefined} aria-label={modal ? 'Full screen' : undefined} style={{ '--cell': `${cell}px` } as CSSProperties}>
    <MosaicWall source={source} art={track.art} w={w} h={h} cell={cell} />
    <div className="mosaic-tint" />
    <div className="mosaic-shade" />

    <BackButton onClick={onClose} label="Exit full screen" />
    <span className="t-meta mosaic-hint">{exitHint}</span>

    <section className="mosaic-card" key={track.title} aria-live="polite">
      <img className="mosaic-art" src={track.art} alt={`${track.album} cover`} />
      <div className="mosaic-copy">
        <span className="mosaic-artist truncate">{track.artist}</span>
        <span className="mosaic-album truncate">{track.album}</span>
        <span className="mosaic-title">{track.title}</span>
        {expandedControls && controls.onSeek
          ? <input className="seek" type="range" aria-label="Seek" aria-valuetext={`${formatTime(controls.positionMs)} of ${formatTime(track.durationMs)}`} min={0} max={track.durationMs || 1}
              step={1000} value={controls.positionMs} style={{ '--p': progress } as CSSProperties}
              onChange={event => controls.onSeek?.(+event.target.value)} />
          : <span className="mosaic-progress" style={{ '--p': progress } as CSSProperties} />}
        <div className="mosaic-controls">
          <RoundButton label="previous" onClick={controls.onPrevious} size="sm"><PreviousIcon /></RoundButton>
          <RoundButton label={controls.playing ? 'pause' : 'play'} onClick={controls.onToggle} size="sm">
            {controls.playing ? <PauseIcon /> : <PlayIcon />}
          </RoundButton>
          <RoundButton label="next" onClick={controls.onNext} size="sm"><NextIcon /></RoundButton>
          {expandedControls && controls.onLike && <RoundButton label="like" title={controls.liked ? 'unlike' : 'like'}
            onClick={controls.onLike} size="sm" active={controls.liked}><HeartIcon filled={controls.liked} /></RoundButton>}
        </div>
      </div>
    </section>
  </div>;
}
