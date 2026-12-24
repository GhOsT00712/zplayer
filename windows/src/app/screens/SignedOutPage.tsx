import { useEffect, useRef, useState, type ClipboardEvent, type FormEvent } from 'react';
import { WINDOWS_REDIRECT, explainSignInError, findClientId, isClientId, messageOf, setupGuide, waitingHint, type SetupInfo } from '@zplayer/library';
import { copyText, useClipboardClientId } from '@zplayer/library/react';
import { ActionButton, PlusIcon, Section, SetupNote, SetupSteps, TextPage, Wordmark } from '@zplayer/theme';
import { readClipboard } from '../../platform/os';
import type { Action } from '@zplayer/desktop-ui/routes';

export function SignedOutPage({ settings, signIn, reason, cause, reconnect, busy, action, onDiagnostics, openDashboard }: {
  settings: () => Promise<{ clientId: string; redirectUri: string }>;
  signIn: (clientId: string) => Promise<void>;
  /** Why the user is signed out (an expired session, a failed sign-in). */
  reason?: string;
  /** The raw sign-in error, turned into a setup fix when it is one. */
  cause?: unknown;
  /** Signed in before liking existed: Spotify must be asked for one more permission. */
  reconnect?: boolean;
  busy: boolean;
  action: Action;
  onDiagnostics: () => void;
  openDashboard?: () => Promise<void>;
}) {
  const [clientId, setClientId] = useState('');
  const [redirect, setRedirect] = useState('');
  const [savedId, setSavedId] = useState(false);
  const [showSteps, setShowSteps] = useState(false);
  const [dashboardOpened, setDashboardOpened] = useState(false);
  const [note, setNote] = useState('');
  /** The note is about the Client ID in the field. */
  const [invalid, setInvalid] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let live = true;
    void settings().then(result => {
      if (!live) return;
      setClientId(previous => previous || result.clientId);
      setSavedId(!!result.clientId);
      setRedirect(result.redirectUri);
    }).catch(error => { if (live) setNote(messageOf(error)); });
    return () => { live = false; };
  }, [settings]);

  const info: SetupInfo = { platform: 'windows', redirectUri: redirect || WINDOWS_REDIRECT };
  const guide = setupGuide(info);
  const problem = cause !== undefined ? explainSignInError(cause, info) : reason;
  // First run (nothing filled in) or a failed sign-in: show the steps without asking.
  const stepsOpen = showSteps || !savedId || !!problem;

  // Back from the dashboard with a Client ID copied: fill it in.
  const paste = useClipboardClientId(dashboardOpened && !clientId.trim() && !busy, id => {
    setClientId(id);
    setInvalid(false);
    setNote('Client ID filled in from the clipboard. Press connect to test it.');
  }, readClipboard);
  const pasteNow = () => void paste().then(id => {
    if (!id) setNote("No Client ID on the clipboard yet. Copy it from your app's page in the dashboard.");
  });

  const connect = () => {
    const id = clientId.trim();
    if (busy) return;
    if (!isClientId(id)) {
      setNote(id ? "That doesn't look like a Client ID. It's 32 letters and numbers on your app's page in the dashboard."
        : 'Enter your Client ID first. The steps below show where to find it.');
      setInvalid(true);
      field.current?.focus();
      return;
    }
    setNote('');
    setInvalid(false);
    action(() => signIn(id));
  };
  const submit = (event: FormEvent) => { event.preventDefault(); connect(); };
  // Pasting a whole line or the app's dashboard link keeps just the Client ID.
  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const id = findClientId(event.clipboardData.getData('text'));
    if (!id) return;
    event.preventDefault();
    setClientId(id);
    setInvalid(false);
    setNote('');
  };
  const open = openDashboard ? () => { setDashboardOpened(true); action(openDashboard); } : undefined;

  return <TextPage title={<Wordmark />}>
    <Section title={reconnect ? 'connect spotify again' : 'connect spotify'}>
      {problem && <p className="state-title" role="alert">{problem}</p>}
      {reconnect && <p>ZPLAYER now lets you like songs, which Spotify needs one more permission for. Connect again to turn it on.</p>}
      <p>Sign in with a Spotify Premium account to play your music here. You need the Client ID of your own Spotify developer app; the steps below get you one.</p>
      <form className="connect-form" onSubmit={submit} data-no-swipe>
        <input ref={field} className="field" aria-invalid={invalid || undefined} aria-describedby="client-id-note" aria-label="Spotify Client ID" placeholder="client id" autoComplete="off" spellCheck={false}
          disabled={busy} value={clientId} onChange={event => { setClientId(event.target.value); setInvalid(false); }} onPaste={onPaste} />
        <ActionButton icon={<PlusIcon />} label={busy ? 'waiting for the browser…' : 'connect'} onClick={connect} />
        {!busy && <button type="button" className="text-link" onClick={pasteNow}>paste</button>}
      </form>
      {busy ? <p id="client-id-note" className="setup-hint" role="status">Your browser is open to finish signing in. {waitingHint(info)}</p>
        : note && <p id="client-id-note" className="setup-hint" role={invalid ? 'alert' : 'status'}>{note}</p>}
    </Section>
    <Section title="set up spotify">
      {stepsOpen
        ? <SetupSteps steps={guide.steps} onCopy={copyText} onOpenDashboard={open} />
        : <button type="button" className="text-link" onClick={() => setShowSteps(true)}>show the setup steps</button>}
    </Section>
    <Section title="one client id everywhere">
      <SetupNote step={guide.everywhere} onCopy={copyText} />
    </Section>
    <Section title="trouble?">
      <button type="button" className="text-link" onClick={onDiagnostics}>open diagnostics</button>
    </Section>
  </TextPage>;
}

export function StartingPage() {
  return <TextPage title={<Wordmark />}><p className="page-note">starting…</p></TextPage>;
}
