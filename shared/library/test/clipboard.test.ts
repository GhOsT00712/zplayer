import { afterEach, describe, expect, it, vi } from 'vitest';
import { readClipboardClientId } from '../src/react/useClipboardClientId';

const ID = '0123456789abcdef0123456789abcdef';

describe('readClipboardClientId', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('uses the reader the app supplies when the webview blocks the clipboard, as Android does', async () => {
    vi.stubGlobal('navigator', { clipboard: { readText: () => Promise.reject(new Error('Read permission denied.')) } });
    expect(await readClipboardClientId()).toBeUndefined();
    expect(await readClipboardClientId(() => `Client ID ${ID}`)).toBe(ID);
  });

  it('reads the webview clipboard by default', async () => {
    vi.stubGlobal('navigator', { clipboard: { readText: () => Promise.resolve(ID) } });
    expect(await readClipboardClientId()).toBe(ID);
  });

  it('gives nothing when the supplied reader fails', async () => {
    expect(await readClipboardClientId(() => { throw new Error('no'); })).toBeUndefined();
  });
});
