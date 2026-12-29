#!/usr/bin/env node
/**
 * Two devices signed in to one account, in a real browser: nothing written on either is lost, and the Recipe page
 * leaves a note alone until something on it is changed.
 *
 *   npm run export:web
 *   node tools/two-devices.mjs [--playwright <dir>]
 *
 * The server and the account are round-check.mjs's (MEALMIND_ROUND_PORT, CALMIND_REPO); nothing reaches a real server.
 * What a screen shows is not trusted: every check reads the account back from the server.
 */
import { APP, DEV_API, loadPlaywright, routeApi, signedIn, signup, startServer } from './round-check.mjs';

const failures = [];
let checked = 0;
const expect = (good, message) => { checked++; if (!good) failures.push(message); };

const TYPED = 'Soup for $4.50 / €4, see @home #winter 🍲\n\nIngredients:\n- 2 cups stock ($1.99!)\n• 3 carrots\n\nMethod\n1. Boil the stock.\n\n| day | who |\n| Mon | me  |\n\n  * keeps for 3 days';

async function main() {
  const { chromium } = loadPlaywright();
  const stopServer = await startServer();
  process.once('exit', stopServer);
  const browser = await chromium.launch();
  try {
    const device = async (state) => {
      const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 420, height: 900 }, storageState: state });
      context.setDefaultTimeout(15_000);
      await routeApi(context);
      return { context, page: await context.newPage() };
    };
    const a = await device();
    const { post } = await signup(a.page, async () => {});
    const server = async () => ((await post([])).changes ?? []).filter((r) => !r.deleted);
    const bodies = async (id) => (await server()).filter((r) => r.type === 'note' && (id ? r.id === id : r.payload.title.startsWith('Typed'))).map((r) => r.payload.body);
    const until = async (test, ms = 12_000) => {
      for (const end = Date.now() + ms; Date.now() < end;) { if (await test()) return true; await a.page.waitForTimeout(250); }
      return false;
    };
    const home = (await server()).find((r) => r.type === 'note').payload;
    await post([{ id: 'typed1', type: 'note', updated: Date.now(), payload: { title: 'Typed soup', body: TYPED, date: null, folderId: home.folderId, sectionId: home.sectionId, ord: 'a' } }]);
    await a.page.goto(APP);
    await signedIn(a.page).waitFor();
    const b = await device(await a.context.storageState());

    const edit = async ({ page }, name) => {
      await page.goto(APP);
      await page.getByTestId('tab-notes').click();
      await page.getByTestId('note-row').filter({ hasText: name }).first().click();
      await page.getByTestId('note-more').click();
      await page.getByTestId('note-edit').click();
      await page.getByTestId('recipe-import').waitFor();
    };

    // The Recipe page, opened and left.
    const rec = async () => (await server()).find((r) => r.id === 'typed1');
    await edit(a, 'Typed soup');
    await a.page.getByTestId('recipe-import').click();
    await a.page.getByTestId('ing-row').first().waitFor();
    await a.page.getByTestId('recipe-back').click();
    await a.page.waitForTimeout(2_000); // past the wait before a sync
    expect((await rec()).payload.body === TYPED && !(await rec()).payload.recipe, 'opening the Recipe page and leaving changed the note');

    // Made a recipe on purpose: every mark in it stays.
    await a.page.getByTestId('recipe-import').click();
    await a.page.getByTestId('recipe-make').click();
    await a.page.getByTestId('recipe-make').waitFor({ state: 'detached' });
    await a.page.getByTestId('step-field').fill('Serve; still in the field');
    await a.page.getByTestId('recipe-back').click();
    expect(await until(async () => (await rec()).payload.body.includes('still in the field')), 'a step typed and not yet added was lost on leaving');
    const made = (await rec()).payload;
    expect(made.recipe === true, '"Make it a recipe" did not');
    for (const words of ['Soup for $4.50 / €4, see @home #winter 🍲', '- 2 cups stock ($1.99!)', '- 3 carrots', '1. Boil the stock.', '| day | who |\n| Mon | me  |', '  * keeps for 3 days']) {
      expect(made.body.includes(words), `the recipe lost: ${words}`);
    }

    // A mark put in by a button, straight after typing above the recipe.
    await a.page.getByTestId('note-body-view').click();
    await a.page.getByTestId('note-body-before').click();
    await a.page.keyboard.press('End');
    await a.page.keyboard.type(' Typed above.');
    await a.page.getByText('B', { exact: true }).click();
    expect(await until(async () => { const { body } = (await rec()).payload; return body.includes('Typed above.') && body.includes('**') && body.includes('still in the field'); }), 'a format button wrote over what was just typed');

    // The same note open on both devices, one of them away from the network.
    await post([{ id: 'typed2', type: 'note', updated: Date.now(), payload: { title: 'Typed plan', body: 'start', date: null, folderId: home.folderId, sectionId: home.sectionId, ord: 'b' } }]);
    await edit(a, 'Typed plan');
    await edit(b, 'Typed plan');
    const write = async ({ page }, text) => {
      await page.getByTestId('note-body-view').click();
      await page.getByTestId('note-body-edit').waitFor();
      await page.waitForTimeout(100);
      await page.getByTestId('note-body-edit').fill(text);
    };
    const away = (route) => route.abort(); // setOffline does not reach a call that routeApi answers
    await b.context.route(DEV_API, away);
    await write(b, 'written on B, away');
    await b.page.waitForTimeout(1_500);
    await write(a, 'written on A');
    expect(await until(async () => (await bodies('typed2'))[0] === 'written on A'), "A's text did not reach the server");
    await b.context.unroute(DEV_API, away);
    await b.page.getByTestId('note-body-edit').press('End');
    await b.page.keyboard.type('.');
    const both = async () => { const all = (await server()).filter((r) => r.type === 'note').map((r) => r.payload.body); return all.includes('written on A') && all.some((t) => t.startsWith('written on B, away')); };
    expect(await until(both), 'one of two texts written on two devices is gone');
    await a.page.waitForTimeout(2_000);
    const plans = (await server()).filter((r) => r.type === 'note' && r.payload.title.startsWith('Typed plan'));
    expect(plans.length === 2 && plans.some((r) => r.payload.title === 'Typed plan (other version)'), `expected the note and one other version, got: ${plans.map((r) => r.payload.title).join(', ')}`);

    // Another device's version arrives while a field is open and half typed in.
    await post([{ ...(await server()).find((r) => r.id === 'typed2'), updated: Date.now() + 5_000, payload: { ...(await server()).find((r) => r.id === 'typed2').payload, body: 'from a third device' } }]);
    await a.page.reload();
    await b.page.waitForTimeout(500);
    await b.page.keyboard.type(' More.');
    expect(await until(async () => { const all = (await server()).filter((r) => r.type === 'note').map((r) => r.payload.body); return all.includes('from a third device') && all.some((t) => t.includes('More.')); }), 'typing in an open note wrote over what another device had sent');
  } finally {
    await browser.close();
  }
  for (const f of failures) console.log(`     ${f}`);
  console.log(`${failures.length ? 'FAILED' : 'ok'}: ${checked} two-device checks, ${failures.length} off.`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
