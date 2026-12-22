import { test, expect } from '@playwright/test';
import { THEMES, type ThemeName } from '../apps/app/src/theme';
import { ACCOUNT, API, PAGE, apiLogin, browserStorage, login, plantAccount, rewriteSession, signInAtAccount, uniqueUser } from './helpers';

// The gate and the shell. Both projects (desktop and phone) run this file against one disposable server on the suite's shared sign-in
// (tools/fixture.mjs), whose scratch store holds three accounts: alex (owner) and sam (admin) are the seed team, outsider is an account
// that is not on it. Every sign-in goes through the site's real /account/ page.

test.describe('private API', () => {
  test('without a session every read is 401 and nothing is cacheable', async ({ request }) => {
    const denied = await request.get(API);
    expect(denied.status()).toBe(401);
    // The shared gate answers it, before TaskMind opens any store: JSON with where to sign in, never a redirect.
    expect(await denied.json()).toMatchObject({ ok: false, signin: ACCOUNT + '?next=%2FTaskMind%2F' });
    expect(denied.headers()['location']).toBeUndefined();
    expect((await request.get(API + '?view=workspace')).status()).toBe(401);
    expect(denied.headers()['cache-control']).toContain('no-store');
    expect(denied.headers()['x-content-type-options']).toBe('nosniff');
  });

  test('a member gets exactly who they are and what they may do', async ({ baseURL }) => {
    for (const [user, role] of [['alex', 'owner'], ['sam', 'admin']]) {
      const ctx = await apiLogin(baseURL!, user);
      const response = await ctx.get(API);
      expect(response.status()).toBe(200);
      const body = await response.json();
      expect(body).toMatchObject({ ok: true, me: user, role });
      expect(Object.keys(body).sort()).toEqual(['csrf', 'name', 'ok', 'me', 'role', 'theme'].sort());
      expect(response.headers()['cache-control']).toContain('no-store');
      await ctx.dispose();
    }
  });

  test('a site account that is not on the team is refused, and told nothing about the team', async ({ baseURL }) => {
    const ctx = await apiLogin(baseURL!, 'outsider');
    const refused = await ctx.get(API);
    expect(refused.status()).toBe(403);
    const body = await refused.json();
    expect(body).toMatchObject({ code: 'forbidden' });
    expect(Object.keys(body).sort()).toEqual(['code', 'error']);
    await ctx.dispose();
  });

  test('unsupported methods and mutations still pass through the gate', async ({ baseURL, request }) => {
    const alex = await apiLogin(baseURL!, 'alex');
    // The shared gate asks a write for the session's token before TaskMind sees the method: without it a PUT is a 403, with it a 405.
    expect((await alex.put(API, { data: { action: 'anything' } })).status()).toBe(403);
    const { csrf } = await (await alex.get(API)).json();
    const refused = await alex.put(API, { data: { action: 'anything' }, headers: { 'X-CSRF-Token': csrf } });
    expect(refused.status()).toBe(405);
    expect(refused.headers()['allow']).toBe('GET, POST');
    expect((await alex.post(API, { data: {} })).status()).toBe(403);
    await alex.dispose();
    expect((await request.post(API, { data: {} })).status()).toBe(401);
    const outsider = await apiLogin(baseURL!, 'outsider');
    expect((await outsider.post(API, { data: {} })).status()).toBe(403);
    // That 403 is the token check. With the session's own token (the Sign out form on its 403 page carries it) the write reaches
    // TaskMind's team check and is still refused, told nothing about the team.
    const page = await outsider.get(PAGE);
    expect(page.status()).toBe(403);
    const token = /name="csrf" value="([^"]+)"/.exec(await page.text())?.[1];
    expect(token).toBeTruthy();
    const write = await outsider.post(API, { data: { action: 'anything' }, headers: { 'X-CSRF-Token': token! } });
    expect(write.status()).toBe(403);
    const writeBody = await write.json();
    expect(writeBody).toMatchObject({ code: 'forbidden' });
    expect(Object.keys(writeBody).sort()).toEqual(['code', 'error']);
    await outsider.dispose();
  });

  test('TaskMind has no sign-in of its own: signed out, the page sends the browser to the account page, and a posted password is never checked', async ({ request }) => {
    const page = await request.get(PAGE, { maxRedirects: 0 });
    expect(page.status()).toBe(303);
    expect(page.headers()['location']).toBe(ACCOUNT + '?next=%2FTaskMind%2F');
    expect(await page.text()).not.toContain('name="password"');
    const posted = await request.post(PAGE, { form: { username: 'alex', password: 'taskmind-test-only' }, maxRedirects: 0 });
    expect(posted.status()).toBe(303);
    expect(posted.headers()['location']).toBe(ACCOUNT + '?next=%2FTaskMind%2F');
    expect((await request.get(API)).status()).toBe(401);
  });

  test('a wrong password does not sign in, and the account page says so without naming what was wrong', async ({ page }) => {
    // A planted account of this test's own: wrong passwords count toward the account-wide lock, which must never reach the team's.
    const user = uniqueUser('wrong');
    await plantAccount(page.request, user);
    for (const name of [user, uniqueUser('nobody')]) {
      await page.goto(PAGE);
      await signInAtAccount(page, name, 'not-the-password');
      await expect(page.locator('#account-message')).toContainText('Could not sign in with those details.');
      await expect(page).toHaveURL(/\/account\//);
      expect((await page.request.get(API)).status()).toBe(401);
    }
  });
});

