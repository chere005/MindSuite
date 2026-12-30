#!/usr/bin/env node
/**
 * Nothing written in MealMind goes silently, in a real browser: Sign out names the changes this device could not save, a
 * session the server ends gives them one more save, an edit of a partner's recipe their list refused is kept on this
 * device until it is saved or deleted, and a damaged copy is freed only by a second press.
 *
 *   npm run export:web
 *   node tools/kept-edits.mjs [--playwright <dir>]
 *
 * The server and the accounts are round-check.mjs's (MEALMIND_ROUND_PORT, CALMIND_REPO); the partner's answers are made
 * up here. Nothing reaches a real server.
 */
import { APP, DEV_API, loadPlaywright, routeApi, signedIn, signup, startServer } from './round-check.mjs';

const failures = [];
let checked = 0;
const expect = (good, message) => { checked++; if (!good) failures.push(message); };

/** Storage that refuses the account's snapshot while `full` says so. */
const fill = (page) => page.evaluate(() => {
  window.full = true;
  const real = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) {
    if (window.full && /^mealmind\.snapshot\.[^.]+@/.test(k) && !k.includes('.damaged.')) throw new Error('storage is full');
    return real.call(this, k, v);
  };
});
const stored = (page, part) => page.evaluate((p) => Object.entries(localStorage).filter(([k]) => k.includes(p)), part);
const actionOf = (route) => { try { return route.request().postDataJSON()?.action; } catch { return undefined; } };
const json = (route, status, body) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': new URL(APP).origin }, body: JSON.stringify(body) });

