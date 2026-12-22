import { expect, test, type Page, type Route } from '@playwright/test';
import { THEMES, type ThemeName } from '../apps/app/src/theme';
import { MIN_CONTRAST } from '../packages/core/src/planner';
import { API, accountMenu, accountSession, accountSignInForm, apiLogin, browserStorage, isPhone, login, outsiderName, plantAccount, showTheme, signIn, textContrast } from './helpers';
import { OWNER, PARTNER, PARTNER_NAME } from './people';

// The account: one button (the suite's pill: name and chevron, as in every MindSuite app) that opens a menu of Account (the shared sign-in's page), Settings and Sign out; Settings is a window with the
// suite's four themes, applied at once and saved as the account's theme (the same prefs file CalMind and the suite read). The
// top bar holds the button on desktop and phone. Both projects run this file.
const THEME_NAMES = Object.keys(THEMES) as ThemeName[];
const label = (name: ThemeName) => THEMES[name].label;
const swatch = (page: Page, name: ThemeName) => page.getByRole('button', { name: label(name), exact: true });
const settings = (page: Page) => page.getByRole('dialog', { name: 'Settings' });
/** The page palette as the browser holds it: the variables setTheme writes. */
const palette = (page: Page) => page.evaluate(() => {
  const style = document.documentElement.style;
  return { bg: style.getPropertyValue('--bg').trim(), surface: style.getPropertyValue('--surface').trim(), accent: style.getPropertyValue('--accent').trim(), scheme: style.colorScheme, meta: document.querySelector<HTMLMetaElement>('meta[name=theme-color]')?.content };
});
const expectTheme = async (page: Page, name: ThemeName) => {
  const cols = THEMES[name], light = name === 'sage';
  expect(await palette(page), name).toEqual({ bg: cols.bg, surface: cols.surface, accent: cols.accent, scheme: light ? 'light' : 'dark', meta: cols.bg });
};
const storedTheme = async (user: typeof OWNER | typeof PARTNER, baseURL: string) => { const api = await apiLogin(baseURL, user); const theme = (await api.snapshot()).theme; await api.dispose(); return theme; };
/** Both accounts back on Midnight, the theme every other test expects. */
async function resetThemes(baseURL: string) {
  for (const user of [OWNER, PARTNER] as const) {
    const api = await apiLogin(baseURL, user);
    await api.post({ action: 'setTheme', theme: 'midnight' });
    await api.dispose();
  }
}
test.afterEach(async ({ baseURL }) => { await resetThemes(baseURL!); });

