import assert from 'node:assert/strict';

/** Starts on the up next button in now playing, and ends there with the list closed. */
export async function testUpNext(page, press) {
  const size = page.viewportSize();
  const list = '.now-next';
  const visible = () => page.evaluate(() => {
    const at = document.activeElement.getBoundingClientRect(), box = document.querySelector('.now-next').getBoundingClientRect();
    return at.top >= box.top - 1 && at.bottom <= box.bottom + 1;
  });
  assert.equal(await page.locator(list).count(), 0, 'starts hidden');
  // many TVs report a narrow screen: the list sits beside the song there too
  for (const viewport of [{ width: 960, height: 540 }, size]) {
    await page.setViewportSize(viewport);
    await press('Enter', '.now-next-button button[aria-pressed=true]');
    await page.waitForSelector(list + ' .next-row');
    assert.equal(await page.locator(list + '.is-beside').count(), 1);
    const [seek, box] = [await page.locator('.now-seek').boundingBox(), await page.locator(list).boundingBox()];
    assert.ok(seek.x + seek.width <= box.x, 'beside, not over');
    const rows = await page.locator(list + ' .next-row').count();
    assert.ok(rows > 3 && rows <= 20);
    await press('ArrowDown', list + ' button');
    await page.locator(list + ' button').first().focus();
    for (let i = 1; i < await page.locator(list + ' button').count(); i++) {
      await page.keyboard.press('ArrowDown');
      assert.ok(await page.locator(list + ' button').nth(i).evaluate(el => el === document.activeElement), `Down reaches row ${i}`);
      assert.ok(await visible(), `row ${i} is on screen`);
    }
    await press('ArrowLeft', '.now-controls button');
    await page.locator('.now-next-button button').focus();
    await press('Enter', '.now-next-button button[aria-pressed=false]');
    assert.equal(await page.locator(list).count(), 0);
  }
  // pressing a song plays it and takes it off the list; the remote stays in the list
  await press('Enter', '.now-next-button button[aria-pressed=true]');
  const fifth = page.locator(list + ' .next-row').nth(4);
  const title = await fifth.locator('.next-title').innerText();
  await fifth.focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(text => document.querySelector('.now-title').textContent === text, title);
  await page.waitForFunction(() => document.activeElement.closest('.now-next'));
  await page.waitForTimeout(1200);
  assert.ok(await page.evaluate(() => !!document.activeElement.closest('.now-next')), 'focus stays in the list');
  await page.locator('.now-next-button button').focus();
  await press('Enter', '.now-next-button button[aria-pressed=false]');
}
