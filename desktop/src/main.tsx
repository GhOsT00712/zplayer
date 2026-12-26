import { createRoot } from 'react-dom/client';
import '@zplayer/theme'; // tokens and base styles first
// Selawik stands in for Segoe UI on the Mac; Windows has the real one and never loads it.
import '../../android/frontend/src/phone/fonts.css';
import { LibraryProvider, type AuthPort } from '@zplayer/library/react';
import { Route, Shell } from '@zplayer/theme';
import { App } from './app/App';
import { StartingPage } from './app/screens/SignedOutPage';
import { environment } from './platform/environment';
import { isMac } from './platform/os';
import { applyPrefs, loadPrefs } from '@zplayer/desktop-ui/usePrefs';
import { SdkEngine } from './playback/sdkEngine';

// Apply the saved theme before the first paint so the window doesn't flash.
applyPrefs(loadPrefs());
// The theme keeps content clear of the window buttons: ours in the top-right corner on Windows,
// the system's in a strip along the top on the Mac.
if (isMac) document.documentElement.dataset.titlebar = 'overlay';
else document.documentElement.dataset.frameless = '';

const engine = new SdkEngine();
const auth: AuthPort = {
  settings: () => engine.settings(),
  restore: () => engine.restore(),
  signIn: clientId => engine.signIn(clientId),
  signOut: () => engine.signOut(),
  scopes: () => engine.scopes(),
  clientId: () => engine.clientId(),
  openDashboard: () => engine.openDashboard(),
};
const root = createRoot(document.getElementById('root')!);
root.render(<Shell><Route visible><StartingPage /></Route></Shell>);
void environment().then(result => {
  if (!result) return;
  root.render(<LibraryProvider transport={engine.transport} engine={engine} auth={auth}>
    <App engine={engine} environment={result} />
  </LibraryProvider>);
});
