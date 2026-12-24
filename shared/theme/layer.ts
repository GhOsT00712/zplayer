import { useLayoutEffect, type RefObject } from 'react';

/**
 * Keyboard and screen-reader behaviour of a full-window layer (playing window, album wall, lock
 * screen): focus moves into it, everything beside it goes inert, and closing it puts focus back on
 * the control that opened it. Window buttons and short messages stay usable.
 */
export function useLayer(ref: RefObject<HTMLElement | null>, enabled = true) {
  useLayoutEffect(() => {
    const layer = ref.current;
    if (!layer || !enabled) return;
    const opener = document.activeElement;
    const covered = [...layer.parentElement?.children ?? []].filter((el): el is HTMLElement => el instanceof HTMLElement
      && el !== layer && !el.inert && !el.matches('.window-controls, [role="alert"], [role="status"]'));
    for (const el of covered) el.inert = true;
    layer.focus({ preventScroll: true });
    return () => {
      for (const el of covered) el.inert = false;
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [ref, enabled]);
}

/* A clicked button keeps focus, and browsers call it :focus-visible as soon as any key goes down.
   So remember whether focus was last moved by the pointer or by the keyboard. */
let pointerLast = false;
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', () => { pointerLast = true; }, true);
  window.addEventListener('keydown', event => { if (event.key !== ' ') pointerLast = false; }, true);
}

/** True when Space should press the focused button, false when it is free to play or pause. */
export function spacePressesButton(target: EventTarget | null) {
  return !pointerLast && target instanceof HTMLButtonElement;
}
