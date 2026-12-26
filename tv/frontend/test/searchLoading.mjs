import assert from 'node:assert/strict';

const shown = selector => '.route:not([hidden]) ' + selector;

/** Opens search in the preview. Its Spotify logs every request in window.asked, and window.answer(path) can replace an answer. */
async function openSearch(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.setDefaultTimeout(5000);
  await page.route('**/mock/fakeSpotify.ts*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: await response.text() + `
      const call = FakeSpotify.prototype.call;
      window.asked = [];
      FakeSpotify.prototype.call = async function (path, method) {
        window.asked.push(path);
        const answer = await window.answer?.(path);
        if (answer?.status) throw answer;
        return answer ?? call.call(this, path, method);
      };` });
  });
  await page.goto(url);
  await page.waitForSelector('.qp-tile:focus');
  await page.locator('.home-nav-item').filter({ hasText: 'search' }).click();
  return {
    page,
    type: async text => { await page.locator(shown('.search-box input')).fill(text); await page.waitForTimeout(650); },
    titles: name => page.locator(shown(`[aria-label="${name}"] .row-title`)).allTextContents(),
    searches: () => page.evaluate(() => window.asked.filter(path => path.startsWith('/search')).map(path => {
      const query = new URL(path, location.href).searchParams;
      return [query.get('type'), query.get('offset'), query.get('q')].join(' ');
    })),
  };
}
const ALL = 'track,album,playlist,artist 0 ';

/** One request per query, also for "see more"; a retry is one request; a late answer never shows. */
export async function testSearchRequests(browser, url) {
  const { page, type, titles, searches } = await openSearch(browser, url);
  await type('li');
  for (const more of await page.locator(shown('.section-more')).all()) await more.click();
  assert.deepEqual(await searches(), [ALL + 'li']);

  await page.evaluate(() => { window.asked.length = 0; window.answer = path => path.startsWith('/search') ? { status: 500, message: 'down' } : undefined; });
  await type('coast');
  await page.waitForSelector(shown('.state-title:has-text("couldn\'t load this")'));
  await page.evaluate(() => { window.answer = undefined; });
  await page.locator(shown('.state-msg button')).click();
  await page.waitForSelector(shown('.row'));
  assert.deepEqual(await titles('artists'), ['Amber Coast']);
  assert.deepEqual(await searches(), [ALL + 'coast', ALL + 'coast'], 'one retry is one request');

  // the answer to "li" comes after the one to "fri"
  await page.evaluate(() => { window.answer = path => path.endsWith('q=li') ? new Promise(done => { window.late = done; }) : undefined; });
  await type('li');
  await type('fri');
  assert.deepEqual(await titles('playlists'), ['friday finds']);
  await page.evaluate(() => window.late());
  await page.waitForTimeout(200);
  assert.deepEqual(await titles('playlists'), ['friday finds']);
  assert.deepEqual(await titles('songs'), []);
  await page.close();
}

/** Retrying with the remote stays where it was, instead of jumping to the top of the page. */
export async function testRetryFocus(browser, url) {
  const { page, type } = await openSearch(browser, url);
  await type('coast');
  await page.evaluate(() => { window.answer = path => path.startsWith('/artists/') ? { status: 500, message: 'down' } : undefined; });
  await page.locator(shown('[aria-label="artists"] .row')).click();
  const retry = page.locator(shown('.state-msg button'));
  await retry.focus();
  // still failing: focus comes back to retry
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  assert.ok(await retry.evaluate(el => el === document.activeElement));
  // slow, then fine: nothing else takes the focus, and the first new row gets it
  await page.evaluate(() => { window.answer = path => path.startsWith('/artists/') ? new Promise(done => { window.late = done; }) : undefined; });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  assert.equal(await page.locator('.page-actions button:focus').count(), 0);
  await page.evaluate(() => { window.answer = undefined; window.late(); });
  await page.waitForSelector(shown('[aria-label="albums and singles"] li:first-child > .row') + ':focus');

  // a page further down that failed: focus waits on the last row, just above the new ones
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  if (!await page.locator(shown('.search-box')).count()) await page.keyboard.press('Escape');
  await page.evaluate(() => {
    const song = i => ({ item: { id: 's' + i, name: 'song ' + i, type: 'track', duration_ms: 1000, artists: [], album: { id: 'a', name: 'a' } } });
    const songs = from => Array.from({ length: 10 }, (_, i) => song(from + i));
    window.answer = path => !path.startsWith('/playlists/') ? undefined
      : path.includes('offset=0') ? { items: songs(0), next: 'more' } : window.fixed ? { items: songs(10), next: null } : { status: 500, message: 'down' };
  });
  await type('fri');
  await page.locator(shown('[aria-label="playlists"] .row')).click();
  await page.waitForSelector(shown('li:nth-child(10) > .row'));
  await page.locator(shown('.page-scroll')).evaluate(el => { el.scrollTop = el.scrollHeight; });
  const more = page.locator(shown('.loading-row button'));
  await more.focus();
  await page.evaluate(() => { window.fixed = true; });
  await page.keyboard.press('Enter');
  await page.waitForSelector(shown('li:nth-child(10) > .row') + ':focus');
  await page.waitForSelector(shown('li:nth-child(11) > .row'));
  await page.close();
}

/** An artist with singles but no albums, below many of your songs: the remote can walk down to the singles. */
export async function testSinglesOnly(browser, url) {
  const { page, type } = await openSearch(browser, url);
  await page.evaluate(() => {
    const single = i => ({ id: 's' + i, name: 'only single ' + i, album_type: 'single', release_date: '2024', images: [], artists: [] });
    window.answer = path => !path.startsWith('/artists/') ? undefined
      : { items: path.includes('include_groups=single') ? [1, 2, 3].map(single) : [], next: null };
  });
  await type('coast');
  await page.locator(shown('[aria-label="artists"] .row')).click();
  await page.waitForSelector('.page-actions button:focus');
  await page.locator(shown('.page-body .row')).nth(10).waitFor(); // your songs come first
  const focused = () => page.evaluate(() => document.activeElement.querySelector('.row-title')?.textContent);
  for (let i = 0; i < 40 && await focused() !== 'only single 3'; i++) {
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(40);
  }
  assert.equal(await focused(), 'only single 3');
  await page.close();
}
