import { useEffect, useLayoutEffect, useRef } from 'react';
import { exit, onBackButtonPress } from '@tauri-apps/api/app';
import { isTauri } from '@tauri-apps/api/core';

const root = () => document.querySelector('.mosaic') ?? document.querySelector('.now') ?? document;
const primary = () => root().querySelector<HTMLElement>(
  '.mosaic-controls button:nth-child(2), .now-controls button:nth-child(3), ' +
  '.route:not([hidden]) input[type=search], .route:not([hidden]) [aria-selected=true], .route:not([hidden]) .qp-tile, ' +
  '.route:not([hidden]) .page button:not(.back-corner):enabled, .pair button:enabled'
) ?? root().querySelector<HTMLElement>('button:enabled');

function focus(el?: HTMLElement | null) {
  if (!el) return;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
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
  if (from.matches('.mosaic .seek') && key === 'ArrowDown') {
    focus(document.querySelector<HTMLElement>('.mosaic-controls button:nth-child(2)'));
    return;
  }
  const row = from.closest('li');
  if (row && from.matches('.row, .row-heart')) {
    if (horizontal) {
      const other = sign > 0 ? '.row-heart' : '.row';
      if (!from.matches(other)) focus(row.querySelector<HTMLElement>(other));
      return;
    }
    const adjacent = sign > 0 ? row.nextElementSibling : row.previousElementSibling;
    const peer = adjacent?.querySelector<HTMLElement>(from.matches('.row') ? '.row:enabled' : '.row-heart:enabled');
    if (peer) return focus(peer);
  }
  const a = from.getBoundingClientRect();
  let best: HTMLElement | undefined;
  let score = Infinity;
  for (const el of root().querySelectorAll<HTMLElement>('button:enabled,input:enabled')) {
    if (el === from || !el.offsetWidth || el.closest('[hidden]')) continue;
    const b = el.getBoundingClientRect();
    const dx = (b.left + b.right - a.left - a.right) / 2;
    const dy = (b.top + b.bottom - a.top - a.bottom) / 2;
    const forward = sign * (horizontal ? dx : dy);
    if (forward < 2) continue;
    const gap = horizontal ? Math.max(0, a.top - b.bottom, b.top - a.bottom)
      : Math.max(0, a.left - b.right, b.left - a.right);
    const cross = Math.abs(horizontal ? dy : dx);
    if (horizontal && gap > 0) continue;
    if (!horizontal && Math.abs(dy) < Math.min(a.height, b.height) / 2) continue;
    const distance = forward + cross * .25 + gap * 3;
    if (distance < score) { best = el; score = distance; }
  }
  focus(best);
}

export function useRemote(layer: string, back: () => boolean, media: (key: string) => void, enabled = true, beforeExit?: () => Promise<void>) {
  const handlers = useRef({ back, media, beforeExit });
  handlers.current = { back, media, beforeExit };
  const saved = useRef(new Map<string, HTMLElement>());
  useLayoutEffect(() => {
    if (!enabled) return;
    const memory = saved.current;
    const previous = memory.get(layer);
    const remember = () => {
      const el = document.activeElement;
      if (el instanceof HTMLElement && el !== document.body) memory.set(layer, el);
    };
    document.addEventListener('focusin', remember);
    const frame = requestAnimationFrame(() => focus(previous?.offsetWidth ? previous : primary()));
    const observer = new MutationObserver(() => {
      if (document.activeElement === document.body) focus(primary());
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
      if (exiting || handlers.current.back() || !isTauri()) return;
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
