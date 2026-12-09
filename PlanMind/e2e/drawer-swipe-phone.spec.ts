import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { login, resetPrefs } from './helpers';

// The phone drawer follows a finger (shell/drawerSwipe.ts): pulled right from the left edge it comes out, pulled left on it or on the
// scrim it goes back, and a short or slanted pull leaves it where it was. Phone project, a real touch stream (CDP).
function finger(cdp: CDPSession) {
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
  return {
    async pull(from: { x: number; y: number }, dx: number, dy = 0, steps = 10) {
      await send('touchStart', from.x, from.y);
      for (let i = 1; i <= steps; i++) { await send('touchMove', from.x + (dx * i) / steps, from.y + (dy * i) / steps); await new Promise(r => setTimeout(r, 16)); }
      await new Promise(r => setTimeout(r, 120));   // rest before lifting: settled by distance, not by a fling
      await send('touchEnd');
    },
  };
}
const shut = async (page: Page) => { await expect(page.locator('#sidebar')).toBeHidden(); await expect(page.locator('#shell')).not.toHaveClass(/drawer-open/); };
const opened = async (page: Page) => {
  await expect(page.locator('#shell')).toHaveClass(/drawer-open/);
  await expect.poll(async () => (await page.locator('#sidebar').boundingBox())?.x).toBe(0);
};
test.afterEach(async ({ baseURL }) => { await resetPrefs(baseURL!); });

test('a finger pulls the drawer out from the left edge and pushes it back, on the drawer or on the scrim', async ({ page }) => {
  await login(page);
  const cdp = await page.context().newCDPSession(page), f = finger(cdp);
  await shut(page);
  // Mid-pull the drawer is drawn and part way out.
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 6, y: 400, id: 1 }] });
  for (let x = 16; x <= 106; x += 15) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: 402, id: 1 }] }); }
  await expect(page.locator('#sidebar')).toBeVisible();
  const mid = (await page.locator('#sidebar').boundingBox())!;
  expect(mid.x, 'part way out with the finger').toBeLessThan(0);
  expect(mid.x + mid.width, 'its edge is near the finger').toBeGreaterThan(80);
  await new Promise(r => setTimeout(r, 120));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await opened(page);

  // Pushed back on the drawer itself.
  await f.pull({ x: 230, y: 500 }, -180);
  await shut(page);

  // Out again, then pushed back on the scrim.
  await f.pull({ x: 4, y: 300 }, 220);
  await opened(page);
  await f.pull({ x: 350, y: 300 }, -200);
  await shut(page);
});

test('a short pull, a slanted one, or one that starts away from the edge leaves the drawer where it was', async ({ page }) => {
  await login(page);
  const cdp = await page.context().newCDPSession(page), f = finger(cdp);
  await f.pull({ x: 6, y: 400 }, 60);           // under a third of the drawer: back in
  await shut(page);
  await f.pull({ x: 6, y: 300 }, 120, 160);     // mostly down: not a pull
  await shut(page);
  await f.pull({ x: 120, y: 400 }, 200);        // not from the edge
  await shut(page);
  await page.locator('#menu').tap();
  await opened(page);
  await f.pull({ x: 150, y: 300 }, -50);        // a short push back: stays open
  await opened(page);
  await f.pull({ x: 150, y: 250 }, -20, 200);   // scrolling the date list: stays open
  await opened(page);
  await page.locator('#drawer-close').tap();
  await shut(page);
});
