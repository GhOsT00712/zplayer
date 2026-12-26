import { testExit } from './exit.mjs';
import { testSearch } from './search.mjs';
import { testUpNext } from './upNext.mjs';
import { testRetryFocus, testSearchRequests, testSinglesOnly } from './searchLoading.mjs';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const server = await createServer({ server: { host: '127.0.0.1', port: 0 } });
await server.listen();
let browser;
try {
  browser = await chromium.launch({ channel: process.env.TV_BROWSER || 'chrome' });
  await testExit(browser, server.resolvedUrls.local[0]);
  await testSearch(browser, server.resolvedUrls.local[0]);
  await Promise.all([testSearchRequests, testRetryFocus, testSinglesOnly].map(test => test(browser, server.resolvedUrls.local[0])));
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const focused = selector => page.waitForSelector(selector + ':focus');
  const press = async (key, selector) => {
    await page.keyboard.press(key);
    await focused(selector);
    if (key === 'Enter' || key === 'Escape') await page.waitForTimeout(450);
  };
  for (const width of [960, 1920, 3840, 1280]) {
    await page.setViewportSize({ width, height: width * 9 / 16 });
    await page.goto(server.resolvedUrls.local[0]);
    await focused('.qp-tile');
    await page.waitForSelector('.qp-section:nth-child(2) .qp-tile');
    const box = await page.locator('#root').boundingBox();
    assert.equal(box.width, width);
    assert.equal(box.height, width * 9 / 16);
    const arrow = await page.locator('.home-back').boundingBox();
    const menu = await page.locator('.home-nav').boundingBox();
    assert.equal(arrow.y, 36 * width / 1280);
    assert.ok(menu.y >= arrow.y + arrow.height && menu.y < box.height * .1);
    // Home is wider than the screen: Right walks to the last group and brings it inside the safe area.
    await page.waitForSelector('.qp-section:nth-child(3) .qp-tile');
    assert.equal(await page.locator('.qp-section:nth-child(3) .qp-title').textContent(), 'new muzic');
    const last = page.locator('.qp-section:last-child .qp-tile').last();
    for (let i = 0; i < 20 && !await last.evaluate(el => el === document.activeElement); i++) await page.keyboard.press('ArrowRight');
    const edge = await last.boundingBox();
    assert.ok(edge.x + edge.width <= width * (1 - 48 / 1280), 'the last tile stays inside the safe area');
    for (let i = 0; i < 20 && !await page.locator('.qp-tile').first().evaluate(el => el === document.activeElement); i++) await page.keyboard.press('ArrowLeft');
    assert.ok(await page.locator('.qp-tile').first().evaluate(el => el === document.activeElement));
  }
  assert.ok(await page.locator('.home-back').isVisible());
  assert.equal(await page.locator('.home-top').evaluate(el => getComputedStyle(el, '::before').content), 'none');
  assert.equal(await page.locator('.qp-tile:focus').evaluate(el => getComputedStyle(el).outlineStyle), 'none');
  await press('ArrowUp', '.home-nav-item:first-child');
  for (let i = 2; i <= 7; i++) await press('ArrowRight', '.home-nav-item:nth-child(' + i + ')');
  assert.equal(await page.locator('.home-nav-item:focus').evaluate(el => getComputedStyle(el).boxShadow), 'none');
  if (process.env.TV_SCREENSHOT) {
    await page.waitForTimeout(600);
    await page.screenshot({ path: process.env.TV_SCREENSHOT });
  }
  for (let i = 6; i >= 1; i--) await press('ArrowLeft', '.home-nav-item:nth-child(' + i + ')');
  await press('ArrowDown', '.qp-tile');
  await press('Enter', '.pivot-header');
  assert.ok(await page.locator('.home-back').isEnabled());
  // The strip on the left edge goes home. Left past the edge of any page reaches it, and Right goes back.
  await page.locator('.home-nav-item').first().focus();
  await press('ArrowLeft', '.home-strip');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.route:not([hidden]) .home');
  await focused('.qp-tile');
  await press('ArrowLeft', '.home-strip');
  await press('ArrowRight', '.qp-tile');
  await press('ArrowLeft', '.home-strip');
  await press('Enter', '.qp-tile');
  await press('Enter', '.pivot-header');
  await page.waitForSelector('.row');
  await press('ArrowDown', '.row');
  await press('ArrowDown', 'li:nth-child(2) > .row');
  await press('ArrowLeft', '.home-strip');
  await press('ArrowRight', 'li:nth-child(2) > .row');
  await press('ArrowLeft', '.home-strip');
  await press('Enter', '.qp-tile');
  await press('Enter', '.pivot-header');
  await page.waitForSelector('.row');
  await press('ArrowDown', '.row');
  await press('ArrowRight', '.row-heart');
  await press('ArrowLeft', '.row');
  await press('Enter', '.row.is-active');
  // Right past the heart reaches the player bar; Back in a scrolled list returns to its top first.
  await press('ArrowRight', '.row-heart');
  await press('ArrowRight', '.mini-controls button:nth-child(2)');
  await page.locator('.row').nth(12).focus();
  await page.waitForFunction(() => document.querySelector('.pivot-pane').scrollTop > 100);
  await press('Escape', 'li:first-child > .row');
  await press('Escape', '.qp-tile');
  const bar = await page.locator('.mini').boundingBox();
  assert.equal(bar.y + bar.height, page.viewportSize().height);
  assert.equal(bar.width, page.viewportSize().width);
  await press('ArrowUp', '.home-nav-item:first-child');
  await press('Enter', '.now-controls .round-lg');
  const back = await page.locator('.now .back-corner').boundingBox();
  assert.ok(Math.abs(back.x - 66) < 1 && Math.abs(back.y - 40) < 1);
  if (process.env.TV_PREVIEWS) await page.screenshot({ path: process.env.TV_PREVIEWS + '/NowPlaying.png' });
  await press('ArrowUp', '.seek');
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => +document.querySelector('.seek').value >= 10000);
  assert.equal(await page.locator('.now-headline').count(), 0);
  assert.ok(await page.locator('.now-title + .now-artist').isVisible());
  await press('ArrowUp', '.now-artist');
  await press('ArrowUp', '.now .back-corner');
  // Up next: its button comes before full screen, and the remote reaches the playlist's name and every song.
  await press('ArrowRight', '.now-next-button button');
  await testUpNext(page, press);
  await press('ArrowRight', '.now-top > button');
  await press('Enter', '.mosaic-controls button:nth-child(2)');
  assert.equal(await page.locator('.mosaic .seek, .mosaic-progress').count(), 1);
  assert.equal(await page.locator('.mosaic-controls input').count(), 0);
  assert.ok(await page.locator('.now').isHidden());
  assert.ok(await page.locator('.shell').isHidden());
  assert.equal(await page.locator('.mosaic-tile').first().evaluate(el => getComputedStyle(el).animationName), 'none');
  const hint = page.locator('.mosaic-hint');
  assert.equal(await hint.textContent(), 'Exit full screen');
  assert.ok(await hint.isVisible());
  if (process.env.TV_PREVIEWS) {
    await page.waitForTimeout(400);
    await page.screenshot({ path: process.env.TV_PREVIEWS + '/Fullscreen.png' });
  }
  await press('ArrowUp', '.mosaic .seek');
  await press('ArrowUp', '.mosaic .back-corner');
  await press('ArrowDown', '.mosaic .seek');
  await press('ArrowDown', '.mosaic-controls button:nth-child(2)');
  const layout = () => page.locator('.mosaic-tile').evaluateAll(tiles => tiles.map(t => t.style.cssText));
  const firstWall = await layout();
  const swaps = await page.locator('.mosaic-wall').evaluate(wall => new Promise(resolve => {
    const results = [];
    const timeout = setTimeout(() => resolve(results), 8000);
    wall.addEventListener('animationend', event => {
      if (event.animationName !== 'tile-incoming') return;
      const face = event.target;
      const tile = face.parentElement;
      const changed = face.naturalWidth > 0 && face.src !== tile.firstElementChild.src;
      setTimeout(() => {
        results.push(changed && tile.firstElementChild === face && !tile.getAnimations().length);
        if (results.length === 3) {
          clearTimeout(timeout);
          resolve(results);
        }
      }, 120);
    });
  }));
  assert.deepEqual(swaps, [true, true, true], 'each flip retains a different loaded face without replaying the entrance');
  assert.deepEqual(await layout(), firstWall);
  await page.waitForSelector('.mosaic.is-idle', { timeout: 7000 });
  await press('ArrowRight', '.mosaic-controls button:nth-child(3)');
  await page.waitForSelector('.mosaic:not(.is-idle)');
  await press('Escape', '.now-top > button');
  await press('Enter', '.mosaic-controls button:nth-child(2)');
  assert.notDeepEqual(await layout(), firstWall, 'reopening randomizes tile positions');
  await press('Escape', '.now-top > button');
  await press('Escape', '.home-nav-item:first-child');
  // New music: an album tile opens its album, the big tile everything new, and Back returns to what was pressed.
  const active = () => page.evaluate(() => document.activeElement.getAttribute('aria-label') ?? document.activeElement.textContent);
  const walkTo = async (tile, key = 'ArrowRight') => {
    const path = [];
    for (let i = 0; i < 30 && !await tile.evaluate(el => el === document.activeElement); i++) {
      path.push(await active());
      await page.keyboard.press(key);
    }
    assert.ok(await tile.evaluate(el => el === document.activeElement), `not on the way: ${path.join(' > ')}`);
  };
  await press('ArrowDown', '.qp-tile');
  const all = page.getByRole('button', { name: 'new muzic', exact: true });
  await walkTo(all);
  // the album tiles are the lower row: song, album, song, album
  assert.equal(await page.locator('.qp-section:nth-child(3) .qp-tile').count(), 5);
  const release = page.locator('.qp-section:nth-child(3) .qp-tile').nth(2);
  await page.keyboard.press('ArrowRight');
  if (!await release.evaluate(el => el === document.activeElement)) await page.keyboard.press('ArrowDown');
  assert.ok(await release.evaluate(el => el === document.activeElement), await active());
  const releaseName = await active();
  await page.keyboard.press('Enter');
  const albumTitle = page.locator('.page-head .page-title');
  await albumTitle.waitFor();
  const albumName = await albumTitle.textContent();
  assert.ok(releaseName.startsWith(albumName), releaseName);
  await page.waitForSelector('.row');
  await page.waitForTimeout(450);
  // From there to its artist, whose page lists it too, and back one page at a time.
  await focused('.page-actions button');
  const by = '.route:not([hidden]) .page-head button:not(.page-actions button)';
  await press('ArrowUp', by);
  const artistName = await active();
  await page.keyboard.press('Enter');
  await page.waitForSelector('.route:not([hidden]) [aria-label="albums and singles"] .row');
  assert.equal(await page.locator('.route:not([hidden]) .page-title').textContent(), artistName);
  // The singles load on the way down, so the remote can walk on to the release it came from.
  const title = () => page.evaluate(() => document.activeElement.querySelector('.row-title')?.textContent);
  for (let i = 0; i < 40 && await title() !== albumName; i++) {
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(60);
  }
  assert.equal(await title(), albumName);
  await press('Escape', '.section:first-child li:first-child > .row');
  await press('Escape', by);
  assert.equal(await active(), artistName);
  await press('Escape', '.qp-section:nth-child(3) .qp-tile');
  assert.equal(await active(), releaseName);
  await page.keyboard.press('ArrowLeft');
  assert.equal(await active(), 'new muzic');
  await press('Enter', '[aria-label="new songs"] li:first-child > .row');
  assert.equal(await page.locator('.hub-title').textContent(), 'new muzic');
  const firstAlbum = '[aria-label="new albums"] li:first-child > .row';
  for (let i = 0; i < 8 && !await page.locator(firstAlbum + ':focus').count(); i++) await page.keyboard.press('ArrowDown');
  await focused(firstAlbum);
  const row = await active();
  await page.keyboard.press('Enter');
  await albumTitle.waitFor();
  assert.ok(row.includes(await albumTitle.textContent()), row);
  await page.waitForTimeout(450);
  await press('Escape', firstAlbum);
  if (await page.locator('.pivot-pane').evaluate(el => el.scrollTop >= 100)) await press('Escape', '[aria-label="new songs"] li:first-child > .row');
  await press('Escape', '.qp-section:nth-child(3) .qp-tile');
  assert.equal(await active(), 'new muzic');
  // A song tile plays and stays put.
  const songTile = page.locator('.qp-section:nth-child(3) .qp-tile').nth(1);
  const songName = await songTile.getAttribute('aria-label');
  await songTile.focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(name => document.querySelector('.mini')?.textContent.includes(name), songName.split(' · ')[0]);
  assert.equal(await active(), songName);
  // Playlists Spotify makes: the big tile lists them, where the remote can open and remove, and Back returns.
  const spotify = page.getByRole('button', { name: 'from spotify', exact: true });
  await walkTo(spotify, 'ArrowLeft');
  const mine = '[aria-label="your spotify playlists"]';
  await press('Enter', mine + ' li:first-child > .row');
  assert.deepEqual(await page.locator(mine + ' .row-title').allTextContents(), ['Release Radar', 'Discover Weekly', 'Daily Mix 1', 'Flash FM']);
  assert.equal(await page.locator('.link-box input').count(), 1);
  // Their songs show once one plays; Back returns to its row.
  await page.keyboard.press('Enter');
  await page.getByText('press play to see the songs').waitFor();
  await walkTo(page.getByRole('button', { name: 'play', exact: true }).first());
  await page.keyboard.press('Enter');
  const comingUp = '[aria-label="playlist songs"]';
  await page.waitForFunction(list => document.querySelectorAll(list + ' .row').length > 10, comingUp);
  await press('ArrowDown', comingUp + ' li:first-child > .row');
  await press('Escape', mine + ' li:first-child > .row');
  await press('ArrowDown', mine + ' li:nth-child(2) > .row');
  await press('ArrowRight', mine + ' li:nth-child(2) > .row-heart');
  await page.keyboard.press('Enter');
  await page.waitForFunction(list => document.querySelectorAll(list + ' .row').length === 3, mine);
  await page.waitForFunction(list => document.activeElement.closest(list), mine);
  await press('Escape', '.qp-section:nth-child(2) .qp-tile');
  assert.equal(await active(), 'from spotify');
  assert.equal(await page.locator('.qp-section:nth-child(2) .qp-tile').count(), 4);
  // Playing from history moves that song to the front; the remote stays on it.
  const played = page.locator('.qp-section:last-child .qp-tile').nth(1);
  await walkTo(played);
  const playedName = await active();
  await page.keyboard.press('Enter');
  await page.waitForFunction(name => document.querySelector('.qp-section:last-child .qp-tile').getAttribute('aria-label') === name, playedName);
  assert.equal(await active(), playedName);
  // Sign out of the browser preview only.
  await page.locator('.home-nav-item').filter({ hasText: 'settings' }).click();
  await page.getByRole('button', { name: 'sign out', exact: true }).click();
  assert.equal(await page.locator('button:focus').textContent(), 'cancel');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('button:focus').textContent(), 'sign out');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'yes, sign out', exact: true }).click();
  await page.waitForSelector('.pair');
  assert.deepEqual(await page.locator('.pair button').allTextContents(), ['show code']);
  assert.match(await page.locator('.pair').innerText(), /connect TV/i);
  assert.doesNotMatch(await page.locator('.pair').innerText(), /camera/i);
  assert.deepEqual(errors, []);
  console.log('TV viewport, focus, playback, seek, idle and Back checks passed.');
} finally {
  await browser?.close();
  await server.close();
}
