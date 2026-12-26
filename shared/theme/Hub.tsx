import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { BackButton } from './Controls';
import { Backdrop } from './Player';
import './hub.css';

export interface PivotItem {
  id: string;
  label: string;
  render: () => ReactNode;
}

type Direction = 'next' | 'prev';

/**
 * A Metro-style hub: huge lowercase title that bleeds off the edge, a looping strip of
 * pivot headers, and one content pane. Switch pivots with header clicks, arrow keys,
 * Ctrl+Tab, horizontal wheel / trackpad swipe, or click-and-drag.
 */
export function Hub({ title, items, initial = 0, brand, actions, background, footer, inputEnabled = true, onBack, subheader, onPivot, onEdge, plain, keepHeaders }: {
  title: string;
  items: PivotItem[];
  initial?: number;
  brand?: ReactNode;
  /** Small controls at the top right (for example the theme switch). */
  actions?: ReactNode;
  /** Image that fills the hub background (the playing song's album art). */
  background?: string;
  /** Pinned to the bottom (the mini player). */
  footer?: ReactNode;
  /** False while another view (now playing) covers the hub. */
  inputEnabled?: boolean;
  /** Shows the circled back button at the top left (detail hubs such as an artist). */
  onBack?: () => void;
  /** Rendered between the title and the pivot headers (for example the search box). */
  subheader?: ReactNode;
  /** Told which pivot is showing after every switch, so a menu elsewhere can follow. */
  onPivot?: (index: number) => void;
  /** Stepping past the first or last pivot calls this instead of looping, so a menu elsewhere can move on. */
  onEdge?: (delta: 1 | -1) => void;
  /** The app's own menu already lists the pivots: the big title names the current one and the headers go. */
  plain?: boolean;
  /** With `plain`: these pivots are not in the app's menu (search), so the title keeps its word and the headers stay. */
  keepHeaders?: boolean;
}) {
  const bare = plain && !keepHeaders;
  const [active, setActive] = useState(initial);
  const [direction, setDirection] = useState<Direction>('next');
  const [seq, setSeq] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const count = items.length;
  // Switching remounts the headers and the pane. If focus was in either, hand it to the new header.
  const refocus = useRef(false);
  const noteFocus = () => { refocus.current = !!document.activeElement?.closest('.pivot-strip, .pivot-pane') && !!rootRef.current?.contains(document.activeElement); };
  useLayoutEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    rootRef.current?.querySelector<HTMLElement>(bare ? '.pivot-pane' : '.pivot-header[aria-selected="true"]')?.focus({ preventScroll: true });
  }, [seq, bare]);

  const goTo = useCallback((index: number, dir: Direction) => {
    noteFocus();
    setActive(index);
    setDirection(dir);
    setSeq(s => s + 1);
  }, []);
  const latest = useRef({ active, onEdge });
  latest.current = { active, onEdge };
  const step = useCallback((delta: 1 | -1) => {
    const next = latest.current.active + delta;
    if (latest.current.onEdge && (next < 0 || next >= count)) return latest.current.onEdge(delta);
    if (count < 2) return; // nowhere to go, and showing the same pane again would reload it
    noteFocus();
    setActive((next + count) % count);
    setDirection(delta > 0 ? 'next' : 'prev');
    setSeq(s => s + 1);
  }, [count]);

  const pivotRef = useRef(onPivot);
  pivotRef.current = onPivot;
  useEffect(() => { if (seq) pivotRef.current?.(active); }, [seq, active]);

  usePivotInput(rootRef, step, inputEnabled);

  // The title slides left a step per pivot, but never so far that the word is gone: at most 55% of it
  // slides off, so the right-hand part always stays on screen.
  const wordRef = useRef<HTMLSpanElement>(null);
  const probeRef = useRef<HTMLElement>(null);
  const [cycle, setCycle] = useState<{ word: number; step: number } | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const word = wordRef.current?.offsetWidth;
      const step = probeRef.current?.offsetWidth;
      if (word && step) setCycle(previous => previous?.word === word && previous.step === step ? previous : { word, step });
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    if (wordRef.current) observer?.observe(wordRef.current);
    return () => observer?.disconnect();
  }, [title]);

  const item = items[active];
  if (!item) return null;
  const shift = plain ? 0 : cycle ? -Math.min(active * cycle.step, cycle.word * 0.55) : 0;
  const titleStyle = {
    '--title-x': cycle || plain ? `${shift}px` : `calc(${-active} * var(--title-step))`,
  } as CSSProperties;

  return <div className={`hub${plain ? ' is-plain' : ''}`} ref={rootRef}>
    <Backdrop src={background} variant="hub" />
    {onBack && <BackButton onClick={onBack} />}
    <header className="hub-head">
      <div className={`hub-bar${onBack ? ' clear-back' : ''}`} data-tauri-drag-region data-no-swipe>
        <span className="hub-lead">
          {brand && <span className="hub-brand t-meta">{brand}</span>}
        </span>
        {actions}
      </div>
      <h1 className="hub-title" style={titleStyle}>
        <span ref={wordRef}>{bare ? item.label : title}</span>
        <i className="hub-title-probe" ref={probeRef} aria-hidden="true" />
      </h1>
      {subheader && <div className="hub-sub">{subheader}</div>}
    </header>
    {!bare && <PivotStrip items={items} active={active} direction={direction} seq={seq} loop={!onEdge}
      onSelect={index => index !== active && goTo(index, 'next')} />}
    <div className="pivot-viewport">
      <section key={`${item.id}-${seq}`} className={`pivot-pane enter-${direction}`}
        {...bare ? { role: 'region', 'aria-label': item.label, tabIndex: -1 } : { role: 'tabpanel', id: `pane-${item.id}`, 'aria-labelledby': `tab-${item.id}` }}>
        {item.render()}
      </section>
    </div>
    {footer}
  </div>;
}

