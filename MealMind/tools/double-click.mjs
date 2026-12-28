#!/usr/bin/env node
/**
 * A real double click on a recipe section's name opens it for renaming.
 *
 *   npm run export:web
 *   node tools/double-click.mjs [--playwright <dir>]
 *
 * The second press of a double click selects the word under it, and react-native-web cancels a press whose text is
 * selected before the button comes up, so a name that can be selected ignored most double clicks. Playwright's
 * `dblclick()` lets go in the same instant and mostly beats that; here the second press is held as long as a hand holds
 * it. The section names are on the phone layout, which a narrow browser window draws too.
 *
 * The server and the account are round-check.mjs's (MEALMIND_ROUND_PORT, CALMIND_REPO); nothing reaches a real server.
 */
import { APP, loadPlaywright, routeApi, signup, startServer } from './round-check.mjs';

const HOLDS = [40, 80, 120];
const failures = [];
let checked = 0;

/** Two presses, the second held `hold` ms. The page's `Date.now` stands still: its double tap is two presses within 300 ms of it, so a busy machine cannot part them. */
async function doubleClick(page, at, hold) {
  await page.evaluate(() => { const now = Date.now(); window.realNow = Date.now; Date.now = () => now; });
  await at.click();
  await page.mouse.down({ clickCount: 2 });
  await page.evaluate((ms) => new Promise((done) => setTimeout(done, ms)), hold);
  await page.mouse.up({ clickCount: 2 });
  await page.evaluate(() => { Date.now = window.realNow; });
}

async function main() {
  const { chromium } = loadPlaywright();
  const stopServer = await startServer();
  process.once('exit', stopServer);
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } });
    context.setDefaultTimeout(15_000);
    await routeApi(context);
    const page = await context.newPage();
    await signup(page, async () => {});
    await page.goto(APP); // the lists were filled behind the page's back
    await page.getByTestId('tab-notes').click();
    await page.getByTestId('note-row').first().waitFor();
    const name = page.getByTestId('nsec-name-Breads'), field = page.getByTestId('nsec-rename');
    const opened = () => field.waitFor({ timeout: 3_000 }).then(() => true, () => false);
    const expect = (good, message) => { checked++; if (!good) failures.push(message); };

    await name.click();
    await page.waitForTimeout(400);
    expect(await field.count() === 0, 'one click opened the name');
    for (const hold of HOLDS) {
      await doubleClick(page, name, hold);
      const open = await opened();
      expect(open, `a double click whose second press was held ${hold} ms did not open the name`);
      if (open) { await field.press('Enter'); await name.waitFor(); }
      await page.waitForTimeout(400);
    }
    // What is typed there is the section's new name.
    await doubleClick(page, name, 80);
    if (await opened()) {
      await field.fill('Loaves');
      await field.press('Enter');
      expect(await page.getByTestId('nsec-name-Loaves').waitFor().then(() => true, () => false), 'the new name was not kept');
    } else expect(false, 'the name could not be changed');
  } finally {
    await browser.close();
  }
  for (const f of failures) console.log(`     ${f}`);
  console.log(`${failures.length ? 'FAILED' : 'ok'}: ${checked} double-click checks, ${failures.length} off.`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
