import { expect, request as playwrightRequest, type APIRequestContext, type Page } from '@playwright/test';

/**
 * Sign-in for the browser specs, through the suite's shared sign-in: TaskMind's only one. TaskMind has no form of its own: a browser
 * with no session is sent to the site's real /account/ page (e2e/router.php serves it from the site checkout) and back. The seed
 * accounts of tools/fixture.mjs (alex owner and sam admin, the team; outsider, an account that is not on it) and any account a spec
 * plants (plantAccount) share this password.
 */
export const PASSWORD = 'taskmind-test-only';
export const API = '/TaskMind/api.php';
export const PAGE = '/TaskMind/';
export const ACCOUNT = '/account/';

let seq = 0;
/** A name no other spec on this server has (2 to 20 characters, lower case: the shared store's shape). */
export function uniqueUser(prefix = 'e2e'): string {
  return `${prefix}${Date.now().toString(36)}${seq++}`.toLowerCase().slice(0, 20);
}

/** Plants `user` in the scratch shared store (the router's test-only /__e2e/account, as enrollment would leave it). */
export async function plantAccount(request: APIRequestContext, user: string, password = PASSWORD): Promise<void> {
  const response = await request.post('/__e2e/account', { data: { user, password } });
  if (response.status() !== 200) throw new Error(`could not plant ${user}: ${response.status()} ${await response.text()}`);
}

/** The real account page's sign-in form, on the page that is showing it. */
export async function signInAtAccount(page: Page, user: string, password = PASSWORD) {
  const form = page.locator('form', { has: page.getByRole('button', { name: 'Sign in', exact: true }) });
  await form.getByLabel('Username').fill(user);
  await form.getByLabel('Password').fill(password);
  await form.getByRole('button', { name: 'Sign in', exact: true }).click();
}

/** Signs in as a person does: TaskMind sends the browser to /account/, the form is filled, and the account page sends it back. */
export async function login(page: Page, user: string, password = PASSWORD) {
  await page.goto(PAGE);
  await expect(page).toHaveURL(/\/account\/\?next=%2FTaskMind%2F$/);
  await signInAtAccount(page, user, password);
  await page.waitForURL(url => url.pathname === PAGE);
}

/** A request context signed in as `user` by the account page's own form post (the one the browser makes), with its cookie. */
export async function apiLogin(baseURL: string, user: string, password = PASSWORD): Promise<APIRequestContext> {
  const ctx = await playwrightRequest.newContext({ baseURL });
  const token = (await (await ctx.get(ACCOUNT + '?next=%2FTaskMind%2F')).text()).match(/name="csrf" value="([^"]+)"/)![1];
  const response = await ctx.post(ACCOUNT, { form: { action: 'login', username: user, password, csrf: token, next: PAGE }, maxRedirects: 0 });
  expect(response.status()).toBe(303);
  expect(response.headers()['location']).toBe(PAGE);
  return ctx;
}

/** Everything the page could have left in the browser: all four storages and the Cache API. */
export async function browserStorage(page: Page) {
  return page.evaluate(async () => ({
    local: localStorage.length, session: sessionStorage.length,
    indexed: (await indexedDB.databases()).length, caches: (await caches.keys()).length,
  }));
}

/** Lets the real api.php answer, then changes what the page is told. */
export async function rewriteSession(page: Page, change: (body: Record<string, unknown>) => Record<string, unknown>) {
  await page.route(`**${API}`, async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: change(await response.json()) });
  });
}
