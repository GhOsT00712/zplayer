import assert from 'node:assert/strict';

// Exercise the native exit path against a simulated Spotify Connect session.
export async function testExit(browser, url) {
  for (const type of ['TV', 'Smartphone']) {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    await page.addInitScript(type => {
      window.isTauri = true;
      window.events = [];
      const device = { id: 'active', name: type, type, is_active: true, is_restricted: false };
      window.__TAURI_INTERNALS__ = {
        transformCallback: () => 1,
        invoke: async (command, args) => {
          if (command === 'auth_restore') return true;
          if (command === 'auth_scopes') return ['user-library-read', 'user-library-modify', 'playlist-read-private',
            'playlist-read-collaborative', 'user-read-recently-played', 'user-read-playback-state', 'user-modify-playback-state'];
          if (command === 'plugin:app|exit') window.events.push('exit');
          if (command !== 'spotify_api') return;
          if (args.path === '/me/player/devices') return { devices: [device] };
          if (args.path === '/me/player') return { device, is_playing: true };
          if (args.path.startsWith('/me/player/pause')) {
            await new Promise(resolve => setTimeout(resolve, 100));
            window.events.push(args.method + ' ' + args.path);
            return;
          }
          throw Error('No preview library');
        },
      };
    }, type);
    await page.goto(url);
    await page.waitForSelector('.qp-tile:focus');
    await page.locator('.home-nav-item').filter({ hasText: 'settings' }).click();
    await page.waitForSelector('.row');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.qp-tile:visible');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => window.events.includes('exit'));
    assert.deepEqual(await page.evaluate(() => window.events),
      type === 'TV' ? ['PUT /me/player/pause?device_id=active', 'exit'] : ['exit']);
    await page.close();
  }
}
