import { createRoot } from 'react-dom/client';
import { isTauri } from '@tauri-apps/api/core';
import { createConnectEngine } from '@zplayer/library';
import { LibraryProvider } from '@zplayer/library/react';
import '@zplayer/theme';
import '../../../android/frontend/src/phone/fonts.css';
import { applyPrefs, loadPrefs } from '@zplayer/desktop-ui/usePrefs';
import { tauriAuth, tauriTransport } from '../../../android/frontend/src/platform/transport';
import { App } from './App';
import './tv.css';

applyPrefs(loadPrefs());
// Android TV can report a layout viewport larger than the visible WebView.
const canvas = document.getElementById('root')!;
const resize = () => {
  const width = document.documentElement.clientWidth;
  const height = document.documentElement.clientHeight;
  const scale = Math.min(width / 1280, height / 720);
  canvas.style.transform = `translate(${(width - 1280 * scale) / 2}px, ${(height - 720 * scale) / 2}px) scale(${scale})`;
};
resize();
window.addEventListener('resize', resize);
const root = createRoot(canvas);

async function start() {
  const target = { id: undefined as string | undefined };
  const preview = import.meta.env.DEV && !isTauri()
    ? (await import('../../../android/frontend/src/mock/runtime')).mockRuntime() : undefined;
  const engine = preview?.runtime.engine ?? createConnectEngine(tauriTransport, { deviceId: () => target.id });
  root.render(<LibraryProvider engine={engine} auth={preview?.auth ?? tauriAuth} transport={preview?.transport ?? tauriTransport}>
    <App target={target} />
  </LibraryProvider>);
}
void start();