/** Headers loop: the active one is always first, the rest follow in order. Where stepping doesn't loop, they stay put. */
export function PivotStrip({ items, active, direction, seq, loop = true, onSelect }: {
  items: PivotItem[];
  active: number;
  direction: Direction;
  seq: number;
  loop?: boolean;
  onSelect: (index: number) => void;
}) {
  const ordered = items.map((_, i) => loop ? (active + i) % items.length : i);
  return <div key={seq} className={`pivot-strip enter-${direction}`} role="tablist">
    {ordered.map(index => {
      const pivot = items[index]!;
      const selected = index === active;
      return <button key={pivot.id} id={`tab-${pivot.id}`} role="tab" className="pivot-header"
        aria-selected={selected} aria-controls={`pane-${pivot.id}`} tabIndex={selected ? 0 : -1}
        onClick={() => onSelect(index)}>{pivot.label}</button>;
    })}
  </div>;
}

function isEditable(target: EventTarget | null) {
  return target instanceof HTMLElement
    && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
}

/* The swipe in progress. Kept outside the hook because a swipe's momentum outlives the page it left:
   without this the next page would take the rest of it as a second swipe. */
const swipe = { sum: 0, last: 0, quietUntil: 0, lockedUntil: 0 };

/**
 * Horizontal wheel / trackpad swipe anywhere in the app frame around `ref`: one step per gesture.
 * A gesture ends after 250 ms of quiet, or when the movement picks up again (momentum only slows down).
 */
