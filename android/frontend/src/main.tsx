import { mockRuntime } from './mock/runtime';
import { createRoot } from 'react-dom/client';
import '@zplayer/theme';
import './phone/fonts.css';
import './phone/phone.css';
import { LibraryProvider, type AuthPort } from '@zplayer/library/react';
import { App, type Runtime } from './app/App';
import { inTauri, seedPrefsFromUrl } from './mock/bridge';
import { startAndroid } from './platform/android';
import { startIos } from './platform/ios';
import { PREFS_KEY } from './platform/usePrefs';
import { tauriAuth, tauriTransport } from './platform/transport';
import { AppRemoteEngine } from './playback/appRemoteEngine';

seedPrefsFromUrl(PREFS_KEY);
startAndroid();
await startIos();

/** The Android and iPhone apps: the Spotify app plays (App Remote) and the Web API serves the library. */
function realRuntime() {
  const remote = new AppRemoteEngine(tauriTransport, tauriAuth.clientId);
  const runtime: Runtime = { engine: remote, remote, clientId: tauriAuth.clientId, upcoming: () => remote.getSnapshot().upcoming };
  return { runtime, transport: tauriTransport, auth: tauriAuth as AuthPort };
}

const { runtime, transport, auth } = inTauri ? realRuntime() : mockRuntime();
createRoot(document.getElementById('root')!).render(
  <LibraryProvider transport={transport} engine={runtime.engine} auth={auth}>
    <App runtime={runtime} />
  </LibraryProvider>,
);
