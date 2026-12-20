import { useCallback, useEffect, useRef } from 'react';
import { findClientId } from '../core/setup';

/** Reads the clipboard's text. Android's webview refuses to, so the phone app passes its own. */
export type ClipboardReader = () => string | Promise<string>;
const readWebClipboard: ClipboardReader = () => navigator.clipboard.readText();

/** The Client ID on the clipboard, or undefined when there is none or the clipboard can't be read. */
export async function readClipboardClientId(read: ClipboardReader = readWebClipboard): Promise<string | undefined> {
  try {
    return findClientId(await read());
  } catch {
    return undefined; // not allowed here, or the webview doesn't support reading it
  }
}

/**
 * Guided setup: while `watching` (the user opened the Spotify dashboard and the field is still
 * empty), look on the clipboard each time they come back to the app and hand over a Client ID if
 * one is there. `paste` reads it on a button press, which webviews allow more readily.
 */
export function useClipboardClientId(watching: boolean, onFound: (clientId: string) => void, read?: ClipboardReader) {
  const found = useRef(onFound);
  found.current = onFound;
  const reader = useRef(read);
  reader.current = read;

  const paste = useCallback(async () => {
    const id = await readClipboardClientId(reader.current);
    if (id) found.current(id);
    return id;
  }, []);

  useEffect(() => {
    if (!watching) return;
    const look = () => { if (document.visibilityState === 'visible') void paste(); };
    window.addEventListener('focus', look);
    document.addEventListener('visibilitychange', look);
    return () => {
      window.removeEventListener('focus', look);
      document.removeEventListener('visibilitychange', look);
    };
  }, [watching, paste]);

  return paste;
}

/** Copies text, falling back to a hidden text box where the clipboard API isn't available. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const box = document.createElement('textarea');
    box.value = text;
    box.setAttribute('readonly', '');
    box.style.position = 'fixed';
    box.style.opacity = '0';
    document.body.appendChild(box);
    box.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      box.remove();
    }
  }
}