export function useSwipe(ref: React.RefObject<HTMLElement | null>, step: (delta: 1 | -1) => void, enabled = true) {
  useEffect(() => {
    const area = ref.current?.closest<HTMLElement>('.shell') ?? ref.current;
    if (!area || !enabled) return;
    const onWheel = (event: WheelEvent) => {
      const dx = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.shiftKey ? event.deltaY : 0;
      if (!dx) return;
      const now = performance.now();
      const picksUp = now > swipe.lockedUntil && Math.abs(dx) > swipe.last + 8;
      swipe.last = Math.abs(dx);
      // Rows that scroll sideways themselves come first, until they reach their end.
      const row = event.target instanceof Element ? event.target.closest('.home-panorama, .home-nav, .qp-tiles') : null;
      const room = !row ? 0 : dx > 0 ? row.scrollWidth - row.clientWidth - row.scrollLeft : row.scrollLeft;
      if (room > 1) { swipe.sum = 0; swipe.quietUntil = now + 250; return; }
      event.preventDefault();
      if (now < swipe.quietUntil && !picksUp) { swipe.quietUntil = now + 250; return; }
      // Leftovers of an earlier, too small movement don't count.
      swipe.sum = Math.sign(swipe.sum) === Math.sign(dx) ? swipe.sum + dx : dx;
      if (Math.abs(swipe.sum) > 60) {
        step(swipe.sum > 0 ? 1 : -1);
        swipe.sum = 0;
        swipe.quietUntil = now + 250;
        swipe.lockedUntil = now + 350;
      } else swipe.quietUntil = 0;
    };
    area.addEventListener('wheel', onWheel, { passive: false });
    return () => area.removeEventListener('wheel', onWheel);
  }, [ref, step, enabled]);
}

/** Keyboard, wheel and drag input for a hub. Drag offset is written to CSS vars, not React state. */
function usePivotInput(rootRef: React.RefObject<HTMLDivElement | null>, step: (delta: 1 | -1) => void, enabled: boolean) {
  useSwipe(rootRef, step, enabled);
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !enabled) return;

    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isEditable(event.target)) return;
      if (event.key === 'Tab' && event.ctrlKey) {
        event.preventDefault();
        step(event.shiftKey ? -1 : 1);
        return;
      }
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key === 'ArrowRight') { event.preventDefault(); step(1); }
      if (event.key === 'ArrowLeft') { event.preventDefault(); step(-1); }
    };

    // Click-and-drag / touch swipe.
    let start: { x: number; y: number; id: number } | null = null;
    let dragging = false;
    let lastX = 0;
    let lastT = 0;
    let velocity = 0;
    let suppressClick = false;
    const setDrag = (dx: number) => {
      root.style.setProperty('--drag', `${dx}px`);
      root.style.setProperty('--drag-fade', String(1 - Math.min(Math.abs(dx) / root.clientWidth, 1) * .6));
    };
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || isEditable(event.target)) return;
      if (event.target instanceof Element && event.target.closest('[data-no-swipe]')) return;
      start = { x: event.clientX, y: event.clientY, id: event.pointerId };
      dragging = false;
      lastX = event.clientX;
      lastT = event.timeStamp;
      velocity = 0;
    };
    const onMove = (event: PointerEvent) => {
      if (!start || event.pointerId !== start.id) return;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      if (!dragging) {
        if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { start = null; return; }
        if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
        dragging = true;
        root.setPointerCapture(event.pointerId);
        root.classList.add('is-dragging');
        window.getSelection()?.removeAllRanges();
      }
      const dt = event.timeStamp - lastT;
      if (dt > 0) velocity = (event.clientX - lastX) / dt;
      lastX = event.clientX;
      lastT = event.timeStamp;
      setDrag(dx);
    };
    const onUp = (event: PointerEvent) => {
      if (!start || event.pointerId !== start.id) return;
      const dx = event.clientX - start.x;
      start = null;
      if (!dragging) return;
      dragging = false;
      root.classList.remove('is-dragging');
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 0);
      setDrag(0);
      const threshold = Math.min(140, root.clientWidth * .18);
      if (event.type === 'pointerup' && (Math.abs(dx) > threshold || Math.abs(velocity) > .6)) step(dx < 0 ? 1 : -1);
    };
    const onClick = (event: MouseEvent) => {
      if (suppressClick) { event.preventDefault(); event.stopPropagation(); }
    };

    window.addEventListener('keydown', onKey);
    root.addEventListener('pointerdown', onDown);
    root.addEventListener('pointermove', onMove);
    root.addEventListener('pointerup', onUp);
    root.addEventListener('pointercancel', onUp);
    root.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      root.removeEventListener('pointerdown', onDown);
      root.removeEventListener('pointermove', onMove);
      root.removeEventListener('pointerup', onUp);
      root.removeEventListener('pointercancel', onUp);
      root.removeEventListener('click', onClick, true);
    };
  }, [rootRef, step, enabled]);
}