async function main() {
  const { chromium } = loadPlaywright();
  const stopServer = await startServer();
  process.once('exit', stopServer);
  const browser = await chromium.launch();
  const scenario = async (name, run) => {
    const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 420, height: 900 } });
    context.setDefaultTimeout(12_000);
    try {
      await routeApi(context);
      const page = await context.newPage();
      const { user } = await signup(page, async () => {});
      await page.goto(APP);
      await signedIn(page).waitFor();
      await page.waitForTimeout(1_500); // the boot's sync and the save after it
      await run(page, context, user);
    } catch (e) {
      failures.push(`${name}: ${String(e).split('\n')[0]}`);
    } finally {
      await context.unrouteAll({ behavior: 'ignoreErrors' }); // a sync may still be on its way
      await context.close();
    }
  };
  const add = async (page, text) => {
    await page.getByTestId('tab-shopping').click();
    await page.getByTestId('shopping-add').fill(text);
    await page.getByTestId('shopping-add').press('Enter');
    await page.getByTestId('shopping-row').filter({ hasText: text }).first().waitFor();
  };
  const menu = async (page, item) => { await page.getByTestId('topbar-sync').click(); await page.getByText(item, { exact: true }).click(); };
  try {
    await scenario('sign out with a change nobody saved', async (page, context) => {
      await context.route(DEV_API, (route) => (actionOf(route) === 'sync' ? route.abort() : route.fallback()));
      await fill(page);
      await add(page, 'saffron');
      await menu(page, 'Sign out');
      const told = page.getByText(/1 change is not saved or sent\. Sign out again to lose it\./);
      expect(await told.first().waitFor({ timeout: 15_000 }).then(() => true, () => false), 'Sign out did not name the change it would lose');
      expect(await page.getByTestId('shopping-row').filter({ hasText: 'saffron' }).count() === 1, 'the change went with the first press of Sign out');
      if (await page.getByTestId('topbar-sync').count() === 0) return;
      await menu(page, 'Sign out');
      expect(await signedIn(page).waitFor({ state: 'detached' }).then(() => true, () => false), 'the second press did not sign out');
    });

    await scenario('a session the server ends', async (page, context) => {
      let ended = false;
      await context.route(DEV_API, async (route) => {
        if (actionOf(route) !== 'sync') return route.fallback();
        if (!ended) return route.abort();
        await page.evaluate(() => { window.full = false; });
        return json(route, 401, { ok: false, error: 'not signed in' });
      });
      await fill(page);
      await add(page, 'saffron');
      await page.waitForTimeout(1_500);
      expect((await stored(page, 'mealmind.snapshot.')).every(([, v]) => !v.includes('saffron')), 'the test did not hold the change in memory');
      ended = true;
      await add(page, 'thyme');
      await signedIn(page).waitFor({ state: 'detached' });
      expect((await stored(page, 'mealmind.snapshot.')).some(([, v]) => v.includes('saffron')), 'the change storage had refused was dropped with the session, untried');
    });

    await scenario("a partner's recipe", async (page, context) => {
      const folder = { id: 'pf1', type: 'folder', updated: 1, payload: { name: 'Robin cooks', color: '#7aa2f7', ord: 'a', app: 'notes' } };
      const section = { id: 'ps1', type: 'section', updated: 1, payload: { name: 'Soups', folderId: 'pf1', ord: 'a' } };
      let note = { id: 'pn1', type: 'note', updated: 5, payload: { title: 'Lentil soup', body: 'first', date: null, folderId: 'pf1', sectionId: 'ps1', ord: 'a' } };
      let refuse = true;
      const copies = [];
      await context.route(DEV_API, (route) => {
        const data = actionOf(route) ? route.request().postDataJSON() : {};
        if (data.action === 'shared_pull') return json(route, 200, { ok: true, partners: [{ name: 'sam', mutual: true }], partner: 'sam', records: [folder, section, note, ...copies] });
        if (data.action !== 'shared_put') return route.fallback();
        if (refuse) return json(route, 403, { ok: false, error: 'not sharing' });
        if (data.record.id === note.id) note = data.record; else copies.push(data.record);
        return json(route, 200, { ok: true });
      });
      await page.reload();
      await signedIn(page).waitFor();
      const open = async () => {
        await page.getByTestId('tab-notes').click();
        await page.getByTestId('pick-notes').click();
        await page.getByTestId('pick-shared-Robin cooks').click();
        await page.getByTestId('shared-note-row').filter({ hasText: 'Lentil soup' }).click();
        await page.getByTestId('shared-note-body').waitFor();
      };
      await open();
      await page.getByTestId('shared-note-body').click();
      await page.getByTestId('shared-note-edit').fill('MINE');
      await page.getByTestId('shared-note-edit').blur();
      await page.waitForTimeout(1_500);
      // Left, and the app closed: the words are on the device, and in the note a line says so.
      note = { ...note, updated: 9, payload: { ...note.payload, body: 'THEIRS' } };
      await page.reload();
      await signedIn(page).waitFor();
      await open();
      expect((await page.getByTestId('shared-note-body').innerText()).includes('THEIRS'), 'the note did not start from their version');
      await page.getByTestId('shared-note-kept').click();
      expect((await page.getByTestId('kept-edit').innerText()).includes('MINE'), 'the kept edit does not show what was typed');
      refuse = false;
      await page.getByTestId('kept-again').click();
      await page.getByTestId('kept-edit').waitFor({ state: 'detached' });
      expect(note.payload.body === 'MINE' && copies.some((c) => c.payload.body === 'THEIRS'), 'saved again, one of the two versions is gone');
      expect((await stored(page, 'mealmind.kept.')).length === 0, 'an edit their list has is still kept');
    });

    await scenario('damaged lists', async (page, context, user) => {
      await context.route(DEV_API, (route) => (actionOf(route) === 'sync' ? route.abort() : route.fallback()));
      await add(page, 'saffron');
      const [key, whole] = (await stored(page, `mealmind.snapshot.${user}@`))[0];
      const broken = whole.replace('"saffron"', '"saffron');
      await page.goto(new URL('/account/', APP).href);
      // The same bytes met on two launches are one copy.
      for (let i = 0; i < 2; i++) {
        await page.evaluate(([k, v]) => localStorage.setItem(k, v), [key, broken]);
        await page.goto(APP);
        await signedIn(page).waitFor();
        await page.waitForTimeout(1_000);
      }
      expect((await stored(page, '.damaged.')).length === 1, 'the same damaged bytes were kept more than once');
      await menu(page, 'Settings');
      await page.getByTestId('damaged-note').waitFor();
      await page.getByTestId('open-kept-here').click();
      const text = await page.getByTestId('kept-copy').innerText();
      expect(/1 unsent change could not be read/.test(text), `the copy does not say what could not be read: ${text.replace(/\s+/g, ' ').slice(0, 200)}`);
      await page.getByTestId('kept-delete').click();
      expect((await stored(page, '.damaged.')).length === 1, 'one press deleted the copy');
      await page.getByTestId('kept-delete').click();
      await page.getByTestId('kept-copy').waitFor({ state: 'detached' });
      expect((await stored(page, '.damaged.')).length === 0, 'the second press left the copy');
    });
  } finally {
    await browser.close();
  }
  for (const f of failures) console.log(`     ${f}`);
  console.log(`${failures.length ? 'FAILED' : 'ok'}: ${checked} kept-edit checks, ${failures.length} off.`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
