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
    pivot: async name => { await page.locator(shown('.pivot-header')).filter({ hasText: name }).click(); await page.waitForTimeout(150); },
    titles: () => page.locator(shown('.row-title')).allTextContents(),
    searches: () => page.evaluate(() => window.asked.filter(path => path.startsWith('/search')).map(path => {
      const query = new URL(path, location.href).searchParams;
      return [query.get('type'), query.get('offset'), query.get('q')].join(' ');
    })),
  };
}
const ALL = 'track,album,playlist,artist 0 ';

/** One request per query, whatever is looked at; one retry for everything; a late answer never shows. */
export async function testSearchRequests(browser, url) {
  const { page, type, pivot, titles, searches } = await openSearch(browser, url);
  await type('li');
  for (const name of ['albums', 'playlists', 'artists', 'songs']) await pivot(name);
  assert.deepEqual(await searches(), [ALL + 'li']);

  await page.evaluate(() => { window.asked.length = 0; window.answer = path => path.startsWith('/search') ? { status: 500, message: 'down' } : undefined; });
  await type('coast');
  await page.waitForSelector(shown('.state-title:has-text("couldn\'t load this")'));
  await page.evaluate(() => { window.answer = undefined; });
  await page.locator(shown('.state-msg button')).click();
  await page.waitForSelector(shown('.row'));
  await pivot('artists');
  assert.deepEqual(await titles(), ['Amber Coast']);
  assert.deepEqual(await searches(), [ALL + 'coast', ALL + 'coast'], 'one retry is one request, for all four pivots');

  // the answer to "li" comes after the one to "fri"
  await page.evaluate(() => { window.answer = path => path.endsWith('q=li') ? new Promise(done => { window.late = done; }) : undefined; });
  await pivot('playlists');
  await type('li');
  await type('fri');
  assert.deepEqual(await titles(), ['friday finds']);
  await page.evaluate(() => window.late());
  await page.waitForTimeout(200);
  assert.deepEqual(await titles(), ['friday finds']);
  await page.close();
}

/** Pages of nothing but nulls: read only for the pivot on screen, a few at a time, and never taken for the end. */
export async function testBlankPages(browser, url) {
  const { page, type, pivot, titles, searches } = await openSearch(browser, url);
  await page.evaluate(() => {
    const blank = { items: Array(10).fill(null), next: 'more' };
    window.answer = path => {
      const query = new URL(path, location.href).searchParams;
      if (!path.startsWith('/search') || !query.get('type').includes('playlist')) return;
      if (query.get('offset') === '80') return { playlists: { items: [{ id: 'p', name: 'far away' }], next: null } };
      return { tracks: { items: [], next: null }, albums: { items: [], next: null }, artists: { items: [], next: null }, playlists: blank };
    };
  });
  await type('aaa');
  await type('bbb');
  await page.waitForTimeout(300);
  assert.deepEqual(await searches(), [ALL + 'aaa', ALL + 'bbb'], 'a pivot nobody looks at reads no further');
  await pivot('playlists');
  await page.waitForSelector(shown('.state-title:has-text("nothing found yet")'));
  assert.deepEqual((await searches()).slice(2), [10, 20, 30, 40].map(offset => `playlist ${offset} bbb`));
  await page.locator(shown('.state-msg button')).focus();
  await page.keyboard.press('Enter');
  await page.waitForSelector(shown('.row:has-text("far away")') + ':focus');
  assert.deepEqual(await titles(), ['far away']);
  await page.close();
}

/** Retrying with the remote stays where it was, instead of jumping to the top of the page. */
export async function testRetryFocus(browser, url) {
  const { page, type, pivot } = await openSearch(browser, url);
  await type('coast');
  await pivot('artists');
  await page.evaluate(() => { window.answer = path => path.startsWith('/artists/') ? { status: 500, message: 'down' } : undefined; });
  await page.locator(shown('.row:has-text("Amber Coast")')).click();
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
  await page.evaluate(() => { window.answer = path => path.includes('offset=10') ? { status: 500, message: 'down' } : undefined; });
  await type('li');
  await pivot('songs');
  await page.locator(shown('.pivot-pane')).evaluate(el => { el.scrollTop = el.scrollHeight; });
  const more = page.locator(shown('.loading-row button'));
  await more.focus();
  await page.evaluate(() => { window.answer = undefined; });
  await page.keyboard.press('Enter');
  await page.waitForSelector(shown('li:nth-child(10) > .row') + ':focus');
  await page.waitForSelector(shown('li:nth-child(11) > .row'));
  await page.close();
}

/** An artist with singles but no albums, below many of your songs: the remote can walk down to the singles. */
export async function testSinglesOnly(browser, url) {
  const { page, type, pivot } = await openSearch(browser, url);
  await page.evaluate(() => {
    const single = i => ({ id: 's' + i, name: 'only single ' + i, album_type: 'single', release_date: '2024', images: [], artists: [] });
    window.answer = path => !path.startsWith('/artists/') ? undefined
      : { items: path.includes('include_groups=single') ? [1, 2, 3].map(single) : [], next: null };
  });
  await type('coast');
  await pivot('artists');
  await page.locator(shown('.row:has-text("Amber Coast")')).click();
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
