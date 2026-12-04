import { bytesToB64u } from '@mind/core/b64u';
import { pkceChallenge } from '@mind/core/pkce';
import { appUrl, isWeb, nativeAppLocation } from './config';
import { signOutPlan } from './signout';

/**
 * Who is signed in, and how. TaskMind has no sign-in of its own: the suite's shared sign-in is the only door.
 *
 * - Web: the page is TaskMind's index.php behind the site's gate, so the browser already holds the site's cookie session; the page
 *   names on #app where Sign out posts (the account page, or in a native context this page with native_signout).
 * - iOS and Android: the system authentication browser opens /account/app/ with a PKCE S256 challenge and the app's own return address
 *   (`com.seancheren.taskmind:/signin`, RFC 8252); the one-use code is redeemed at /account/app/session.php for the fixed `native_taskmind`
 *   app credential (`<instance cookie>_APP_taskmind`, path /TaskMind/), the same one the Tauri shells wrote into their webview. The app
 *   keeps it in the platform's secure store and sends it as that cookie (api.ts). It opens TaskMind only: never an account page, never
 *   another app. Sign out revokes this app session only (native_signout), leaving the browser's account session.
 */
export const APP = 'taskmind';
export const SCHEME = 'com.seancheren.taskmind';
const KEY = 'taskmind.credential';
type CookieCredential = { cookie: string; token: string; path: string };
export type Credential = CookieCredential & { origin: string };
const LEGACY_COOKIE_BY_ORIGIN: Readonly<Record<string, string>> = {
  'https://seancheren.com': 'MSSESS_APP_taskmind',
  'https://test.seancheren.com': 'MSSESS_TEST_APP_taskmind',
  'https://dev.seancheren.com': 'MSSESS_DEV_APP_taskmind',
};
let held: Credential | null = null;

/** The credential as the Cookie header carries it, or null. */
export const cookieHeader = () => (held ? `${held.cookie}=${held.token}` : null);

async function store() { return await import('expo-secure-store'); }
export async function loadCredential(): Promise<Credential | null> {
  if (isWeb) { return null; }
  try {
    const raw = await (await store()).getItemAsync(KEY);
    const v = raw ? JSON.parse(raw) as CookieCredential & { origin?: unknown } : null;
    const { origin, path } = nativeAppLocation();
    const sameOrigin = v?.origin === origin || (v?.origin === undefined && v?.cookie === LEGACY_COOKIE_BY_ORIGIN[origin]);
    held = v && sameOrigin && checkCredential(v, path) ? { cookie: v.cookie, token: v.token, path, origin } : null;
  } catch { held = null; }
  return held;
}
async function saveCredential(c: Credential | null) {
  held = c;
  const s = await store();
  if (c) { await s.setItemAsync(KEY, JSON.stringify(c)); } else { await s.deleteItemAsync(KEY); }
}

/** Only the answer this build can use: this app, `<name>_APP_taskmind`, this build's own path exactly, a 64-hex token. */
export function checkCredential(v: Partial<CookieCredential>, path: string): v is CookieCredential {
  const cookie = typeof v.cookie === 'string' ? v.cookie : '';
  const prefix = cookie.endsWith(`_APP_${APP}`) ? cookie.slice(0, -`_APP_${APP}`.length) : '';
  return prefix.length > 0 && !/[^A-Za-z0-9_]/.test(prefix) && v.path === path &&
    typeof v.token === 'string' && v.token.length === 64 && !/[^a-f0-9]/.test(v.token);
}

export type SignInResult = { kind: 'ok' } | { kind: 'cancel' } | { kind: 'error'; message: string };
const NOT_FINISHED = 'That sign-in did not finish. Press Sign in to try again.';

