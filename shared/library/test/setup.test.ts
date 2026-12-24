import { describe, expect, it } from 'vitest';
import {
  ANDROID_REDIRECT, IOS_REDIRECT, RELEASE_SHA1, WINDOWS_REDIRECT, explainSignInError, findClientId, isClientId, setupGuide, unknownAppFix,
  type SetupInfo,
} from '../src/core/setup';

const ID = '0123456789abcdef0123456789abcdef';
const windows: SetupInfo = { platform: 'windows', redirectUri: WINDOWS_REDIRECT };
const android: SetupInfo = { platform: 'android', redirectUri: ANDROID_REDIRECT };
const values = (info: SetupInfo) => setupGuide(info).steps.flatMap(step => step.values ?? []).map(value => value.value);

describe('findClientId', () => {
  it('finds the ID alone, in a line of text and in the dashboard link', () => {
    expect(findClientId(ID)).toBe(ID);
    expect(findClientId(`  Client ID\n${ID.toUpperCase()}  `)).toBe(ID);
    expect(findClientId(`https://developer.spotify.com/dashboard/${ID}/settings`)).toBe(ID);
  });

  it('ignores text without exactly 32 hex characters', () => {
    expect(findClientId('')).toBeUndefined();
    expect(findClientId(null)).toBeUndefined();
    expect(findClientId(ID.slice(1))).toBeUndefined();
    expect(findClientId(`${ID}0`)).toBeUndefined();
    expect(findClientId(ID.replace('a', 'g'))).toBeUndefined();
  });

  it('isClientId checks the whole field', () => {
    expect(isClientId(` ${ID} `)).toBe(true);
    expect(isClientId(`id ${ID}`)).toBe(false);
  });
});

describe('setupGuide', () => {
  it('gives Windows its redirect URI and no Android values', () => {
    expect(values(windows)).toEqual([WINDOWS_REDIRECT]);
    expect(setupGuide(windows).steps[0]?.opensDashboard).toBe(true);
  });

  it('gives Android the redirect, package and the phone\'s own SHA-1 when known', () => {
    expect(values(android)).toEqual([ANDROID_REDIRECT, 'io.zplayer.android', RELEASE_SHA1]);
    expect(values({ ...android, sha1: 'AA:BB' })).toContain('AA:BB');
  });

  it('gives iPhone its redirect URI and the bundle ID it was installed under', () => {
    const ios: SetupInfo = { platform: 'ios', redirectUri: IOS_REDIRECT };
    expect(values(ios)).toEqual([IOS_REDIRECT, 'io.zplayer.ios']);
    expect(values({ ...ios, bundleId: 'io.zplayer.ios.ABC123' })).toEqual([IOS_REDIRECT, 'io.zplayer.ios.ABC123']);
    expect(setupGuide(ios).everywhere.values?.map(v => v.value)).toEqual([WINDOWS_REDIRECT]);
  });

  it('shows how one Client ID covers the other platform', () => {
    expect(setupGuide(windows).everywhere.values?.map(v => v.value)).toContain(ANDROID_REDIRECT);
    expect(setupGuide(android).everywhere.values?.map(v => v.value)).toEqual([WINDOWS_REDIRECT]);
  });
});

describe('explainSignInError', () => {
  const token = 'https://accounts.spotify.com/api/token';

  it('turns setup errors into one-line fixes', () => {
    expect(explainSignInError({ status: 400, message: 'invalid_client', endpoint: token }, windows)).toMatch(/Client ID/);
    expect(explainSignInError({ status: 400, message: 'invalid_grant', endpoint: token }, windows)).toContain(WINDOWS_REDIRECT);
    expect(explainSignInError({ status: 403, message: 'Check settings on developer.spotify.com/dashboard, the user may not be registered.', endpoint: 'GET /v1/me' }, android))
      .toMatch(/User Management/);
    expect(explainSignInError({ message: 'Sign-in timed out after five minutes. Try connect again.' }, android)).toContain(ANDROID_REDIRECT);
  });

  it('keeps other messages as they are', () => {
    expect(explainSignInError({ message: 'Network request failed', endpoint: token }, windows)).toBe('Network request failed');
    expect(explainSignInError('A sign-in attempt is already open.', windows)).toBe('A sign-in attempt is already open.');
    expect(explainSignInError({ status: 400, message: 'invalid_grant', endpoint: token, reauthenticate: true }, windows)).toBe('invalid_grant');
  });

  it('names the values for an app Spotify does not recognise', () => {
    expect(unknownAppFix(undefined)).toContain(RELEASE_SHA1);
    expect(unknownAppFix('AA:BB')).toContain('AA:BB');
  });
});
