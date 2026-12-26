import { useEffect, useLayoutEffect, useRef } from 'react';
import { exit, onBackButtonPress } from '@tauri-apps/api/app';
import { isTauri } from '@tauri-apps/api/core';

const root = () => document.querySelector('.mosaic') ?? document.querySelector('.now') ?? document;
const primary = () => root().querySelector<HTMLElement>(
  '.mosaic-controls button:nth-child(2), .now-controls button:nth-child(3), ' +
  '.route:not([hidden]) input[type=search], .route:not([hidden]) [aria-selected=true], .route:not([hidden]) .qp-tile, ' +
  '.route:not([hidden]) .pivot-pane button:enabled, .route:not([hidden]) .page-actions button:enabled, .route:not([hidden]) .page-body button:enabled, .route:not([hidden]) .text-page-body button:enabled, .pair button:enabled'
) ?? root().querySelector<HTMLElement>('button:enabled:not(.home-strip)');

function focus(el?: HTMLElement | null) {
  if (!el) return;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

let left: HTMLElement | undefined;
function toStrip(from: HTMLElement) {
  if (from.matches('.home-strip') || root() !== document) return;
  left = from;
  focus(document.querySelector<HTMLElement>('.home-strip'));
}

// Prefer adjacent controls in the same row/column, including tiles spanning two cells.
function move(from: HTMLElement, key: string) {
  const horizontal = key === 'ArrowRight' || key === 'ArrowLeft';
  const sign = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : -1;
  if (horizontal && from instanceof HTMLInputElement && from.type === 'range') {
    const value = Math.min(+from.max, Math.max(0, +from.value + sign * 10000));
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(from, String(value));
    from.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }
  if (from.matches('.home-strip') && key === 'ArrowRight' && left?.offsetWidth) return focus(left);
  if (from.matches('.mosaic .seek') && key === 'ArrowDown') {
    focus(document.querySelector<HTMLElement>('.mosaic-controls button:nth-child(2)'));
    return;
  }
  const row = from.closest('li');
  if (row && from.matches('.row, .row-heart')) {
    if (horizontal) {
      // Right past the end of a row is the short way to the player bar, however long the list is.
      const player = document.querySelector<HTMLElement>('.mini-controls button:nth-child(2)');
      if (sign < 0) return from.matches('.row') ? toStrip(from) : focus(row.querySelector<HTMLElement>('.row'));

      focus((from.matches('.row') ? row.querySelector<HTMLElement>('.row-heart') : null) ?? player);
      return;
    }
    const adjacent = sign > 0 ? row.nextElementSibling : row.previousElementSibling;
    const peer = adjacent?.querySelector<HTMLElement>(from.matches('.row') ? '.row:enabled' : '.row-heart:enabled');
    if (peer) return focus(peer);
  }
  // Up and Down go through the whole scrolling page before leaving it for the menu or the player bar.
  const pane = horizontal ? null : from.closest<HTMLElement>(panes);
  const next = (pane && nearest(from, pane, horizontal, sign)) ?? nearest(from, root(), horizontal, sign);
  // Left of up next there is often nothing level with the row: go to the play button.
  if (!next && key === 'ArrowLeft' && from.closest('.now-next')) return focus(primary());
  // Past the left edge of any page is the strip that goes home, and Right goes back to where the remote was.
  if (!next && key === 'ArrowLeft') return toStrip(from);
  // Coming to the pivot headers from above or below means the one that is showing, not the nearest.
  focus(!horizontal && next?.matches('.pivot-header') ? next.parentElement!.querySelector<HTMLElement>('[aria-selected=true]') : next);
}

const panes = '.pivot-pane, .page-scroll, .text-page-scroll, .now-next-scroll';

/**
 * Pressing retry, or the end of a rate limit, removes the button the remote is on. The focus then waits where
 * the list is and moves to its first button, a row or another retry, instead of jumping to the top of the page.
 */
function keepPlace() {
  let place: HTMLElement | null = null;
  let above: HTMLElement | null = null;
  const settle = () => {
    if (!place?.offsetWidth) return false;
    const target = above?.isConnected ? above : place.querySelector<HTMLElement>('button.next-row') ?? place.querySelector<HTMLElement>('button:enabled');
    if (target) focus(target);
    else {
      place.tabIndex = -1;
      place.focus({ preventScroll: true });
    }
    return true;
  };
  return {
    /** A page whose list is not there yet: the focus waits in it for the first row. False when there is nothing to wait for. */
    awaitRows() {
      const pane = document.querySelector<HTMLElement>('.route:not([hidden]) .pivot-pane[role=region]');
      if (!pane?.offsetWidth || pane.querySelector('button:enabled') || pane.closest('.route')!.querySelector('input[type=search]')) return false;
      place = pane;
      above = null;
      return settle();
    },
    note(el: HTMLElement) {
      if (el === place) return;
      const button = el.matches('.state-msg button, .loading-row button');
      place = button ? el.closest<HTMLElement>('.section, .pivot-pane, .page-body') : el.closest<HTMLElement>('.now-next'); // a played song leaves the list
      above = button ? el.closest('li')?.previousElementSibling?.querySelector<HTMLElement>('.row') ?? null : null;
    },
    /** The page changed: true when the lost focus was put back in its place. */
    changed() {
      const at = document.activeElement;
      return (at === document.body || (!!at && at === place)) && settle();
    },
  };
}

/** Back in a scrolled list goes to its first row. True when it did, so the page stays open. */
function toTop() {
  const el = document.activeElement;
  const pane = root() === document && el?.closest('li') ? el.closest<HTMLElement>('.pivot-pane, .page-scroll') : null;
  const first = pane?.querySelector<HTMLElement>('.row:enabled');
  if (!pane || !first || first === el || pane.scrollTop < 100) return false;
  pane.scrollTop = 0;
  focus(first);
  return true;
}

function nearest(from: HTMLElement, within: ParentNode, horizontal: boolean, sign: number) {
  const a = from.getBoundingClientRect();
  let best: HTMLElement | undefined;
  let score = Infinity;
  for (const el of within.querySelectorAll<HTMLElement>('button:enabled,input:enabled')) {
    if (el === from || !el.offsetWidth || el.closest('[hidden]')) continue;
    // Coming from outside a scrolling page, only what is on screen counts.
    const pane = el.closest(panes);
    if (pane && !pane.contains(from)) {
      const view = pane.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      if (box.bottom <= view.top || box.top >= view.bottom) continue;
    }
    const b = el.getBoundingClientRect();
    const dx = (b.left + b.right - a.left - a.right) / 2;
    const dy = (b.top + b.bottom - a.top - a.bottom) / 2;
    const forward = sign * (horizontal ? dx : dy);
    if (forward < 2) continue;
    const gap = horizontal ? Math.max(0, a.top - b.bottom, b.top - a.bottom)
      : Math.max(0, a.left - b.right, b.left - a.right);
    const cross = Math.abs(horizontal ? dy : dx);
    if (horizontal && gap > 0) continue;
    // Beside, not above or below: a small tile next to a big one shares its rows.
    if (!horizontal && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > Math.min(a.height, b.height) / 2) continue;
    const distance = forward + cross * .25 + gap * 3;
    if (distance < score) { best = el; score = distance; }
  }
  return best;
}

export function useRemote(layer: string, back: () => boolean, media: (key: string) => void, enabled = true, beforeExit?: () => Promise<void>) {
  const handlers = useRef({ back, media, beforeExit });
  handlers.current = { back, media, beforeExit };
  const saved = useRef(new Map<string, HTMLElement>());
  useLayoutEffect(() => {
    if (!enabled) return;
    const memory = saved.current;
    const kept = keepPlace();
    const previous = memory.get(layer);
    const remember = () => {
      const el = document.activeElement;
      if (!(el instanceof HTMLElement) || el === document.body) return;
      memory.set(layer, el);
      kept.note(el);
    };
    document.addEventListener('focusin', remember);
    const frame = requestAnimationFrame(() => {
      if (previous?.offsetWidth) focus(previous);
      else if (root() !== document || !kept.awaitRows()) focus(primary());
    });
    const observer = new MutationObserver(() => {
      if (!kept.changed() && document.activeElement === document.body) focus(primary());
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      document.removeEventListener('focusin', remember);
      for (const [key, el] of memory) if (!el.isConnected) memory.delete(key);
    };
  }, [layer, enabled]);
  useEffect(() => {
    if (!enabled) return;
    let exiting = false;
    const goBack = async () => {
      if (exiting || toTop() || handlers.current.back() || !isTauri()) return;
      exiting = true;
      await handlers.current.beforeExit?.();
      await exit(0);
    };
    const leave = () => { if (!exiting) void handlers.current.beforeExit?.(); };
    window.addEventListener('tv-leave', leave);
    const stop = isTauri() ? onBackButtonPress(goBack) : undefined;
    const onKey = (event: KeyboardEvent) => {
      if (document.querySelector('.mosaic.is-idle') && event.key === 'Enter') {
        event.preventDefault();
        return;
      }
      const el = document.activeElement;
      if (event.key === 'Escape' || event.key === 'BrowserBack') goBack();
      else if (event.key.startsWith('Media')) handlers.current.media(event.key);
      else if (event.key.startsWith('Arrow')) {
        if (!(el instanceof HTMLElement) || el === document.body) focus(primary());
        else move(el, event.key);
      } else return;
      event.preventDefault();
      if (!document.querySelector('.mosaic')) event.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('tv-leave', leave);
      window.removeEventListener('keydown', onKey, true);
      void stop?.then(unlisten => unlisten.unregister());
    };
  }, [enabled]);
}
