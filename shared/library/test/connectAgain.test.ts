import { describe, expect, it } from 'vitest';
import { connect, RefusedError } from '../src/react/connect';
import type { AuthPort } from '../src/react/LibraryProvider';
import { FakeSpotify } from './fakeSpotify';

describe('connecting again', () => {
  const port = (signIn: () => Promise<void>) => {
    const calls: string[] = [];
    const auth = { signIn, signOut: async () => void calls.push('signOut') } as unknown as AuthPort;
    return { auth, calls };
  };

  it('a cancelled attempt leaves the current sign-in alone', async () => {
    const { auth, calls } = port(async () => { throw { message: 'cancelled' }; });
    await expect(connect(auth, new FakeSpotify(), 'id')).rejects.toEqual({ message: 'cancelled' });
    expect(calls).toEqual([]);
  });

  it('an account Spotify refuses is signed out again, a dropped connection is not', async () => {
    const spotify = new FakeSpotify();
    const { auth, calls } = port(async () => {});
    spotify.failOn = () => ({ status: null, message: 'Network request failed' });
    await connect(auth, spotify, 'id');
    expect(calls).toEqual([]);
    spotify.failOn = () => ({ status: 403, message: 'not registered' });
    await expect(connect(auth, spotify, 'id')).rejects.toBeInstanceOf(RefusedError);
    expect(calls).toEqual(['signOut']);
  });
});
