import assert from 'node:assert/strict';

// Search with the remote only: type, change pivots, open an album, playlists and an artist, and come back to the same results.
export async function testSearch(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.setDefaultTimeout(5000);
  const shown = selector => '.route:not([hidden]) ' + selector;
  const press = async (key, selector) => {
    await page.keyboard.press(key);
    await page.waitForSelector(shown(selector) + ':focus');
    if (key === 'Enter' || key === 'Escape') await page.waitForTimeout(450);
  };
  const pivot = async (key, name) => {
    await press(key, '.pivot-header[aria-selected=true]');
    assert.equal(await page.locator(shown('.pivot-header:focus')).textContent(), name);
  };
  const rows = () => page.locator(shown('.row-title')).allTextContents();
  await page.goto(url);
  await page.waitForSelector('.qp-tile:focus');
  await page.locator('.home-nav-item').filter({ hasText: 'search' }).click();
  await page.locator(shown('.search-box input')).focus();
  await page.keyboard.type('li');
  await page.waitForSelector(shown('.row'));

  // Down goes to the pivot that is showing, and OK on another one keeps the query.
  await pivot('ArrowDown', 'songs');
  await press('ArrowRight', '.pivot-header:nth-child(2)');
  await pivot('Enter', 'albums');
  assert.equal(await page.locator(shown('.search-box input')).inputValue(), 'li');
  assert.ok((await rows()).includes('Tidal Lines'));
  await press('ArrowDown', 'li:first-child > .row');
  await pivot('ArrowUp', 'albums');

  // An album opens on play, and Back returns to its row.
  await press('ArrowDown', 'li:first-child > .row');
  await press('Enter', '.page-actions button');
  await press('Escape', 'li:first-child > .row');

  // Someone else's playlist lists its songs; Spotify's own says it can't, and still has play.
  await page.locator(shown('.search-box input')).fill('fri');
  await page.locator(shown('.pivot-header')).filter({ hasText: 'playlists' }).click();
  await page.waitForSelector(shown('.row:has-text("friday finds")'));
  assert.deepEqual(await rows(), ['friday finds']);
  await page.locator(shown('.row')).click();
  await page.waitForSelector(shown('.page-body .row'));
  await page.keyboard.press('Escape');
  await page.locator(shown('.search-box input')).fill('deep');
  await page.locator(shown('.row:has-text("deep focus beats")')).click();
  await page.waitForSelector(shown('.notice-title:has-text("songs not listed")'));
  assert.ok(await page.locator(shown('.page-actions button')).isEnabled());

  // An artist opens on play, and Down goes through the albums and singles.
  await page.keyboard.press('Escape');
  await page.locator(shown('.search-box input')).fill('coast');
  await press('ArrowDown', '.pivot-header[aria-selected=true]');
  await press('ArrowRight', '.pivot-header:nth-child(2)');
  await pivot('Enter', 'artists');
  await page.waitForSelector(shown('.row:has-text("Amber Coast")'));
  await press('ArrowDown', '.row');
  await press('Enter', '.page-actions button');
  await page.waitForSelector(shown('[aria-label="albums and singles"] .row'));
  for (let i = 0; i < 60 && !await page.locator(shown('[aria-label="albums and singles"] .row:focus')).count(); i++) await page.keyboard.press('ArrowDown');
  await press('Enter', '.page-actions button');
  await press('Escape', '[aria-label="albums and singles"] .row');
  await page.keyboard.press('Escape'); // back to the first row of a scrolled page
  if (!await page.locator(shown('.search-box')).count()) await page.keyboard.press('Escape');
  await page.waitForSelector(shown('.row:has-text("Amber Coast")') + ':focus');

  await page.locator(shown('.search-box input')).fill('zzzz');
  await page.waitForSelector(shown('.empty:has-text(\'no artists match "zzzz"\')'));
  assert.equal(await page.locator(shown('[role=status]')).textContent(), 'nothing found');
  await page.close();
}
