import { useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { ANDROID_REDIRECT, IOS_REDIRECT, explainSignInError, messageOf } from '@zplayer/library';
import { ConfirmButton, Section, TextPage } from '@zplayer/theme';
import { isIos } from '../../platform/ios';
import { Choices, Swatches } from '../../phone/Choices';
import type { Ctx } from './common';

function ConnectAgain({ onReconnect, onDone }: { onReconnect: () => Promise<unknown>; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const connect = () => {
    setBusy(true);
    setError('');
    void onReconnect().then(onDone).catch(failure => setError(explainSignInError(failure,
      isIos ? { platform: 'ios', redirectUri: IOS_REDIRECT } : { platform: 'android', redirectUri: ANDROID_REDIRECT }))).finally(() => setBusy(false));
  };
  return <>
    <p>New music on home goes by what you like and play in ZPLAYER. Connect again to include what you play elsewhere in Spotify.</p>
    {error && <p role="alert">{error}</p>}
    <p><button type="button" className="text-link" disabled={busy} onClick={connect}>{busy ? 'waiting for the browser…' : 'connect again'}</button></p>
  </>;
}

export function SettingsPage({ ctx }: { ctx: Ctx }) {
  const [connected, setConnected] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [message, setMessage] = useState('');
  const pair = async () => {
    setPairing(true);
    setMessage('');
    try {
      await invoke('connect_tv');
      setMessage('Code sent. Check your TV to finish signing in.');
    } catch (error) { setMessage(messageOf(error)); }
    finally { setPairing(false); }
  };
  const { prefs, remote, sync } = ctx;
  return <TextPage onBack={ctx.back} kicker={`zplayer · ${isIos ? 'iphone' : 'android'}`} title="settings">
    <Section title="theme">
      <Choices label="Theme" value={prefs.theme} onChange={prefs.setTheme}
        options={[['dark', 'dark'], ['light', 'light'], ['system', 'follow phone']] as const} />
      <Swatches value={prefs.accent} onChange={prefs.setAccent} />
    </Section>
    <Section title="animations">
      <Choices label="Animations" value={prefs.motion} onChange={prefs.setMotion}
        options={[['on', 'on'], ['off', 'off'], ['system', 'follow phone']] as const} />
    </Section>
    <Section title="library">
      <p>Songs, albums and artists come from the songs you liked and the songs in your playlists.</p>
      {sync.error && <p className="zp-error" role="alert">{sync.error}</p>}
      <button type="button" className="text-link" disabled={sync.syncing} onClick={sync.refresh}>
        {sync.syncing ? 'refreshing…' : 'refresh library'}
      </button>
    </Section>
    <Section title="playback">
      <p>{remote
        ? remote.status === 'connected' ? `Connected to the Spotify app on this phone, through Spotify's ${isIos ? 'iOS' : 'Android'} SDK.`
          : remote.status === 'asleep' ? "The Spotify app isn't playing. Pick a song and ZPLAYER opens Spotify for a moment to start it."
          : remote.status === 'connecting' ? 'Connecting to the Spotify app…'
          : `Not connected to the Spotify app. ${remote.error ?? ''}`
        : 'Playing through the Spotify app on this phone.'}</p>
      <button type="button" className="text-link" onClick={() => ctx.open({ kind: 'devices' })}>choose a device</button>
    </Section>
    {isTauri() && <Section title="connect TV">
      <p>On the same network, scan only your own TV to give it access to Spotify.</p>
      <button className="text-link" disabled={pairing} onClick={pair}>{pairing ? 'connecting…' : 'connect TV'}</button>
      {message && <p role="status">{message}</p>}
    </Section>}
    <Section title="account">
      <p>Signed in to Spotify as {ctx.account?.name ?? 'your account'}.</p>
      {ctx.reconnect ? <ConnectAgain onReconnect={ctx.reconnect} onDone={() => setConnected(true)} />
        : connected && <p role="status">Connected. New music now includes what you play elsewhere in Spotify.</p>}
      <ConfirmButton label="sign out" onConfirm={ctx.signOut} />
    </Section>
    <Section title="diagnostics">
      <p>Spotify app, App Remote and WebView details for troubleshooting.</p>
      <button type="button" className="text-link" onClick={() => ctx.open({ kind: 'diagnostics' })}>open diagnostics</button>
    </Section>
  </TextPage>;
}
