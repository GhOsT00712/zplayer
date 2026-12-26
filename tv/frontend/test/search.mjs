import assert from 'node:assert/strict';

// Search with the remote only: type, see more, open an album, playlists and an artist, and come back to the same results.
export async function testSearch(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.setDefaultTimeout(5000);
  const shown = selector => '.route:not([hidden]) ' + selector;
  const press = async (key, selector) => {
    await page.keyboard.press(key);
    await page.waitForSelector(shown(selector) + ':focus');
    if (key === 'Enter' || key === 'Escape') await page.waitForTimeout(450);
  };
  const list = name => `[aria-label="${name}"]`;
  const rows = name => page.locator(shown(list(name) + ' .row-title')).allTextContents();
  await page.goto(url);
  await page.waitForSelector('.qp-tile:focus');
  await page.locator('.home-nav-item').filter({ hasText: 'search' }).click();
  await page.locator(shown('.search-box input')).focus();
  await page.keyboard.type('li');
  await page.waitForSelector(shown('.row'));

  // Down goes from the box to the first song and on to "see more", which shows ten and stays with the new ones.
  assert.equal((await rows('songs')).length, 5);
  await press('ArrowDown', list('songs') + ' li:first-child > .row');
  for (let i = 2; i <= 5; i++) await press('ArrowDown', list('songs') + ` li:nth-child(${i}) > .row`);
  await press('ArrowDown', '[aria-label="see more songs"]');
  await press('Enter', list('songs') + ' li:nth-child(6) > .row');
  assert.equal((await rows('songs')).length, 10);
  assert.equal((await rows('albums')).length, 5, 'only songs grew');
  for (let i = 7; i <= 10; i++) await press('ArrowDown', list('songs') + ` li:nth-child(${i}) > .row`);
  await press('ArrowDown', '[aria-label="see less songs"]');
  await press('Enter', '[aria-label="see more songs"]');
  assert.equal((await rows('songs')).length, 5);

  // An album opens on play, and Back returns to its row.
  const album = list('albums') + ' li:first-child > .row';
  await press('ArrowDown', album);
  await press('Enter', '.page-actions button');
  await press('Escape', album);

  // Someone else's playlist lists its songs; Spotify's own says it can't, and still has play.
  await page.locator(shown('.search-box input')).fill('fri');
  await page.waitForSelector(shown('.row:has-text("friday finds")'));
  assert.deepEqual(await rows('playlists'), ['friday finds']);
  assert.equal(await page.locator(shown('.section')).count(), 1, 'types without a match are left out');
  await page.locator(shown('.row')).click();
  await page.waitForSelector(shown('.page-body .row'));
  await page.keyboard.press('Escape');
  await page.locator(shown('.search-box input')).fill('deep');
  await page.locator(shown('.row:has-text("deep focus beats")')).click();
  await page.waitForSelector(shown('.notice-title:has-text("press play to see the songs")'));
  assert.ok(await page.locator(shown('.page-actions button')).isEnabled());

  // An artist opens on play, and Down goes through the albums and singles.
  await page.keyboard.press('Escape');
  await page.locator(shown('.search-box input')).fill('coast');
  const artist = list('artists') + ' .row';
  await page.waitForSelector(shown(artist));
  await page.locator(shown(artist)).focus();
  await press('Enter', '.page-actions button');
  await page.waitForSelector(shown('[aria-label="albums and singles"] .row'));
  for (let i = 0; i < 60 && !await page.locator(shown('[aria-label="albums and singles"] .row:focus')).count(); i++) await page.keyboard.press('ArrowDown');
  await press('Enter', '.page-actions button');
  await press('Escape', '[aria-label="albums and singles"] .row');
  await page.keyboard.press('Escape'); // back to the first row of a scrolled page
  if (!await page.locator(shown('.search-box')).count()) await page.keyboard.press('Escape');
  await page.waitForSelector(shown(artist) + ':focus');

  await page.locator(shown('.search-box input')).fill('zzzz');
  await page.waitForSelector(shown('.empty:has-text(\'nothing matches "zzzz"\')'));
  assert.equal(await page.locator(shown('[role=status]')).textContent(), 'nothing found');
  await page.close();
}
