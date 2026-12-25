// Guided Spotify setup, shared by the computer apps (Windows and Mac), Android and iPhone: what to enter in the Spotify Developer
// Dashboard, finding a Client ID in pasted text, and one-line fixes for the errors people hit
// while setting up. Plain data and functions only, so each app draws it their own way.
import type { Failure } from './model';

export const DASHBOARD_URL = 'https://developer.spotify.com/dashboard';

export const WINDOWS_REDIRECT = 'http://127.0.0.1:17654/callback';
export const ANDROID_REDIRECT = 'io.zplayer.android://callback';
export const ANDROID_PACKAGE = 'io.zplayer.android';
export const IOS_REDIRECT = 'io.zplayer.ios://callback';
export const IOS_BUNDLE = 'io.zplayer.ios';
/** The certificate the phone APKs on the releases page are signed with (see android/app/README.md). */
export const RELEASE_SHA1 = '8B:11:F4:1A:52:8E:8B:BF:E7:DE:81:C5:EF:83:13:2A:12:43:E6:B6';
/** Spotify lets at most this many people use one Client ID in Development Mode. */
export const USERS_PER_CLIENT_ID = 5;

/** 'windows' covers the Mac app too: same redirect URI, same steps. */
export type SetupPlatform = 'windows' | 'android' | 'ios';

/** What this install of ZPLAYER needs in the dashboard. */
export interface SetupInfo {
  platform: SetupPlatform;
  redirectUri: string;
  /** Android: the SHA-1 of the certificate that signed this APK, when the phone could read it. */
  sha1?: string;
  /** iPhone: the bundle ID this copy was installed under, which installing tools can change. */
  bundleId?: string;
}

/** A value to type into the dashboard, shown with a copy button. */
export interface SetupValue { label: string; value: string }

export interface SetupStep {
  text: string;
  values?: SetupValue[];
  /** The step that opens the dashboard: the app shows its open button here. */
  opensDashboard?: boolean;
}

export interface SetupGuide {
  steps: SetupStep[];
  /** How the same Client ID also covers the other platform. */
  everywhere: SetupStep;
}

function androidValues(sha1: string | undefined): SetupValue[] {
  return [
    { label: 'package name', value: ANDROID_PACKAGE },
    { label: sha1 ? 'sha-1 fingerprint' : 'sha-1 (releases page apk)', value: sha1 || RELEASE_SHA1 },
  ];
}

/** The dashboard steps for this platform, in order, plus how one Client ID covers both apps. */
export function setupGuide(info: SetupInfo): SetupGuide {
  const windows = info.platform === 'windows';
  const users = {
    text: `If you'll listen with a Spotify account other than the one that owns the app, add its name and email under User Management. Spotify allows ${USERS_PER_CLIENT_ID} people per app.`,
  };
  const copyId = {
    text: windows
      ? "Copy the Client ID from the app's page (not the client secret) and come back here. ZPLAYER fills it in from the clipboard."
      : "Copy the Client ID from the app's page (not the client secret) and come back here, then tap paste.",
  };
  const steps: SetupStep[] = [
    {
      text: 'Open the Spotify Developer Dashboard and create an app, or open the one you already made for ZPLAYER. Any name and description will do.',
      opensDashboard: true,
    },
    { text: 'Add this redirect URI exactly:', values: [{ label: 'redirect uri', value: info.redirectUri }] },
    windows
      ? { text: 'Under the APIs used, tick Web API and Web Playback SDK, then save.' }
      : info.platform === 'ios'
      ? { text: 'Under the APIs used, tick Web API and iOS. Under iOS app bundles, add this bundle ID, then save:', values: [{ label: 'bundle id', value: info.bundleId || IOS_BUNDLE }] }
      : { text: 'Under the APIs used, tick Web API and Android. Under Android packages, add these two values, then save:', values: androidValues(info.sha1) },
    users,
    copyId,
  ];
  const everywhere: SetupStep = windows
    ? {
        text: 'Using ZPLAYER on an Android phone too? Use this same app: also tick Android, add the phone\'s redirect URI and its Android package, and save. The phone then signs in with the same Client ID, and the TV signs in through the phone.',
        values: [{ label: 'phone redirect uri', value: ANDROID_REDIRECT }, ...androidValues(undefined)],
      }
    : {
        text: 'Using ZPLAYER on a Windows PC or a Mac too? Use this same app: also tick Web Playback SDK and add the computer redirect URI. The computer then signs in with the same Client ID. Your TV signs in through this phone, so it needs nothing more.',
        values: [{ label: 'computer redirect uri', value: WINDOWS_REDIRECT }],
      };
  return { steps, everywhere };
}

const HEX32 = /(?:^|[^0-9a-f])([0-9a-f]{32})(?![0-9a-f])/i;

/** A Spotify Client ID (32 hex characters) found in pasted text, such as the ID itself or the app's dashboard link. */
export function findClientId(text: string | null | undefined): string | undefined {
  const match = HEX32.exec(text ?? '');
  return match?.[1]?.toLowerCase();
}

export function isClientId(text: string): boolean {
  return /^[0-9a-f]{32}$/i.test(text.trim());
}

function textOf(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object' && 'message' in error) return String((error as { message: unknown }).message);
  return 'Unexpected error';
}

/** Spotify's token endpoint, as the Rust side names it in a Failure. */
const TOKEN_ENDPOINT = 'https://accounts.spotify.com/api/token';

/** Shown while the browser is open: the fixes for errors that Spotify shows there instead of sending them back. */
export function waitingHint(info: SetupInfo): string {
  return `If Spotify shows "Invalid redirect URI", add ${info.redirectUri} to your app and save. If it shows "Invalid client", copy the Client ID again.`;
}

/**
 * One-line fix for a failed sign-in or a failed test after it. Errors that aren't about setup keep
 * their own message.
 */
export function explainSignInError(error: unknown, info: SetupInfo): string {
  const failure = (error && typeof error === 'object' ? error : {}) as Partial<Failure>;
  const message = textOf(error);
  if (failure.endpoint === TOKEN_ENDPOINT && /invalid_client/i.test(message)) {
    return "Spotify doesn't recognise this Client ID. Copy it again from your app's page in the dashboard (the Client ID, not the client secret).";
  }
  if (failure.endpoint === TOKEN_ENDPOINT && /invalid_grant/i.test(message) && !failure.reauthenticate) {
    return `Spotify turned the sign-in down. Check that ${info.redirectUri} is saved under Redirect URIs, then connect again.`;
  }
  if (failure.status === 403) {
    return `This Spotify account isn't added to your developer app. Add its name and email under User Management in the dashboard (up to ${USERS_PER_CLIENT_ID} people), then connect again.`;
  }
  if (failure.status === 429 && /quota/i.test(message)) {
    return 'Your Spotify developer account has used up its request quota for now. Try again later.';
  }
  if (!failure.endpoint && /timed out/i.test(message)) {
    return `Sign-in didn't finish. ${waitingHint(info)}`;
  }
  return message;
}

/** The Android App Remote error for an app Spotify doesn't recognise, with the values to add. */
export function unknownAppFix(sha1: string | undefined): string {
  return `Spotify doesn't recognise this app. In the Spotify dashboard, add Android package ${ANDROID_PACKAGE} with SHA-1 ${sha1 || RELEASE_SHA1}, then save.`;
}