/** The system-browser sign-in (iOS ASWebAuthenticationSession, Android Custom Tab). */
export async function signInNative(): Promise<SignInResult> {
  const WebBrowser = await import('expo-web-browser');
  const { getRandomBytes } = await import('expo-crypto');
  const verifier = bytesToB64u(getRandomBytes(32)), state = bytesToB64u(getRandomBytes(32));
  const redirect = `${SCHEME}:/signin`;
  const { origin, path, prefix } = nativeAppLocation();
  const q: Array<[string, string]> = [['app', APP], ['redirect_uri', redirect], ['state', state], ['code_challenge', pkceChallenge(verifier)], ['code_challenge_method', 'S256']];
  const url = `${origin}${prefix}/account/app/?` + q.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  let returned: string;
  try {
    const r = await WebBrowser.openAuthSessionAsync(url, redirect, { preferEphemeralSession: false });
    if (r.type !== 'success') { return { kind: 'cancel' }; }
    returned = r.url;
  } catch { return { kind: 'error', message: 'Could not open the sign-in page.' }; }
  const at = returned.indexOf('?');
  const base = at < 0 ? returned : returned.slice(0, at);
  if (at < 0 || ![redirect, `${SCHEME}:///signin`, `${SCHEME}://signin`].includes(base)) { return { kind: 'error', message: NOT_FINISHED }; }
  const params: Record<string, string> = {};
  for (const pair of returned.slice(at + 1).split('&')) { const i = pair.indexOf('='); if (i > 0) { try { params[decodeURIComponent(pair.slice(0, i))] ??= decodeURIComponent(pair.slice(i + 1)); } catch { return { kind: 'error', message: NOT_FINISHED }; } } }
  if (params.state !== state) { return { kind: 'error', message: NOT_FINISHED }; }
  if (params.error === 'access_denied') { return { kind: 'cancel' }; }
  if (params.error === 'temporarily_unavailable') { return { kind: 'error', message: 'Sign-in is not available right now. Try again later.' }; }
  if (!/^[a-f0-9]{64}$/.test(params.code ?? '')) { return { kind: 'error', message: NOT_FINISHED }; }
  try {
    const res = await fetch(`${origin}${prefix}/account/app/session.php`, {
      method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ code: params.code, verifier, redirect_uri: redirect }),
    });
    const body = await res.json().catch(() => null) as (Partial<CookieCredential> & { ok?: unknown; app?: unknown }) | null;
    if (res.status === 400) { return { kind: 'error', message: 'That sign-in expired. Press Sign in to try again.' }; }
    if (res.status === 429) { return { kind: 'error', message: 'Too many sign-ins just now. Try again in a while.' }; }
    if (!res.ok || !body || body.ok !== true || body.app !== APP || !checkCredential(body, path)) { return { kind: 'error', message: 'Could not sign in. Try again.' }; }
    await saveCredential({ cookie: body.cookie, token: body.token, path: body.path, origin });
    return { kind: 'ok' };
  } catch { return { kind: 'error', message: 'Could not reach the server. Check your connection and try again.' }; }
}

/** What #app says on the web build (index.php names where Sign out posts, and in a native context the account page). */
function pageData(): { signoutAction?: string; signoutNext?: string; signoutOp?: string; accountHref?: string } | undefined {
  return typeof document === 'undefined' ? undefined : document.getElementById('app')?.dataset;
}
/** The account page an "Account" row opens: on the web the page names it (#app); an installed app always has its instance's. */
export function accountHref(): string | null {
  if (isWeb) { const at = pageData(); return at?.accountHref || at?.signoutNext || at?.signoutAction || null; }
  const { origin, prefix } = nativeAppLocation();
  return `${origin}${prefix}/account/`;
}

let onSignedOut: () => void = () => {};
export function whenSignedOut(fn: () => void) { onSignedOut = fn; }

/** Sign out: on web a real CSRF form post (the account page, or native_signout to this page); in an app, revoke this app session and forget it. */
export function signOut(csrf: string): void {
  if (isWeb) {
    // The menu's own form when it is drawn (Shell), else the same form made here.
    const drawn = document.getElementById('tm-signout');
    if (drawn instanceof HTMLFormElement) { drawn.submit(); return; }
    const plan = signOutPlan(csrf, pageData());
    const form = document.createElement('form');
    form.method = 'post'; form.action = plan.action; form.className = 'sign-out'; form.hidden = true;
    for (const [name, value] of plan.fields) { const i = document.createElement('input'); i.type = 'hidden'; i.name = name; i.value = value; form.append(i); }
    document.body.append(form);
    form.submit();
    return;
  }
  const header = cookieHeader();
  void (async () => {
    if (header) {
      try {
        await fetch(appUrl(), { method: 'POST', credentials: 'omit', headers: { Cookie: header, 'Content-Type': 'application/x-www-form-urlencoded', 'X-CSRF-Token': csrf },
          body: `action=native_signout&csrf=${encodeURIComponent(csrf)}`, redirect: 'manual' } as RequestInit);
      } catch { /* the credential is forgotten all the same */ }
    }
    await saveCredential(null);
    onSignedOut();
  })();
}
/** The app was told the session is gone (401/403): forget the credential. */
export async function forgetCredential() { if (!isWeb) { await saveCredential(null); } }
