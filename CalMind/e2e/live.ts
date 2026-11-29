/**
 * The target and the account of the opt-in live specs (live-passkey, live-watchtick).
 *
 * Nothing runs unless CALMIND_LIVE_URL names the app on a target, for example a test instance's
 * `https://test.<domain>/calmind/`, or a local stand-in such as the gesture harness's
 * `http://localhost:PORT/calmind/` with the harness's port (playwright.config.ts starts it). There is no default: a plain run skips both specs.
 *
 * A target must be loopback, or https on a host whose first label is one the site routes to
 * its own instance (test, dev: the site's public/.htaccess rewrites only those; any other label, staging included, is served by the
 * production root and its account store). Anything
 * else, a production host included, is refused before a page opens: the spec file fails to load rather than run.
 *
 * Sign-in is the suite's shared one, the app's only sign-in: the app sends the browser to the target's /account/ and back
 * (e2e/account.ts). On a remote instance accounts are made by email enrollment, which a spec cannot finish, so the account
 * is named by CALMIND_LIVE_USER and CALMIND_LIVE_PASSWORD (a throwaway one on that instance; never logged). On a loopback
 * target without them, the spec plants a fresh one through the harness's test-only /__e2e/account route.
 */
import type { APIRequestContext } from '@playwright/test';
import { plantAccount, uniqueUser, PASSWORD } from './account';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const TEST_LABELS = new Set(['test', 'dev']);

export interface LiveTarget {
  /** The app's URL on the target, ending in '/'. */
  base: string;
  /** Its API endpoint. */
  api: string;
  /** Loopback: the e2e harness (or another local server) standing in for the instance. */
  local: boolean;
  /** The host is an IP address, which WebAuthn refuses as a relying-party id. */
  ipHost: boolean;
}

/** Why `raw` may not be a live target, or null when it may. */
export function refusal(raw: string): string | null {
  let url: URL;
  try { url = new URL(raw); } catch { return `CALMIND_LIVE_URL is not a URL: '${raw}'`; }
  if (!url.pathname.endsWith('/')) return `CALMIND_LIVE_URL must name the app's directory, ending in '/': '${raw}'`;
  if (LOOPBACK.has(url.hostname)) return url.protocol === 'http:' || url.protocol === 'https:' ? null : `unsupported scheme in '${raw}'`;
  if (url.protocol !== 'https:') return `a remote live target must be https: '${raw}'`;
  const first = url.hostname.split('.')[0];
  if (!TEST_LABELS.has(first)) return `refusing '${url.hostname}': the live specs run against a test instance (test. or dev.) or loopback, never production`;
  return null;
}

const RAW = process.env.CALMIND_LIVE_URL ?? '';
const why = RAW ? refusal(RAW) : null;
// Fails closed at load: a bad or production value left exported fails every Playwright run that collects these specs.
if (why) throw new Error(why);

/** The named target, or null when none is (the specs skip). */
export const LIVE: LiveTarget | null = RAW
  ? (() => {
      const host = new URL(RAW).hostname;
      return {
        base: RAW,
        api: `${RAW}api/index.php`,
        local: LOOPBACK.has(host),
        ipHost: /^[0-9.]+$/.test(host) || host.startsWith('['),
      };
    })()
  : null;

export const SKIP_NO_TARGET = 'set CALMIND_LIVE_URL to the app on a test instance (or a loopback stand-in) to run';

const NAMED_USER = process.env.CALMIND_LIVE_USER ?? '';
const NAMED_PASSWORD = process.env.CALMIND_LIVE_PASSWORD ?? '';

/** Whether an account can be had on this target: named, or planted on loopback. */
export const accountAvailable = (t: LiveTarget | null): boolean => !!t && ((!!NAMED_USER && !!NAMED_PASSWORD) || t.local);

export const SKIP_NO_ACCOUNT =
  'a remote instance makes accounts by email enrollment: name a throwaway one with CALMIND_LIVE_USER and CALMIND_LIVE_PASSWORD';

/** The account this run signs in as: the named one, else a fresh one planted on the loopback harness. */
export async function liveAccount(request: APIRequestContext, t: LiveTarget, prefix: string): Promise<{ user: string; password: string; planted: boolean }> {
  if (NAMED_USER && NAMED_PASSWORD) return { user: NAMED_USER.toLowerCase(), password: NAMED_PASSWORD, planted: false };
  if (!t.local) throw new Error(SKIP_NO_ACCOUNT);
  const user = uniqueUser(prefix);
  await plantAccount(request, user, PASSWORD, t.base);
  return { user, password: PASSWORD, planted: true };
}
