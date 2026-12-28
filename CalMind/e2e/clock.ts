import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Waits that cannot lose a race with the app on a busy machine.
 *
 * `page.waitForTimeout` counts in the runner, while the app's own timers (the 350 ms hold, a drag's measured rows, a slide)
 * count in a page that may be starved. These count in the page.
 */

/** `ms` on the page's own timers, then a frame: every timer the app set for sooner has fired and been drawn. Not on a paused clock. */
export const pageWait = (page: Page, ms: number): Promise<void> =>
  page.evaluate((wait) => new Promise<void>((done) => { setTimeout(() => requestAnimationFrame(() => done()), wait); }), ms);

/** Every edit made so far has reached the server: once the app has had 2 s to store and send it, its stored snapshot owes nothing. */
export async function pushed(page: Page): Promise<void> {
  await pageWait(page, 2_000);
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('calmind.snapshot.'))
    .flatMap((k) => (JSON.parse(localStorage.getItem(k)!) as { dirty?: unknown[] }).dirty ?? [])), { message: 'unsent edits', timeout: 20_000 }).toEqual([]);
}

/** Stop the app's clock, so a window of its time (the 2 s grace after a tick) stays open until `page.clock.runFor`. `page.clock.install()` comes before the page loads. */
export const freeze = (page: Page): Promise<void> => page.clock.pauseAt(new Date(Date.now() + 10_000));

/** Run `press` with the page's `Date.now` standing still: the app's double tap is two presses within 300 ms of it, so they are one however far apart they arrive. */
async function atOnce(at: Locator, press: () => Promise<void>): Promise<void> {
  const page = at.page();
  await at.evaluate(() => { const now = Date.now(); Object.assign(window, { realNow: Date.now }); Date.now = () => now; });
  await press();
  await page.evaluate(() => { Date.now = (window as unknown as { realNow: () => number }).realNow; });
}

/**
 * A mouse's double click, its second press held `hold` ms as a hand holds it: by then the browser has announced the word that
 * press selects, and react-native-web cancels a press over selected text. `dblclick()` lets go at once and mostly beats it.
 */
export const doubleClick = (at: Locator, { hold = 80, ...where }: { hold?: number; position?: { x: number; y: number } } = {}): Promise<void> => atOnce(at, async () => {
  const { mouse } = at.page();
  await at.click(where);
  await mouse.down({ clickCount: 2 });
  await pageWait(at.page(), hold);
  await mouse.up({ clickCount: 2 });
});
