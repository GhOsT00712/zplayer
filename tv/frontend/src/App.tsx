import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { QRCodeSVG } from 'qrcode.react';
import { fetchDevices, messageOf, pause, transferTo, type Device } from '@zplayer/library';
import { useAccount, useLibraryContext, useLibrarySync, useLiked, usePlayback, usePlaylists, useSongs } from '@zplayer/library/react';
import { ConfirmButton, List, MiniPlayer, Mosaic, NowPlaying, PageBackground, Route, Row, Section, Shell, TextPage,
  ThemeSwitch, TopMenu, type PlayerControls } from '@zplayer/theme';
import { trackInfo } from '@zplayer/desktop-ui/format';
import { PIVOT, type Action, type RouteName } from '@zplayer/desktop-ui/routes';
import { useUpNextPanel } from '@zplayer/desktop-ui/useUpNextPanel';
import { usePrefs } from '@zplayer/desktop-ui/usePrefs';
import { StartPage } from '@zplayer/desktop-ui/screens/StartPage';
import { MusicHub } from '@zplayer/desktop-ui/screens/MusicHub';
import { NewMusicHub } from '@zplayer/desktop-ui/screens/NewMusicHub';
import { SpotifyHub } from '@zplayer/desktop-ui/screens/SpotifyHub';
import { AlbumPage } from '@zplayer/desktop-ui/screens/AlbumPage';
import { ArtistPage } from '@zplayer/desktop-ui/screens/ArtistPage';
import { PlaylistPage } from '@zplayer/desktop-ui/screens/PlaylistPage';
import { SearchHub } from '@zplayer/desktop-ui/screens/SearchHub';
import type { Ctx } from '@zplayer/desktop-ui/screens/common';
import { useRemote } from './remote';

const fullscreen = { enter: async () => {}, exit: async () => {} };
const home = { id: 0, route: { kind: 'home' } as RouteName };
const destination = 'tv-connect-device';
const linkHelp = 'type or paste the playlist link from Spotify. The keyboard in the Google TV app on your phone can paste it here';

export function App({ target }: { target: { id?: string } }) {
  const account = useAccount();
  const [qr, setQr] = useState('');
  const signedIn = account.status.kind === 'signed-in';
  const sync = useLibrarySync(signedIn);
  const prefs = usePrefs();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!isTauri()) return;
    const off = listen('pairing', ({ payload }) => setQr(JSON.stringify(payload)));
    void off.then(() => setReady(true));
    return () => { void off.then(fn => fn()); };
  }, []);
  const cancel = () => void invoke('cancel_pairing');
  useRemote(signedIn ? '' : 'pair', () => {
    if (!qr) return false;
    cancel();
    return true;
  }, () => {}, !signedIn);
  if (account.status.kind === 'signed-in') return <Player topArtists={account.status.topArtists} target={target} prefs={prefs} sync={sync} signOut={account.signOut} />;
  if (account.status.kind === 'loading') return <main className="pair">starting zplayer…</main>;
  return <main className="pair">
    <div>
      <span className="t-meta t-accent">zplayer · tv</span>
      <h1>connect</h1>
      <p>On the same Wi-Fi, open ZPLAYER on your phone and choose <strong>settings → connect TV</strong> to scan the code.</p>
      {!account.busy && account.status.kind === 'signed-out' && account.status.error && <p role="alert">{account.status.error}</p>}
      {qr ? <button onClick={cancel}>cancel pairing</button> :
        <button disabled={!ready || account.busy} onClick={() => {
          void account.signIn('').finally(() => setQr(''));
        }}>{account.busy ? 'connecting…' : 'show code'}</button>}
    </div>
    {qr && <figure><QRCodeSVG size={350} marginSize={4} value={qr} /><figcaption>valid for five minutes</figcaption></figure>}
  </main>;
}