test.describe('the account menu', () => {
  test('one button with the name and a chevron opens a menu of Account, Settings and Sign out; there is no separate Sign out button', async ({ page }) => {
    await login(page, PARTNER);
    const button = page.getByRole('button', { name: PARTNER_NAME, exact: true });
    await expect(button).toBeVisible();
    await expect(button).toHaveAttribute('aria-haspopup', 'menu');
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(button.locator('[data-testid=account-button-bar-name]')).toHaveText(PARTNER_NAME);
    // The suite's pill, as CalMind draws it: no list dot, and the chevron is the shared stylesheet's drawn corner.
    await expect(button.locator('.owner-dot')).toHaveCount(0);
    const chevron = button.locator('[data-testid=account-button-bar-chevron]');
    await expect(chevron).toBeVisible();
    // Two strokes (right and bottom, 1.5px: a browser may draw that as one device pixel), turned into a chevron.
    expect(await chevron.evaluate(el => { const s = getComputedStyle(el); return [el.getBoundingClientRect().width > 0, parseFloat(s.borderRightWidth) > 0, parseFloat(s.borderBottomWidth) > 0, s.borderTopWidth, s.transform !== 'none']; })).toEqual([true, true, true, '0px', true]);
    await expect(page.getByRole('menu')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toHaveCount(0);
    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem')).toHaveText(['Account', 'Settings', 'Sign out']);
    // The first item has the focus, so the menu is usable by keyboard at once.
    await expect(menu.getByRole('menuitem', { name: 'Account', exact: true })).toBeFocused();
  });

  test('the menu opens fully on screen beneath the top-right account button', async ({ page }, info) => {
    await login(page);
    await accountMenu(page);
    const box = (await page.getByRole('menu').boundingBox())!, view = page.viewportSize()!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(view.width);
    expect(box.y + box.height).toBeLessThanOrEqual(view.height);
    const button = (await page.locator('#account-button-bar').boundingBox())!;
    expect(box.y, 'six pixels below the button').toBe(button.y + button.height + 6);
    expect(box.x + box.width, 'right edges align').toBeCloseTo(button.x + button.width);
    expect(box.width).toBe(216);
    expect(button.height).toBe(44);
    const face = page.locator('#account-button-bar [data-testid=account-button-bar-face]');
    expect((await face.boundingBox())!.height).toBe(32);
    expect(await face.evaluate(el => getComputedStyle(el).borderTopWidth)).toBe('2px');
    for (const row of await page.getByRole('menuitem').all()) { expect((await row.boundingBox())!.height).toBe(44); }
    // Every row's words start at the same 12px inset, whether the row is a link, a button or the sign-out form's button.
    const insets = await page.getByRole('menuitem').evaluateAll(rows => rows.map(row => {
      const range = document.createRange(); range.selectNodeContents(row);
      return Math.round(range.getBoundingClientRect().left - row.getBoundingClientRect().left);
    }));
    expect(insets.length).toBeGreaterThanOrEqual(2);
    expect(new Set(insets), `text insets ${insets}`).toEqual(new Set([12]));
    await page.screenshot({ path: info.outputPath('planmind-common-account-menu.png') });
    await page.setViewportSize({ width: view.width, height: 140 });
    // The canon menu re-anchors on the next draw after the window changes.
    await expect.poll(async () => { const m = (await page.getByRole('menu').boundingBox())!; return m.y + m.height; }, { message: 'the short viewport keeps the menu inside its bottom edge' }).toBeLessThanOrEqual(140);
    const shortMenu = (await page.getByRole('menu').boundingBox())!;
    const last = page.getByRole('menuitem', { name: 'Sign out', exact: true });
    await last.focus();
    await expect(last).toBeFocused();
    const lastBox = (await last.boundingBox())!;
    expect(lastBox.y + lastBox.height, 'the last row remains reachable by scrolling the menu').toBeLessThanOrEqual(shortMenu.y + shortMenu.height);
  });

  test('shared account metadata shows Account, Settings and Sign out in the common menu', async ({ page }, info) => {
    // The page the shared sign-in serves names the account page as where Sign out posts and where Account goes.
    await login(page);
    await accountMenu(page);
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitem')).toHaveText(['Account', 'Settings', 'Sign out']);
    await expect(menu.locator('form.logout')).toHaveAttribute('action', '/account/');
    expect((await menu.boundingBox())!.width).toBe(216);
    for (const row of await menu.getByRole('menuitem').all()) { expect((await row.boundingBox())!.height).toBe(44); }
    await page.screenshot({ path: info.outputPath('planmind-shared-account-menu.png') });
    // The suite canon's rows are buttons, not links (SuiteTopBar.tsx): Account's return is checked by where it goes.
    await menu.getByRole('menuitem', { name: 'Account', exact: true }).click();
    await expect(page).toHaveURL(/\/account\/\?next=%2FPlanMind%2F$/);
  });

  test('keyboard: Down and Up open it, the arrows, Home and End move, Escape closes and gives the focus back, Tab stays inside', async ({ page }, info) => {
    test.skip(isPhone(info.project.name), 'a keyboard: the desktop project');
    await login(page);
    const button = page.locator('#account-button-bar'), menu = page.getByRole('menu'), items = menu.getByRole('menuitem');
    await button.focus();
    await page.keyboard.press('ArrowDown');
    await expect(menu).toBeVisible();
    await expect(items.nth(0)).toBeFocused();
    // Account, Settings, Sign out: the arrows wrap.
    await expect(items).toHaveCount(3);
    await page.keyboard.press('ArrowDown');
    await expect(items.nth(1)).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(items.nth(2)).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(items.nth(0)).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(items.nth(2)).toBeFocused();
    await page.keyboard.press('Home');
    await expect(items.nth(0)).toBeFocused();
    await page.keyboard.press('End');
    await expect(items.nth(2)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(button).toBeFocused();
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    // ArrowUp on the closed button opens it on the last item; Enter and Space open it too.
    await page.keyboard.press('ArrowUp');
    await expect(items.nth(2)).toBeFocused();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Enter');
    await expect(menu).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Space');
    await expect(menu).toBeVisible();
    // The suite's canon menu (SuiteTopBar.tsx) keeps the keyboard inside it (Tab wraps) until Escape closes it.
    await expect(items.nth(0)).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(items.nth(2)).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(items.nth(0)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(button).toBeFocused();
    await expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  test('a press outside closes it, and the account button toggles it', async ({ page }, info) => {
    await login(page);
    const button = await accountMenu(page), menu = page.getByRole('menu');
    // The canon menu lies over the page with its own backdrop (SuiteTopBar.tsx): a press lands on whatever place it is pressed at,
    // by mouse on a desktop and by a finger on a phone.
    const press = async (selector: string) => {
      const box = (await page.locator(selector).boundingBox())!;
      const [x, y] = [box.x + Math.min(20, box.width / 2), box.y + box.height / 2];
      if (isPhone(info.project.name)) { await page.touchscreen.tap(x, y); } else { await page.mouse.click(x, y); }
    };
    await press('#account-button-bar');
    await expect(menu).toBeHidden();
    await button.click();
    await expect(menu).toBeVisible();
    // Outside: the page itself (on a phone the bar's title: the account is no longer in the drawer, so the drawer is closed).
    await press(isPhone(info.project.name) ? '.topbar h1' : '.page-header h1');
    await expect(menu).toBeHidden();
    await expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  test('inside MindSuite Desktop (data-ms-account-managed) the pill is the app\'s Settings, with no Account or Sign out', async ({ page }) => {
    await login(page, PARTNER);
    const button = page.locator('#account-button-bar');
    await expect(button).toContainText(PARTNER_NAME);
    await page.evaluate(() => document.documentElement.setAttribute('data-ms-account-managed', 'true'));
    await expect(button).toHaveText('Settings');
    await expect(button).toHaveAccessibleName('App settings');
    await button.click();
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitem')).toHaveText(['Settings']);
    await expect(menu.locator('form')).toHaveCount(0);
    await menu.getByRole('menuitem', { name: 'Settings', exact: true }).click();
    await expect(settings(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(settings(page)).toHaveCount(0);
    // The marker is presentation only and live: taken away, the account and its rows come back.
    await page.evaluate(() => document.documentElement.removeAttribute('data-ms-account-managed'));
    await expect(button).toContainText(PARTNER_NAME);
    await button.click();
    await expect(menu.getByRole('menuitem')).toHaveText(['Account', 'Settings', 'Sign out']);
  });

  test('Sign out is a real form that posts the CSRF token; choosing it ends the session', async ({ page }) => {
    await login(page);
    await accountMenu(page);
    // The page's real form rides hidden in the canon menu; the Sign out row submits it.
    const form = page.getByRole('menu').locator('form.logout');
    await expect(form).toHaveAttribute('method', 'post');
    expect(await form.locator('input[name=csrf]').inputValue()).toMatch(/^[a-f0-9]{64}$/);
    expect(await form.locator('input[name=action]').inputValue()).toBe('logout');
    await expect(form).toHaveAttribute('action', '/account/');
    await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
    // The account page ends the shared session and lands on its own sign-in form, which would bring the browser back to PlanMind.
    await expect(accountSignInForm(page)).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/account/');
    await page.goto('/PlanMind/');
    await expect(accountSignInForm(page)).toBeVisible();
    // The session is gone: the planner's API refuses.
    expect((await page.request.get(API)).status()).toBe(401);
  });
});

test.describe('Settings', () => {
  test('a window with who is signed in, the four themes (the current one marked) and Done; Done, Escape and a press on the backdrop close it and the focus goes back to the account', async ({ page }, info) => {
    await login(page, PARTNER);
    const button = await accountMenu(page, 'Settings');
    const dialog = settings(page);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
    await expect(dialog.getByText(`Signed in as ${PARTNER_NAME}`)).toBeVisible();
    await expect(dialog.getByText('Theme', { exact: true })).toBeVisible();
    // No password change here: that stays with the site.
    await expect(dialog.getByText(/password/i)).toHaveCount(0);
    for (const name of THEME_NAMES) {
      await expect(swatch(page, name)).toHaveAttribute('title', label(name));
      await expect(swatch(page, name)).toHaveAttribute('aria-pressed', String(name === 'midnight'));
    }
    // The four swatches, Software licenses and Done.
    await expect(dialog.getByRole('button')).toHaveCount(THEME_NAMES.length + 2);
    await expect(dialog.getByRole('button', { name: 'Software licenses' })).toBeVisible();
    // The license texts are a script of their own, fetched now; the page's own policy has to let it in.
    await dialog.getByRole('button', { name: 'Software licenses' }).click();
    await page.getByText('Source Sans 3', { exact: true }).click();
    await expect(page.getByText(/SIL OPEN FONT LICENSE/i).first()).toBeVisible();
    await page.getByRole('button', { name: 'Done', exact: true }).last().click();
    // Each swatch is the theme in miniature: its page color with its accent as the dot.
    for (const name of THEME_NAMES) {
      const painted = await swatch(page, name).evaluate(el => ({ bg: getComputedStyle(el).backgroundColor, dot: getComputedStyle(el.querySelector('.themedot')!).backgroundColor }));
      const rgb = (hex: string) => `rgb(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
      expect(painted, name).toEqual({ bg: rgb(THEMES[name].bg), dot: rgb(THEMES[name].accent) });
    }
    const target = isPhone(info.project.name) ? 44 : 28;
    for (const name of THEME_NAMES) { const box = (await swatch(page, name).boundingBox())!; expect(Math.min(box.width, box.height), name).toBeGreaterThanOrEqual(target); }
    // Done closes it.
    await dialog.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(button).toBeFocused();
    // Escape too.
    await accountMenu(page, 'Settings');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(button).toBeFocused();
    // And a press on the backdrop, outside the window.
    await accountMenu(page, 'Settings');
    await page.mouse.click(2, 2);
    await expect(dialog).toHaveCount(0);
    await expect(button).toBeFocused();
    // The focus is on the first thing in the window when it opens: the current theme.
    await accountMenu(page, 'Settings');
    await expect(swatch(page, 'midnight')).toBeFocused();
    await page.keyboard.press('Escape');
  });

  test('each theme applies at once, is saved for the account, and is still there after a reload; the other account keeps its own', async ({ page, baseURL }) => {
    await login(page, OWNER);
    await expectTheme(page, 'midnight');
    await accountMenu(page, 'Settings');
    for (const name of THEME_NAMES.filter(n => n !== 'midnight')) {
      const saved = page.waitForResponse(response => response.request().method() === 'POST' && (response.request().postData() ?? '').includes('"setTheme"'));
      await swatch(page, name).click();
      // At once: the variables are the theme's before the server has answered.
      await expectTheme(page, name);
      await expect(swatch(page, name)).toHaveAttribute('aria-pressed', 'true');
      const response = await saved;
      expect(response.status()).toBe(200);
      expect(await response.json()).toEqual({ theme: name });
      expect(response.headers()['cache-control']).toContain('no-store');
      for (const other of THEME_NAMES.filter(n => n !== name)) { await expect(swatch(page, other)).toHaveAttribute('aria-pressed', 'false'); }
      expect(await storedTheme(OWNER, baseURL!)).toBe(name);
      expect(await storedTheme(PARTNER, baseURL!)).toBe('midnight');
      // A reload keeps it: the server reads it back with the session.
      await page.reload();
      await expect(page.locator('#sidebar .date-row.selected')).toBeAttached();
      await expectTheme(page, name);
      await accountMenu(page, 'Settings');
      await expect(swatch(page, name)).toHaveAttribute('aria-pressed', 'true');
    }
    // Midnight again, through the same window.
    await swatch(page, 'midnight').click();
    await expectTheme(page, 'midnight');
    await expect.poll(() => storedTheme(OWNER, baseURL!)).toBe('midnight');
    expect(await browserStorage(page)).toEqual({ local: 0, session: 0, indexedDB: 0, caches: 0 });
  });

  test('a save the server refuses puts the swatch and the theme back and says so; a lost answer is not taken for a save either', async ({ page, baseURL }) => {
    await login(page, OWNER);
    await accountMenu(page, 'Settings');
    await expect(swatch(page, 'midnight')).toHaveAttribute('aria-pressed', 'true');
    // The server cannot write it (503): nothing was saved and nothing is claimed.
    const isApi = (url: URL) => url.pathname.endsWith('/api.php');
    const isTheme = (request: { method(): string; postData(): string | null }) => request.method() === 'POST' && (request.postData() ?? '').includes('"setTheme"');
    const refuse = (route: Route) => (isTheme(route.request()) ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Your theme could not be saved.', code: 'unavailable' }) }) : route.continue());
    const lose = (route: Route) => (isTheme(route.request()) ? route.abort('failed') : route.continue());
    await page.route(isApi, refuse);
    await swatch(page, 'sage').click();
    await expect(settings(page).getByRole('status')).toHaveText('Your theme could not be saved.');
    await expect(swatch(page, 'midnight')).toHaveAttribute('aria-pressed', 'true');
    await expect(swatch(page, 'sage')).toHaveAttribute('aria-pressed', 'false');
    await expectTheme(page, 'midnight');
    expect(await storedTheme(OWNER, baseURL!)).toBe('midnight');
    // The answer never arrives: the page cannot know it saved, so it goes back too.
    await page.unroute(isApi, refuse);
    await page.route(isApi, lose);
    await swatch(page, 'forest').click();
    await expect(settings(page).getByRole('status')).toContainText('stays as it was');
    await expect(swatch(page, 'midnight')).toHaveAttribute('aria-pressed', 'true');
    await expectTheme(page, 'midnight');
    // A message goes with the next pick, which works once the server does.
    await page.unroute(isApi, lose);
    await swatch(page, 'olive').click();
    await expectTheme(page, 'olive');
    await expect(settings(page).getByRole('status')).toHaveText('');
    await expect.poll(() => storedTheme(OWNER, baseURL!)).toBe('olive');
  });

  test('a save that fails after Settings was closed still says so, in the banner', async ({ page, baseURL }) => {
    await login(page, OWNER);
    await accountMenu(page, 'Settings');
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route(url => url.pathname.endsWith('/api.php'), async route => {
      if (route.request().method() === 'POST' && (route.request().postData() ?? '').includes('"setTheme"')) {
        await held;
        await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Your theme could not be saved.', code: 'unavailable' }) });
      } else { await route.continue(); }
    });
    await swatch(page, 'sage').click();
    await expectTheme(page, 'sage');
    await page.keyboard.press('Escape');
    await expect(settings(page)).toHaveCount(0);
    await expect(page.locator('#error')).toBeHidden();
    release();
    await expect.poll(async () => (await palette(page)).bg).toBe(THEMES.midnight.bg);
    await expectTheme(page, 'midnight');
    await expect(page.locator('#error')).toBeVisible();
    await expect(page.locator('#error-message')).toHaveText('Your theme could not be saved.');
    expect(await storedTheme(OWNER, baseURL!)).toBe('midnight');
  });
});

test('the text of the account menu and of Settings clears AA in all four themes', async ({ page }) => {
  await login(page);
  await accountMenu(page);
  const menuText = '[data-testid=account-button-bar-name], [data-testid=suite-account-menu] [role=menuitem] [dir=auto]';
  // The canon menu fades in (a Modal): measure once it is fully drawn.
  await expect.poll(() => page.locator('[data-testid=suite-account-menu]').evaluate(el => { let o = 1; for (let n: Element | null = el; n; n = n.parentElement) { o *= Number(getComputedStyle(n).opacity); } return o; })).toBe(1);
  for (const name of THEME_NAMES) {
    await showTheme(page, name);
    for (const { text, ratio } of await textContrast(page, menuText)) { expect(ratio, `${name} menu "${text}"`).toBeGreaterThanOrEqual(MIN_CONTRAST); }
  }
  await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
  await settings(page).getByRole('status').evaluate(el => { el.textContent = 'Your theme could not be saved.'; });
  for (const name of THEME_NAMES) {
    await showTheme(page, name);
    for (const { text, ratio } of await textContrast(page, '.settings-title, .settings-who, .settings-label, .settings-msg')) { expect(ratio, `${name} settings "${text}"`).toBeGreaterThanOrEqual(MIN_CONTRAST); }
  }
});

test.describe('the setTheme action of the API', () => {
  const post = (api: Awaited<ReturnType<typeof apiLogin>>, data: unknown) => api.post(data);

  test('needs a session and the CSRF token, takes only the suite\'s theme names, answers no-store, and keeps each account\'s own', async ({ baseURL, playwright }) => {
    const anonymous = await playwright.request.newContext({ baseURL });
    expect((await anonymous.post(API, { data: { action: 'setTheme', theme: 'sage' }, headers: { 'X-CSRF-Token': 'x' } })).status()).toBe(401);
    await anonymous.dispose();
    const owner = await apiLogin(baseURL!, OWNER), partner = await apiLogin(baseURL!, PARTNER);
    try {
      // No token, a wrong token, the other person's and a cross-site one are all refused by the shared gate with a 403, and nothing changes.
      for (const headers of [{}, { 'X-CSRF-Token': 'nope' }, { 'X-CSRF-Token': partner.csrf }, { 'X-CSRF-Token': owner.csrf, 'Sec-Fetch-Site': 'cross-site' }] as Array<Record<string, string>>) {
        const refused = await owner.request.post(API, { data: { action: 'setTheme', theme: 'sage' }, headers });
        expect([refused.status(), (await refused.json()).ok]).toEqual([403, false]);
      }
      expect(await storedTheme(OWNER, baseURL!)).toBe('midnight');
      // Names that are not one of the four: 400 invalid, whatever they look like.
      for (const theme of ['', 'Sage', 'SAGE', 'sage ', 'dark', 'light', '../sage', 'sage/../midnight', 'both', 'olive\u0000', null, 5, true, ['sage'], { name: 'sage' }]) {
        const response = await post(owner, { action: 'setTheme', theme });
        expect([response.status(), (await response.json()).code], JSON.stringify(theme)).toEqual([400, 'invalid']);
      }
      expect((await post(owner, { action: 'setTheme' })).status()).toBe(400);
      expect(await storedTheme(OWNER, baseURL!)).toBe('midnight');
      // A JSON body only.
      const wrongType = await owner.request.post(API, { headers: { 'X-CSRF-Token': owner.csrf, 'Content-Type': 'text/plain' }, data: '{"action":"setTheme","theme":"sage"}' });
      expect(wrongType.status()).toBe(415);
      // A good name is saved for the caller alone and answered with the theme and no-store.
      for (const theme of THEME_NAMES) {
        const response = await post(owner, { action: 'setTheme', theme });
        expect(response.status()).toBe(200);
        expect(await response.json()).toEqual({ theme });
        expect(response.headers()['cache-control']).toContain('no-store');
        expect(await storedTheme(OWNER, baseURL!)).toBe(theme);
        expect(await storedTheme(PARTNER, baseURL!)).toBe('midnight');
      }
      // The planner's own data is not touched by it: no write, no revision.
      const before = (await owner.snapshot()).revision;
      await post(partner, { action: 'setTheme', theme: 'forest' });
      expect((await owner.snapshot()).revision).toBe(before);
      expect(await storedTheme(PARTNER, baseURL!)).toBe('forest');
    } finally { await owner.dispose(); await partner.dispose(); }
  });

  test('an account that is not one of the two sets its own theme, and the two people\'s themes do not move', async ({ baseURL, request }) => {
    // A third account of the shared store plans alone; its theme is its own account preference like anyone's.
    const outsider = outsiderName();
    await plantAccount(request, outsider);
    const client = await accountSession(baseURL!, outsider);
    const session = await client.get(API);
    expect(session.status()).toBe(200);
    const body = await session.json();
    expect(body).toMatchObject({ user: outsider, solo: true });
    const noToken = await client.post(API, { data: { action: 'setTheme', theme: 'sage' }, headers: { 'X-CSRF-Token': 'x' } });
    expect(noToken.status()).toBe(403);
    const own = await client.post(API, { data: { action: 'setTheme', theme: 'sage' }, headers: { 'X-CSRF-Token': body.csrf } });
    expect([own.status(), (await own.json()).theme]).toEqual([200, 'sage']);
    await client.dispose();
    for (const user of [OWNER, PARTNER] as const) expect(await storedTheme(user, baseURL!)).toBe('midnight');
  });

  test('an outsider in a browser opens its own solo planner: one list, no Both, no partner', async ({ page, request }) => {
    const outsider = outsiderName();
    await plantAccount(request, outsider);
    await signIn(page, outsider);
    expect(new URL(page.url()).pathname).toBe('/PlanMind/');
    await expect(page.locator('#app')).toHaveCount(1);
    await expect(page.getByText('This planner is private')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Both', exact: true })).toHaveCount(0);
  });
});