test.describe('the shell', () => {
  test('a member opens the app: who is signed in and their role, in the page, with nothing stored in the browser', async ({ page }) => {
    await login(page, 'sam');
    await expect(page.getByRole('heading', { name: 'TaskMind' })).toBeVisible();
    await expect(page.getByText('Signed in as')).toContainText('Sam');
    await expect(page.getByText('Admin', { exact: true })).toBeVisible();
    expect(await browserStorage(page)).toEqual({ local: 0, session: 0, indexed: 0, caches: 0 });
    // The whole page fits its width, on a desktop and on a phone.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(await page.locator('meta[name=viewport]').getAttribute('content')).toContain('user-scalable=no');
  });

  test('the account menu keeps its full touch target and signs out through the existing form', async ({ page }) => {
    await login(page, 'alex');
    // The suite's top bar (SuiteTopBar.tsx, the Expo apps' canon): its hooks are its testIDs.
    const bar = page.getByTestId('suite-topbar');
    await expect(bar).toBeVisible();
    expect((await bar.boundingBox())!.height).toBe(64);
    expect((await page.getByTestId('userBtn').boundingBox())!.height).toBe(44);
    await page.getByTestId('userBtn').click();
    const menu = page.getByTestId('suite-account-menu');
    await expect(menu).toBeVisible();
    await expect(menu.locator('form input[name=csrf]')).toHaveValue(/.+/);
    await expect(menu.locator('form input[name=action]')).toHaveValue('logout');
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(page.getByTestId('userBtn')).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });

  test('the account menu opens by arrow key, navigates rows and keeps Tab inside until Escape', async ({ page }) => {
    await login(page, 'alex');
    const button = page.getByTestId('userBtn'), menu = page.getByRole('menu'), items = menu.getByRole('menuitem');
    await button.focus();
    await page.keyboard.press('ArrowDown');
    await expect(menu).toBeVisible();
    await expect(items.first()).toBeFocused();
    await page.keyboard.press('End');
    await expect(items.last()).toBeFocused();
    await page.keyboard.press('Home');
    await expect(items.first()).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(items.last()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(button).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(items.last()).toBeFocused();
    // The suite's canon menu keeps the keyboard inside it (Tab wraps) until Escape closes it.
    await page.keyboard.press('Tab');
    await expect(items.first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await button.click();
    await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
    // The license texts are a script of their own, fetched now; the page's own policy has to let it in.
    await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Software licenses' }).click();
    await page.getByText('Source Sans 3', { exact: true }).click();
    await expect(page.getByText(/SIL OPEN FONT LICENSE/i).first()).toBeVisible();
    await page.getByRole('button', { name: 'Done', exact: true }).last().click();
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(button).toBeFocused();
  });

  test('inside MindSuite Desktop (data-ms-account-managed) the pill is the app\'s Settings, with no Account or Sign out', async ({ page }) => {
    await login(page, 'alex');
    const button = page.getByTestId('userBtn');
    await expect(button).toContainText('Alex');
    await page.evaluate(() => document.documentElement.setAttribute('data-ms-account-managed', 'true'));
    await expect(button).toHaveText('Settings');
    await expect(button).toHaveAccessibleName('App settings');
    await button.click();
    const menu = page.getByTestId('suite-account-menu');
    await expect(menu.getByRole('menuitem')).toHaveText(['Settings']);
    await expect(menu.locator('form')).toHaveCount(0);
    await menu.getByRole('menuitem', { name: 'Settings', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    // The marker is presentation only and live: taken away, the account and its rows come back.
    await page.evaluate(() => document.documentElement.removeAttribute('data-ms-account-managed'));
    await expect(button).toContainText('Alex');
    await button.click();
    await expect(menu.getByRole('menuitem')).toHaveText(['Account', 'Settings', 'Sign out']);
  });

  test('shared Account and Settings links preserve the return to TaskMind', async ({ page }) => {
    const next = '/account/?next=%2FTaskMind%2F';
    await login(page, 'alex');
    // The canon menu's rows are buttons, not links: Account's return is checked by where it goes (below).
    await page.getByTestId('userBtn').click();
    await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Settings' }).getByRole('link', { name: 'Manage account and sign-in' })).toHaveAttribute('href', next);
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await page.getByTestId('userBtn').click();
    await page.getByRole('menuitem', { name: 'Account', exact: true }).click();
    await expect(page).toHaveURL(/\/account\/\?next=%2FTaskMind%2F$/);
    // The real account page, signed in: it offers the way back to TaskMind.
    await expect(page.getByRole('heading', { name: 'Your account' })).toBeVisible();
  });

  test('a person who is not on the team gets the reason and a Sign out, and no app', async ({ page }) => {
    for (const user of ['outsider', uniqueUser('stranger')]) {
      if (user !== 'outsider') await plantAccount(page.request, user);
      await login(page, user);
      await expect(page.getByRole('alert')).toHaveText('TaskMind is for members of its team.');
      await expect(page.locator('#app')).toHaveCount(0);
      expect((await page.request.get(API)).status()).toBe(403);
      // Its one button signs out at the account page, which then asks for a sign-in that returns to TaskMind.
      await page.getByRole('button', { name: 'Sign out' }).click();
      await expect(page).toHaveURL(/\/account\/\?next=%2FTaskMind%2F$/);
      await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
      expect((await page.request.get(API)).status()).toBe(401);
    }
  });

  test('signing out ends the session', async ({ page, request }) => {
    await login(page, 'alex');
    await page.getByTestId('userBtn').click();
    // The shared account menu (SuiteTopBar.tsx) gives its rows the menuitem role, as CalMind's menu does.
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
    await page.goto(PAGE);
    await expect(page).toHaveURL(/\/account\/\?next=%2FTaskMind%2F$/);
    expect((await page.request.get(API)).status()).toBe(401);
    void request;
  });

  for (const name of Object.keys(THEMES) as ThemeName[]) {
    test(`takes the ${name} theme the account library says`, async ({ page }) => {
      await rewriteSession(page, body => ({ ...body, theme: name }));
      await login(page, 'alex');
      await expect(page.getByText('Signed in as')).toBeVisible();
      const colors = await page.evaluate(() => ({ bg: getComputedStyle(document.body).backgroundColor, scheme: document.documentElement.style.colorScheme }));
      const hex = THEMES[name].bg;
      expect(colors.bg).toBe(`rgb(${parseInt(hex.slice(1, 3), 16)}, ${parseInt(hex.slice(3, 5), 16)}, ${parseInt(hex.slice(5, 7), 16)})`);
      expect(colors.scheme).toBe(name === 'sage' ? 'light' : 'dark');
    });
  }

  test('an unknown theme falls back to Midnight', async ({ page }) => {
    await rewriteSession(page, body => ({ ...body, theme: 'neon' }));
    await login(page, 'alex');
    await expect(page.getByText('Signed in as')).toBeVisible();
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(17, 17, 17)');
  });

  test('a refused or failed first read shows its own screen, never an empty app', async ({ page }) => {
    await login(page, 'alex');
    await expect(page.getByText('Signed in as')).toBeVisible();
    for (const [status, title] of [[401, 'Sign in again'], [403, 'Members only'], [503, 'Unable to open TaskMind'], [200, 'Unable to open TaskMind']] as const) {
      await page.route(`**${API}`, route => route.fulfill({ status, json: status === 200 ? { ok: true } : { error: 'x', code: 'x' } }));
      await page.reload();
      await expect(page.getByRole('heading', { name: title })).toBeVisible();
      await expect(page.getByText('Signed in as')).toHaveCount(0);
      await page.unroute(`**${API}`);
    }
  });

  test('the open page notices that its session ended', async ({ page }) => {
    await page.clock.install();
    await login(page, 'alex');
    await expect(page.getByText('Signed in as')).toBeVisible();
    await page.route(`**${API}`, route => route.fulfill({ status: 401, json: { error: 'Sign in to open TaskMind.', code: 'unauthorized' } }));
    await page.clock.runFor(61000);
    await expect(page.getByRole('heading', { name: 'Sign in again' })).toBeVisible();
    await expect(page.getByText('Signed in as')).toHaveCount(0);
  });

  test('the open page notices that the team no longer includes its member', async ({ page }) => {
    await page.clock.install();
    await login(page, 'alex');
    await expect(page.getByText('Signed in as')).toBeVisible();
    await page.route(`**${API}`, route => route.fulfill({ status: 403, json: { error: 'TaskMind is for members of its team.', code: 'forbidden' } }));
    await page.clock.runFor(61000);
    await expect(page.getByRole('heading', { name: 'Members only' })).toBeVisible();
  });
});
