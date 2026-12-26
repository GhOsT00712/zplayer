import { describe, expect, it } from 'vitest';
import { canFindArtist, createArtistLookup, type ArtistRef, type Song } from '../src/core';

const song = (id: string, uri = `spotify:track:${id}`): Song =>
  ({ id, uri, title: id, artists: [{ id: `name:${id}`, name: id }], album: { id: 'a', name: 'a' }, durationMs: 1 });
const [a, b] = [song('a'), song('b')];

/** Now playing with a Spotify that answers only when told to. */
function setup() {
  const asked: { song: Song; answer: (artist?: ArtistRef) => void; fail: (error: unknown) => void }[] = [];
  const opened: string[] = [];
  const now: { song?: Song } = { song: a };
  const lookup = createArtistLookup({
    find: (of) => new Promise((answer, fail) => asked.push({ song: of, answer, fail })),
    shown: () => now.song,
    open: (artist) => opened.push(artist.name),
  });
  const reply = (n: number) => asked[n]!.answer({ id: `ar-${asked[n]!.song.id}`, name: asked[n]!.song.id });
  return { asked, opened, now, lookup, reply };
}

describe('the artist of the playing song', () => {
  it('opens once, however often the same name is tapped while Spotify is asked', async () => {
    const { asked, opened, lookup, reply } = setup();
    const taps = [lookup.tap(a), lookup.tap(a)];
    reply(0);
    await Promise.all(taps);
    expect([asked.length, opened]).toEqual([1, ['a']]);
  });

  it('a tap on the next song wins at once, and the late answer to the first opens nothing', async () => {
    const { asked, opened, now, lookup, reply } = setup();
    const first = lookup.tap(a);
    now.song = b;
    const second = lookup.tap(b);
    expect(asked.map((ask) => ask.song.id)).toEqual(['a', 'b']);
    reply(0);
    await first;
    expect(opened).toEqual([]);
    reply(1);
    await second;
    expect(opened).toEqual(['b']);
  });

  it('opens nothing when the song changed without another tap', async () => {
    const { opened, now, lookup, reply } = setup();
    const tap = lookup.tap(a);
    now.song = b;
    reply(0);
    await tap;
    expect(opened).toEqual([]);
  });

  it('opens nothing after now playing was closed, even if it is open again on the same song; a new tap works', async () => {
    const { asked, opened, lookup, reply } = setup();
    const first = lookup.tap(a);
    lookup.cancel();
    reply(0);
    await first;
    expect(opened).toEqual([]);
    const second = lookup.tap(a);
    expect(asked).toHaveLength(2);
    reply(1);
    await second;
    expect(opened).toEqual(['a']);
  });

  it('reports a failure, but not of a lookup that no longer matters, and can be tried again', async () => {
    const { asked, lookup } = setup();
    const first = lookup.tap(a);
    asked[0]!.fail({ status: 500, message: 'down' });
    await expect(first).rejects.toMatchObject({ status: 500 });
    const second = lookup.tap(a);
    lookup.cancel();
    asked[1]!.fail({ status: 500, message: 'down' });
    await expect(second).resolves.toBeUndefined();
  });

  it("can't be found for a local file, which Spotify has no page for", () => {
    expect(canFindArtist(a)).toBe(true);
    expect(canFindArtist(song('x', 'spotify:local:me:album:x:100'))).toBe(false);
    expect(canFindArtist({ ...a, artists: [] })).toBe(false);
    expect(canFindArtist({ ...song('x', 'spotify:local:x'), artists: [{ id: 'ar-1', name: 'x' }] })).toBe(true);
  });
});
