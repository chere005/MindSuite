import { expect, test } from '@playwright/test';
import { apiLogin, farDate, login, resetPrefs } from './helpers';
import { DAYS, removeStores, writeStores } from './calmind-allday';
import { OWNER } from './people';

// On a desktop the AM/PM switch and the CalMind button stay on the Schedule heading's line: that costs the schedule no height, and the sidebar can
// be hidden there, which would take the choices with it. The phone's menu items (day-menu-phone.spec.ts) are not drawn on a desktop. Desktop project.
const DAY = farDate(491);
test.afterEach(async ({ baseURL }) => {
  await resetPrefs(baseURL!);
  const api = await apiLogin(baseURL!, OWNER);
  await api.post({ action: 'setCalmind', hidden: false });
  await api.dispose();
});

test('a desktop keeps both controls on the Schedule heading, shows no corner word, and its sidebar has no phone choices', async ({ page }) => {
  await login(page, OWNER);
  await page.locator('#jump-date').fill(DAY);
  await expect(page.locator('#sidebar .date-row.selected')).toHaveAttribute('data-date', DAY);
  const head = page.locator('.day-sechead');
  await expect(head.locator('.day-calbtn')).toBeVisible();
  await expect(head.locator('.day-half')).toBeVisible();
  await expect(page.locator('.day-corner')).toHaveCount(0);
  await expect(page.locator('#day-tools')).toBeHidden();
  await expect(page.locator('#menu')).toBeHidden();
  // Hiding the sidebar leaves the choices where they are.
  await page.locator('#sidebar-toggle').click();
  await expect(page.locator('#sidebar')).toBeHidden();
  await expect(head.locator('.day-half')).toBeVisible();
  await head.locator('.day-half button[data-half=pm]').click();
  await expect(page.locator('.day-sched')).toHaveAttribute('data-half', 'pm');
  await page.locator('#sidebar-toggle').click();
});

// The timed grid on a desktop is exactly where origin/main (c342c818) drew it, on a day with no all-day events: measured there at 1280x800
// (timeline x, y, width, height; lanes x, y, width, height), AM and PM, CalMind shown and hidden. The all-day strip and the menu change moved nothing.
// The suite's shared top bar (2026-11-15) is 64px with 10px under it where main had a 46px bar and the page's 10px top padding: the grid
// starts 18px lower and is 18px shorter; nothing else moved.
// 2026-12-04 (e012d2dc): the desktop page fills the workspace instead of stopping at main's 910px, so at 1280px the Day is 110px wider and
// starts 55px further left: x and the widths below are re-measured; y and the heights are main's still.
// 2026-12-21: the suite's typeface sets the lines above and below the grid a little taller: it starts 2px lower and is 6px shorter.
const BAR_GREW = 18, TYPE_Y = 2, TYPE_H = 6;
// Exact on macOS and Linux. Windows has no Inter, so the page falls back to Segoe UI, whose taller line boxes above and below the grid put
// it about 1 px lower and 4 px shorter than main measured: there each edge may be off by this much, and the boxes must still be the same
// in both halves with CalMind shown and hidden (what the menu change must not move).
const FONT_PX = process.platform === 'win32' ? { y: 2, h: 5 } : { y: 0, h: 0 };
const MAIN = { timeline: [308, 141 + BAR_GREW + TYPE_Y, 450, 509 - BAR_GREW - TYPE_H], lanes: [342, 146 + BAR_GREW + TYPE_Y, 416, 498 - BAR_GREW - TYPE_H] };
test.describe('the timed grid against origin/main', () => {
  test.beforeAll(writeStores);
  test.afterAll(removeStores);
  for (const day of ['timedOnly', 'empty'] as const) {
    test(`1280x800, ${day}: timeline and lanes keep main's boxes in both halves with CalMind shown and hidden`, async ({ page, baseURL }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await login(page, OWNER);
      await page.locator('#jump-date').fill(DAYS[day]);
      await expect(page.locator('#sidebar .date-row.selected')).toHaveAttribute('data-date', DAYS[day]);
      const boxes = () => page.evaluate(() => {
        const r = (e: Element) => { const b = e.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map(n => Math.round(n)); };
        return { timeline: r(document.querySelector('.day-timeline')!), lanes: r(document.querySelector('.day-lanes')!) };
      });
      let first: Awaited<ReturnType<typeof boxes>> | null = null;
      for (const hidden of [false, true]) {
        const api = await apiLogin(baseURL!, OWNER); await api.post({ action: 'setCalmind', hidden }); await api.dispose();
        await page.reload();
        await page.locator('#jump-date').fill(DAYS[day]);
        await expect(page.locator('#sidebar .date-row.selected')).toHaveAttribute('data-date', DAYS[day]);
        for (const half of ['am', 'pm']) {
          await page.locator(`.day-half button[data-half=${half}]`).click();
          await expect(page.locator('.day-sched')).toHaveAttribute('data-half', half);
          const seen = await boxes(), what = `${day} ${half} hidden=${hidden}`;
          if (!FONT_PX.y && !FONT_PX.h) { expect(seen, what).toEqual(MAIN); continue; }
          for (const key of ['timeline', 'lanes'] as const) {
            const [x, y, w, h] = seen[key], [mx, my, mw, mh] = MAIN[key];
            expect([x, w], `${what} ${key} x, width`).toEqual([mx, mw]);
            expect(Math.abs(y - my), `${what} ${key} y ${y} against ${my}`).toBeLessThanOrEqual(FONT_PX.y);
            expect(Math.abs(h - mh), `${what} ${key} height ${h} against ${mh}`).toBeLessThanOrEqual(FONT_PX.h);
          }
          first ??= seen;
          expect(seen, `${what}: the same boxes in both halves, CalMind shown or hidden`).toEqual(first);
        }
      }
    });
  }
});
