import { useRef, useState, type ClipboardEvent } from 'react';
import { ANDROID_REDIRECT, IOS_REDIRECT, explainSignInError, findClientId, isClientId, setupGuide, waitingHint, type SetupInfo } from '@zplayer/library';
import { copyText, useClipboardClientId } from '@zplayer/library/react';
import { isIos } from '../../platform/ios';
import { ActionButton, PlusIcon, Section, SetupNote, SetupSteps, TextPage, Wordmark } from '@zplayer/theme';

/** The real sign-in inside the phone apps: the Client ID field, guided setup and Spotify's errors. */
export interface SignInForm {
  clientId: string;
  setClientId: (id: string) => void;
  busy: boolean;
  /** The failed sign-in's raw error, turned into a setup fix here. */
  cause?: unknown;
  error?: string;
  connect: () => void;
  redirectUri?: string;
  /** SHA-1 of this APK's signing certificate, when the phone could read it. */
  sha1?: string;
  /** iPhone: the bundle ID this copy was installed under. */
  bundleId?: string;
  openDashboard?: () => Promise<void>;
  readClipboard?: () => string | Promise<string>;
}

/** Signed out. Without the Spotify app installed, it says so and offers its store page instead. */
export function SignedOutScreen({ spotifyInstalled, reconnect, onConnect, onGetSpotify, form }: {
  spotifyInstalled: boolean;
  /** Signed in before liking existed: Spotify must be asked for one more permission. */
  reconnect?: boolean;
  onConnect: () => void;
  onGetSpotify: () => void;
  form?: SignInForm;
}) {
  const [dashboardOpened, setDashboardOpened] = useState(false);
  return <TextPage title={<Wordmark />}>
    {spotifyInstalled
      ? <>
          <Section title={reconnect ? 'connect spotify again' : 'connect spotify'}>
            {reconnect && <p>ZPLAYER now lets you like songs, which Spotify needs one more permission for. Connect again to turn it on.</p>}
            <p>ZPLAYER plays your music through the Spotify app on this phone. Sign in with Spotify to start; full control needs Premium.</p>
            {form ? <ConnectForm form={form} dashboardOpened={dashboardOpened} /> : <ActionButton icon={<PlusIcon />} label="connect" onClick={onConnect} />}
          </Section>
          {form && <Setup form={form} onDashboard={() => setDashboardOpened(true)} />}
        </>
      : <Section title="get spotify first">
          <p>ZPLAYER plays your music through the Spotify app, and it isn't on this phone yet. Install it, sign in, then come back.</p>
          <ActionButton icon={<PlusIcon />} label="get spotify" onClick={onGetSpotify} />
        </Section>}
  </TextPage>;
}

const infoOf = (form: SignInForm): SetupInfo => isIos
  ? { platform: 'ios', redirectUri: form.redirectUri || IOS_REDIRECT, bundleId: form.bundleId }
  : { platform: 'android', redirectUri: form.redirectUri || ANDROID_REDIRECT, sha1: form.sha1 };

function ConnectForm({ form, dashboardOpened }: { form: SignInForm; dashboardOpened: boolean }) {
  const [note, setNote] = useState('');
  /** The note is about the Client ID in the field. */
  const [invalid, setInvalid] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const info = infoOf(form);
  const problem = form.cause !== undefined ? explainSignInError(form.cause, info) : form.error;

  // Back from the dashboard (the app comes to the front again): fill in a copied Client ID. Not on
  // every return to the app, because the phone tells the user (iPhone asks them) each time an app reads the clipboard.
  const paste = useClipboardClientId(dashboardOpened && !form.clientId.trim() && !form.busy, id => {
    form.setClientId(id);
    setInvalid(false);
    setNote('Client ID filled in from the clipboard. Tap connect to test it.');
  }, form.readClipboard);
  const pasteNow = () => void paste().then(id => {
    setNote(id ? 'Client ID pasted. Tap connect to test it.'
      : "No Client ID on the clipboard yet. Copy it from your app's page in the dashboard, or long-press the box and paste.");
  });
  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const id = findClientId(event.clipboardData.getData('text'));
    if (!id) return;
    event.preventDefault();
    form.setClientId(id);
    setInvalid(false);
    setNote('');
  };
  const connect = () => {
    const id = form.clientId.trim();
    if (form.busy) return;
    if (!isClientId(id)) {
      setNote(id ? "That doesn't look like a Client ID. It's 32 letters and numbers on your app's page in the dashboard."
        : 'Enter your Client ID first. The steps below show where to find it.');
      setInvalid(true);
      field.current?.focus();
      return;
    }
    setNote('');
    setInvalid(false);
    form.connect();
  };

  return <>
    <input ref={field} className="zp-field" aria-invalid={invalid || undefined} aria-describedby="client-id-note" aria-label="Spotify Client ID" placeholder="client id" autoComplete="off" autoCapitalize="none"
      spellCheck={false} inputMode="text" disabled={form.busy} value={form.clientId}
      onChange={event => { form.setClientId(event.target.value); setInvalid(false); }} onPaste={onPaste} />
    <p className="zp-field-note">The Client ID from your app in the Spotify Developer Dashboard (the same one ZPLAYER for Windows uses).
      {!form.busy && <> <button type="button" className="text-link setup-copy" onClick={pasteNow}>paste</button></>}</p>
    <ActionButton icon={<PlusIcon />} label={form.busy ? 'waiting for spotify…' : 'connect'} onClick={connect} />
    {form.busy ? <p id="client-id-note" className="setup-hint" role="status">{waitingHint(info)}</p>
      : note ? <p id="client-id-note" className="setup-hint" role={invalid ? 'alert' : 'status'}>{note}</p>
      : problem && <p id="client-id-note" className="zp-error" role="alert">{problem}</p>}
  </>;
}

function Setup({ form, onDashboard }: { form: SignInForm; onDashboard: () => void }) {
  const guide = setupGuide(infoOf(form));
  // Already set up (a Client ID is remembered) and nothing failed: keep the steps one tap away.
  const [open, setOpen] = useState(!form.clientId.trim());
  const opened = open || form.cause !== undefined || !!form.error;
  const openDashboard = form.openDashboard;
  return <>
    <Section title="set up spotify">
      {opened
        ? <SetupSteps steps={guide.steps} onCopy={copyText}
            onOpenDashboard={openDashboard ? () => { onDashboard(); void openDashboard().catch(() => {}); } : undefined} />
        : <button type="button" className="text-link" onClick={() => setOpen(true)}>show the setup steps</button>}
    </Section>
    <Section title="one client id everywhere">
      <SetupNote step={guide.everywhere} onCopy={copyText} />
    </Section>
  </>;
}
