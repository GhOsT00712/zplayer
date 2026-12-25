import { invoke } from '@tauri-apps/api/core';
import type { ClipboardReader } from '@zplayer/library/react';

/** The Mac app: same frontend, but macOS draws the window buttons and guards the clipboard. */
export const isMac = navigator.userAgent.includes('Macintosh');

/** The Mac's webview asks before every clipboard read, so the Rust side reads it. Elsewhere the page can. */
export const readClipboard: ClipboardReader | undefined = isMac ? () => invoke<string>('clipboard_text') : undefined;