function Player({ topArtists, target, prefs, sync, signOut }: {
  topArtists: boolean;
  target: { id?: string }; prefs: Ctx['prefs']; sync: Ctx['sync']; signOut: () => Promise<void>;
}) {
  const { transport, engine } = useLibraryContext();
  const { state } = usePlayback(500);
  const liked = useLiked();
  const song = state.song;
  const track = song && trackInfo(song);
  const songs = useSongs();
  const playlists = usePlaylists();
  const covers = useMemo(() => [
    ...songs.items.map(s => s.album.artwork),
    ...(playlists.data ?? []).map(p => p.artwork),
  ].filter((url): url is string => !!url), [songs.items, playlists.data]);
  const [background, setBackground] = useState<string>();
  const [devices, setDevices] = useState<Device[]>([]);
  const [deviceError, setDeviceError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [stack, setStack] = useState([home]);
  const next = useRef(1);
  const [now, setNow] = useState(false);
  const [full, setFull] = useState(false);
  const closeFull = useCallback(() => setFull(false), []);
  const top = stack[stack.length - 1]!;
  const open = (route: RouteName) => setStack([...stack, { id: next.current++, route }]);
  const onPivot = (pivot: number) => setStack(s => s.map((entry, i) => i === s.length - 1 && entry.route.kind === 'music' ? { ...entry, route: { ...entry.route, pivot } } : entry));
  const goHome = () => {
    if (stack.length > 1) return setStack([home]);
    const tile = document.querySelector<HTMLElement>('.qp-tile');
    tile?.focus({ preventScroll: true });
    document.querySelector('.home-panorama')?.scrollTo({ left: 0 });
  };
  const back = () => {
    if (full) closeFull();
    else if (now) setNow(false);
    else if (stack.length > 1) setStack(stack.slice(0, -1));
    else return false;
    return true;
  };
  const action: Action = task => {
    if (busy) return;
    setBusy(true);
    void task().catch(e => setNotice(messageOf(e))).finally(() => setBusy(false));
  };
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 5500);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => { if (liked.error) setNotice(messageOf(liked.error)); }, [liked.error]);
  useEffect(() => { if (!song) { setFull(false); setNow(false); } }, [song]);
  const discover = useCallback(async () => {
    try {
      const result = await fetchDevices(transport);
      const available = result.filter(d => d.id && !d.restricted);
      const preferred = available.find(d => d.id === localStorage.getItem(destination))
        ?? available.find(d => d.type.toLowerCase() === 'tv') ?? available.find(d => d.active);
      target.id = preferred?.id ?? undefined;
      setDevices(result);
      setDeviceError('');
    } catch (error) { setDeviceError(messageOf(error)); }
  }, [target, transport]);
  useEffect(() => {
    void discover();
    window.addEventListener('tv-resume', discover);
    return () => window.removeEventListener('tv-resume', discover);
  }, [discover]);
  const upNext = useUpNextPanel({ enabled: now && !!song, wide: true, action, openPlaylist: playlist => {
    setNow(false);
    if (top.route.kind !== 'playlist' || top.route.playlist.id !== playlist.id) open({ kind: 'playlist', playlist });
  } });
  const [scrub, setScrub] = useState<number>();
  const seekTimer = useRef(0);
  useEffect(() => {
    setScrub(undefined);
    return () => clearTimeout(seekTimer.current);
  }, [song?.id]);
  const controls: PlayerControls = {
    playing: state.playing, positionMs: scrub ?? state.positionMs,
    modeLabel: state.deviceName ?? (isTauri() ? 'Spotify Connect' : 'preview'),
    onToggle: () => action(() => engine.toggle()),
    onNext: () => action(() => engine.next()),
    onPrevious: () => action(() => engine.previous()),
    onSeek: ms => {
      setScrub(ms);
      clearTimeout(seekTimer.current);
      seekTimer.current = window.setTimeout(() => {
        void engine.seek(ms).catch(e => setNotice(messageOf(e))).finally(() => setScrub(undefined));
      }, 220);
    },
    shuffle: state.shuffle, repeat: state.repeat,
    onShuffle: () => action(() => engine.setShuffle(!state.shuffle)),
    onRepeat: () => action(() => engine.setRepeat(state.repeat === 'off' ? 'all' : state.repeat === 'all' ? 'one' : 'off')),
    liked: song && liked.isLiked(song.id), onLike: song && (() => void liked.toggle(song)),
  };
  // Spotify runs in a separate app. Pause only the TV or an explicitly chosen destination,
  // never an unrelated active device that discovery picked as a fallback.
  const pauseOnLeave = async () => {
    const current = engine.getState();
    const id = target.id;
    if (!current.playing || !id || current.deviceId !== id) return;
    if (localStorage.getItem(destination) !== id &&
        !devices.some(d => d.id === id && d.type.toLowerCase() === 'tv')) return;
    let timer: number | undefined;
    try {
      await Promise.race([
        pause(transport, id),
        new Promise<void>(resolve => { timer = window.setTimeout(resolve, 2500); }),
      ]);
    } catch (error) {
      console.warn('Could not pause Spotify on exit', messageOf(error));
    } finally {
      clearTimeout(timer);
    }
  };
  useRemote(full ? 'full' : now ? 'now' : String(top.id), back, key => {
    if (key === 'MediaTrackNext') controls.onNext();
    if (key === 'MediaTrackPrevious') controls.onPrevious();
    if (key === 'MediaPlayPause' || (key === 'MediaPlay' && !state.playing) || (key === 'MediaPause' && state.playing)) controls.onToggle();
  }, true, pauseOnLeave);

  const settings = <TextPage title="settings" onBack={back}>
    <Section title="playback device">
      <p>{state.deviceName ? 'Active · ' + state.deviceName : 'Choose a Spotify Connect device.'}</p>
      <p>If Spotify stops when you return to ZPLAYER, choose another speaker, phone or computer.</p>
      {isTauri() && <button className="text-link" onClick={() => action(() => invoke('open_spotify'))}>open Spotify</button>}
      <button className="text-link" onClick={discover}>refresh devices</button>
      {deviceError && <p role="alert">{deviceError}</p>}
      <List label="devices">{devices.map((d, i) => <Row key={d.id ?? i} index={i} title={d.name}
        active={d.id === target.id} disabled={!d.id || d.restricted}
        meta={d.restricted || !d.id ? 'unavailable' : d.active ? 'active' : d.type}
        onClick={() => action(async () => {
          await transferTo(transport, d.id!, state.playing);
          localStorage.setItem(destination, d.id!);
          target.id = d.id!;
          await discover();
        })} />)}</List>
    </Section>
    <Section title="theme">
      <ThemeSwitch theme={prefs.theme} accent={prefs.accent} onTheme={prefs.setTheme} onAccent={prefs.setAccent} />
    </Section>
    <Section title="animations">
      <div className="ts-modes" role="group" aria-label="Animations">{([['on', 'on'], ['off', 'off'], ['system', 'follow TV']] as const).map(([mode, label]) =>
        <button key={mode} type="button" aria-pressed={prefs.motion === mode} onClick={() => prefs.setMotion(mode)}>{label}</button>)}</div>
    </Section>
    <Section title="library">
      {sync.error && <p>{sync.error}</p>}
      <button className="text-link" disabled={sync.syncing} onClick={sync.refresh}>{sync.syncing ? 'refreshing…' : 'refresh library'}</button>
    </Section>
    <Section title="account">
      <p>Signing out needs your phone to connect this TV again.</p>
      {!topArtists && <p>To let new muzic include what you play elsewhere in Spotify, update ZPLAYER on your phone first, then sign out here and connect again.</p>}
      <ConfirmButton label="sign out" disabled={busy} onConfirm={() => action(async () => {
        await signOut();
        localStorage.removeItem(destination);
        target.id = undefined;
      })} />
    </Section>
  </TextPage>;

  function page(route: RouteName, ctx: Ctx) {
    switch (route.kind) {
      case 'home': return <StartPage ctx={ctx} limit={3} />;
      case 'music': return <MusicHub ctx={ctx} pivot={route.pivot} />;
      case 'search': return <SearchHub ctx={ctx} />;
      case 'new-music': return <NewMusicHub ctx={ctx} />;
      case 'spotify': return <SpotifyHub ctx={ctx} />;
      case 'settings': return settings;
      case 'album': return <AlbumPage ctx={ctx} {...route} />;
      case 'artist': return <ArtistPage ctx={ctx} {...route} />;
      case 'playlist': return <PlaylistPage ctx={ctx} playlist={route.playlist} />;
    }
  }

  const menu = ['now playing', 'songs', 'albums', 'playlists', 'artists', 'search', 'settings'].map(label => ({
    label, onClick: () => {
      if (label === 'now playing' && track) return setNow(true);
      const route: RouteName = label === 'settings' || label === 'search' ? { kind: label }
        : { kind: 'music', pivot: PIVOT[label as keyof typeof PIVOT] ?? 0 };
      if (label === 'settings') void discover();
      setStack([home, { id: next.current++, route }]);
    },
  }));
  const current = top.route.kind === 'music' ? Object.keys(PIVOT)[top.route.pivot ?? 0]
    : ['album', 'playlist', 'artist'].includes(top.route.kind) ? top.route.kind + 's' : top.route.kind;
  const artist = song?.artists[0];
  const [portrait, setPortrait] = useState<string>();
  useEffect(() => {
    setPortrait(undefined);
    if (!now || !artist?.id || !isTauri()) return;
    let live = true;
    void transport.call<{ images?: { url: string }[] }>('/artists/' + encodeURIComponent(artist.id))
      .then(data => { if (live) setPortrait(data.images?.[0]?.url); })
      .catch(() => { /* The album remains the backdrop if no artist image is available. */ });
    return () => { live = false; };
  }, [now, artist?.id, transport]);
  return <PageBackground.Provider value={setBackground}>
    <Shell background={background ?? track?.art}
      header={<TopMenu menu={menu} current={menu.findIndex(m => m.label === current)} onBack={stack.length > 1 ? back : undefined}
        onHome={goHome} />}
      footer={track && <MiniPlayer track={track} controls={controls} onOpen={() => setNow(true)} />}>
      {stack.map(entry => <Route key={entry.id} visible={entry.id === top.id}>{page(entry.route, {
        engine, prefs, open, back, onPivot, inputEnabled: false, linkHelp, action, busy, sync, playingId: song?.id,
      })}</Route>)}
    </Shell>
    {now && track && <NowPlaying track={track} upNext={upNext} background={portrait} controls={controls} onClose={back} onFullscreen={() => setFull(true)}
      onArtist={artist && (() => { setNow(false); open({ kind: 'artist', id: artist.id, name: artist.name, artwork: song?.album.artwork }); })} />}
    {full && track && <Mosaic track={track} controls={controls} onClose={closeFull} idleMs={5000} viewport={{ w: 1280, h: 720 }} expandedControls exitHint="Exit full screen" fullscreen={fullscreen}
      covers={covers} />}
    {notice && <p role="alert" className="notice">{notice}</p>}
  </PageBackground.Provider>;
}
