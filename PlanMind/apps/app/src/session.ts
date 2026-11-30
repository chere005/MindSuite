import { Platform } from 'react-native';
import { bytesToB64u } from '@mind/core/b64u';
import { pkceChallenge } from '@mind/core/pkce';
import { appUrl, isWeb } from './config';

/**
 * Who is signed in, and how. PlanMind has no sign-in of its own: the suite's shared sign-in is the only door.
 *
 * - Web: the page is PlanMind's index.php behind the site's gate, so the browser already holds the site's cookie session; the page
 *   names on #app where Sign out posts (the account page, or in a native context this page with native_signout).
 * - iOS and Android: the system authentication browser opens /account/app/ with a PKCE S256 challenge and the app's own return address
 *   (`com.seancheren.planmind:/signin`, RFC 8252); the one-use code is redeemed at /account/app/session.php for the fixed `native_planmind`
 *   app credential (`<instance cookie>_APP_planmind`, path /PlanMind/), the same one the Tauri shells wrote into their webview. The app
 *   keeps it in the platform's secure store and sends it as that cookie (api.ts). It opens PlanMind only: never an account page, never
 *   another app. Sign out revokes this app session only (native_signout), leaving the browser's account session.
 */
export const APP = 'planmind';
export const SCHEME = 'com.seancheren.planmind';
const KEY = 'planmind.credential';
export type Credential = { cookie: string; token: string; path: string };
let held: Credential | null = null;

/** The credential as the Cookie header carries it, or null. */
export const cookieHeader = () => (held ? `${held.cookie}=${held.token}` : null);

async function store() { return await import('expo-secure-store'); }
export async function loadCredential(): Promise<Credential | null> {
  if (isWeb) { return null; }
  try {
    const raw = await (await store()).getItemAsync(KEY);
    const v = raw ? JSON.parse(raw) as Credential : null;
    held = v && checkCredential(v) ? v : null;
  } catch { held = null; }
  return held;
}
async function saveCredential(c: Credential | null) {
  held = c;
  const s = await store();
  if (c) { await s.setItemAsync(KEY, JSON.stringify(c)); } else { await s.deleteItemAsync(KEY); }
}

/** The app's page directory as an origin and path ("https://seancheren.com", "/PlanMind/"). */
function where(): { origin: string; path: string } {
  const u = new URL(appUrl());
  return { origin: u.origin, path: u.pathname };
}
/** Only the answer this build can use: this app, `<name>_APP_planmind`, this build's own path exactly, a 64-hex token. */
export function checkCredential(v: Partial<Credential> & { ok?: unknown; app?: unknown }, path = where().path): v is Credential {
  const cookie = typeof v.cookie === 'string' ? v.cookie : '';
  const prefix = cookie.endsWith(`_APP_${APP}`) ? cookie.slice(0, -`_APP_${APP}`.length) : '';
  return /^[A-Za-z0-9_]+$/.test(prefix) && v.path === path && typeof v.token === 'string' && /^[a-f0-9]{64}$/.test(v.token);
}

export type SignInResult = { kind: 'ok' } | { kind: 'cancel' } | { kind: 'error'; message: string };
const NOT_FINISHED = 'That sign-in did not finish. Press Sign in to try again.';

/** The system-browser sign-in (iOS ASWebAuthenticationSession, Android Custom Tab). */
export async function signInNative(): Promise<SignInResult> {
  const WebBrowser = await import('expo-web-browser');
  const { getRandomBytes } = await import('expo-crypto');
  const verifier = bytesToB64u(getRandomBytes(32)), state = bytesToB64u(getRandomBytes(32));
  const redirect = `${SCHEME}:/signin`;
  const { origin, path } = where();
  const prefix = /^\/(test|dev)\//.test(path) ? `/${path.split('/')[1]}` : '';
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
    const body = await res.json().catch(() => null) as (Partial<Credential> & { ok?: unknown; app?: unknown }) | null;
    if (res.status === 400) { return { kind: 'error', message: 'That sign-in expired. Press Sign in to try again.' }; }
    if (res.status === 429) { return { kind: 'error', message: 'Too many sign-ins just now. Try again in a while.' }; }
    if (!res.ok || !body || body.ok !== true || body.app !== APP || !checkCredential(body, path)) { return { kind: 'error', message: 'Could not sign in. Try again.' }; }
    await saveCredential({ cookie: body.cookie, token: body.token, path: body.path });
    return { kind: 'ok' };
  } catch { return { kind: 'error', message: 'Could not reach the server. Check your connection and try again.' }; }
}

/** Where Sign out posts on the web, as index.php names it on #app; null when the page names nothing. */
export function webSignOutForm() { return webSignOut(); }
function webSignOut(): { action: string; next: string; op: string; account: string } | null {
  const at = document.getElementById('app')?.dataset;
  return at?.signoutAction ? { action: at.signoutAction, next: at.signoutNext ?? '', op: at.signoutOp === 'native_signout' ? 'native_signout' : 'logout', account: at.accountHref || at.signoutNext || '' } : null;
}
/** The account page an "Account" row opens: the web page names it only in a native context; an installed app always has it. */
export function accountHref(): string | null {
  if (isWeb) { return webSignOut()?.account || null; }
  const { origin, path } = where();
  const prefix = /^\/(test|dev)\//.test(path) ? `/${path.split('/')[1]}` : '';
  return `${origin}${prefix}/account/`;
}

let onSignedOut: () => void = () => {};
export function whenSignedOut(fn: () => void) { onSignedOut = fn; }

/** Sign out: on web a real CSRF form post (the account page, or native_signout to this page); in an app, revoke this app session and forget it. */
export function signOut(csrf: string): void {
  if (isWeb) {
    const at = webSignOut();
    const form = document.createElement('form');
    form.method = 'post'; form.className = 'logout';
    if (at) { form.action = at.action; }
    const field = (name: string, value: string) => { const i = document.createElement('input'); i.type = 'hidden'; i.name = name; i.value = value; form.append(i); };
    field('action', at?.op ?? 'logout');
    if (at?.next) { field('next', at.next); }
    field('csrf', csrf);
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
void Platform;
