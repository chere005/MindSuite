/**
 * Accounts for the gesture suite, through the suite's shared sign-in: the app's only one. The web build has no form of its
 * own; it sends a browser with no session to the site's /account/ page and back (apps/app/src/screens/Login.tsx). So a spec
 * plants a unique account in the server's scratch shared store (e2e/router.php's /__e2e/account, as /account/'s
 * enrollment would leave it) and signs in the real way: the app, the account page's form, the app again, on the calendar.
 *
 * Every account has the same placeholder password. Names are lower case: the shared store normalizes them.
 */
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { API, BASE, SESSION_KEY } from './port';

export const PASSWORD = 'e2epassword';

let seq = 0;

/** A name no other spec on this server has (shared store names are lower case). */
export function uniqueUser(prefix = 'e2e'): string {
  return `${prefix}${Date.now()}${seq++}`.toLowerCase();
}

/** The origin a page or URL is on (127.0.0.1 or localhost, this shard's port). */
const originOf = (url: string) => new URL(url).origin;

/** Plant `user` in the scratch shared store. Taken already is fine (a second device of the same person). */
export async function plantAccount(request: APIRequestContext, user: string, password = PASSWORD, base = BASE): Promise<void> {
  const res = await request.post(`${originOf(base)}/__e2e/account`, { data: { user: user.toLowerCase(), password } });
  if (res.status() !== 200 && res.status() !== 409) throw new Error(`could not plant ${user}: ${res.status()} ${await res.text()}`);
}

/** The real account page's sign-in form, on the page that is showing it. */
export async function signInAtAccount(page: Page, user: string, password = PASSWORD): Promise<void> {
  const form = page.locator('form', { has: page.getByRole('button', { name: 'Sign in', exact: true }) });
  await form.getByLabel('Username').fill(user);
  await form.getByLabel('Password').fill(password);
  await form.getByRole('button', { name: 'Sign in', exact: true }).click();
}

/**
 * Sign an EXISTING account in on this page: the app (`at`, default the app's root) sends the browser to /account/, the
 * form is filled, and the browser comes back to the app signed in. A browser that already has the cookie goes straight in.
 */
export async function signIn(page: Page, user: string, opts: { at?: string; password?: string; timeout?: number } = {}): Promise<void> {
  const at = opts.at ?? BASE;
  await page.goto(at);
  const account = `${originOf(at)}/account/`;
  const tab = page.getByTestId('tab-reminders');
  const timeout = opts.timeout ?? 20_000;
  // Either the app opens (a cookie it already had), or the account page does, or (this tab was just sent there and back:
  // the app never redirects twice in a row) the app's "Sign in on the account page" card, whose Sign in goes there.
  const card = page.getByTestId('shared-signin');
  // The app gives the server 8 s to say who this is (api.ts), which a starved machine can miss: then ask again, as a person would.
  const again = page.getByRole('button', { name: 'Try again', exact: true });
  await expect.poll(async () => {
    if (await again.isVisible()) {
      console.log(`${user}: the app could not reach the server at first; trying again`);
      await again.click({ timeout: 1_000 }).catch(() => {});
    }
    return page.url().startsWith(account) || (await tab.isVisible()) || (await card.isVisible());
  }, { timeout }).toBe(true);
  if (!page.url().startsWith(account) && (await card.isVisible())) {
    await card.click();
    await page.waitForURL((u) => u.href.startsWith(account), { timeout });
  }
  if (page.url().startsWith(account)) {
    await signInAtAccount(page, user, opts.password);
    await page.waitForURL((u) => !u.href.startsWith(account), { timeout });
  }
  await expect(tab).toBeVisible({ timeout });
}

/** A fresh account, signed in on this page and landed on the calendar. Returns its name. */
export async function signup(page: Page, prefix = 'e2e', opts: { at?: string; timeout?: number } = {}): Promise<string> {
  const user = uniqueUser(prefix);
  await enroll(page, user, opts);
  return user;
}

/** Plant `user` (a name the spec chose) and sign it in on this page. */
export async function enroll(page: Page, user: string, opts: { at?: string; password?: string; timeout?: number } = {}): Promise<void> {
  await plantAccount(page.request, user, opts.password, opts.at ?? BASE);
  await signIn(page, user, opts);
}

/**
 * Signed out, the way the web build is on the shared sign-in: sent to /account/ (`?next=` the app); or, sent back from
 * there with the API still refusing, the app's "Sign in on the account page" card (it never redirects twice in a row);
 * or a retry card when the API cannot answer the check. Never the tab bar.
 */
export async function expectSignedOut(page: Page, timeout = 20_000): Promise<void> {
  const account = `${originOf(page.url())}/account/`;
  const card = page.getByTestId('shared-signin').or(page.getByTestId('shared-retry')).or(page.getByTestId('app-signin-retry'));
  await expect.poll(async () => page.url().startsWith(account) || (await card.first().isVisible()), { timeout }).toBe(true);
  if (!page.url().startsWith(account)) await expect(page.getByTestId('tab-reminders')).toBeHidden();
}

/**
 * A calmind-scoped BEARER token for `user`, from the API's own login, for a spec that seeds or reads through the API the
 * way a native client does. (A browser session is the suite cookie; its stored token is only a stand-in.)
 */
export async function bearer(request: APIRequestContext, user: string, password = PASSWORD, api = API): Promise<string> {
  const res = await request.post(api, { data: { action: 'login', username: user, password } });
  const body = await res.json() as { ok?: boolean; token?: string; error?: string };
  if (!body.token) throw new Error(`API login for ${user} failed: ${res.status()} ${body.error ?? ''}`);
  return body.token;
}

/** A bearer token for whoever this page is signed in as (its stored session names them; its token is the cookie's stand-in). */
export async function sessionBearer(page: Page): Promise<string> {
  const raw = await page.evaluate((k) => window.localStorage.getItem(k), SESSION_KEY);
  const user = (JSON.parse(raw ?? 'null') as { username?: string } | null)?.username;
  if (!user) throw new Error('this page holds no session');
  return bearer(page.request, user);
}
