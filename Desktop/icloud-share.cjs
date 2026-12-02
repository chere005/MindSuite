'use strict';

// One Apple ID for NoteMind and ScrollMind inside MindSuite. Both sync through the same CloudKit container and sign in to
// iCloud through the site's /account/apple/ page in the browser; each app's iCloud bridge keeps the token it gets in a cookie
// named after the container, on its own CloudKit page's path, in its own session (the pinned apps' icloud-web-bridge.cjs
// cookieTokenStore: NoteMind's in persist:notemind-icloud-web at /NoteMind/icloud, ScrollMind's in
// persist:scrollmind-icloud-web at /ScrollMind/icloud). When one app signs in, MindSuite copies the token into the other's
// store, so the second needs no sign-in; when one signs out (its bridge removes the cookie), the other's is removed too.
// A replaced or expired cookie is not a sign-out. Nothing here logs a token.
//
// What the pinned apps cannot do without a release of their own: a bridge window that is already running read its token
// when it started, so the other app picks the shared sign-in (or sign-out) up when its bridge next starts (it closes after a
// few idle minutes and starts again for the next sync, or at the next launch).

const CONTAINER = 'iCloud.com.seancheren.acctmind';
/** The two stores: the partition and the CloudKit page path each pinned app's bridge uses. */
const STORES = Object.freeze([
  { app: 'notemind', partition: 'persist:notemind-icloud-web', path: '/NoteMind/icloud' },
  { app: 'scrollmind', partition: 'persist:scrollmind-icloud-web', path: '/ScrollMind/icloud' },
]);
/** The instance hosts a token may belong to (the bridges' SITES). */
const HOSTS = new Set(['seancheren.com', 'test.seancheren.com']);

const tokenOk = v => typeof v === 'string' && v !== '' && v !== 'null' && v.length <= 8192 && !/[\s;,]/.test(v);
const hostOf = cookie => String(cookie?.domain || '').replace(/^\./, '');

/**
 * Keep the container's token the same in both stores. `stores` are [{ cookies, path }] (Electron Cookies, or fakes with
 * get/set/remove/on). Returns { ready (the first reconcile), dispose() }.
 */
function shareICloudToken(stores, { name = CONTAINER, log = () => {} } = {}) {
  const [a, b] = stores;
  const other = s => (s === a ? b : a);
  const listeners = [];
  let busy = Promise.resolve();
  const serial = fn => { busy = busy.then(fn, fn).catch(error => log(`iCloud sign-in sharing: ${error?.message ?? error}`)); return busy; };

  async function current(store, host) {
    const found = (await store.cookies.get({ url: `https://${host}${store.path}/`, name })).find(c => c.name === name);
    return found ?? null;
  }

  async function copy(from, cookie) {
    const to = other(from), host = hostOf(cookie);
    if (!HOSTS.has(host) || !tokenOk(cookie.value)) return;
    const there = await current(to, host);
    if (there && there.value === cookie.value) return;
    await to.cookies.set({
      url: `https://${host}${to.path}/`, name, value: cookie.value, path: to.path, secure: true, httpOnly: true, sameSite: 'strict',
      ...(typeof cookie.expirationDate === 'number' && { expirationDate: cookie.expirationDate }),
    });
    await to.cookies.flushStore?.();
  }

  async function drop(from, cookie) {
    const to = other(from), host = hostOf(cookie);
    if (!HOSTS.has(host)) return;
    if (!(await current(to, host))) return;
    await to.cookies.remove(`https://${host}${to.path}/`, name);
    await to.cookies.flushStore?.();
  }

  for (const store of stores) {
    const onChanged = (_event, cookie, cause, removed) => {
      if (cookie?.name !== name || cookie.path !== store.path) return;
      if (!removed) void serial(() => copy(store, cookie));
      else if (cause === 'explicit') void serial(() => drop(store, cookie));
    };
    store.cookies.on('changed', onChanged);
    listeners.push([store, onChanged]);
  }

  // At start: one that is signed in gives its token to one that is not (never over a different sign-in).
  const ready = serial(async () => {
    for (const host of HOSTS) {
      const [ca, cb] = [await current(a, host), await current(b, host)];
      if (ca && !cb) await copy(a, ca);
      else if (cb && !ca) await copy(b, cb);
    }
  });

  return {
    ready,
    dispose() { for (const [store, fn] of listeners) store.cookies.removeListener?.('changed', fn); listeners.length = 0; },
  };
}

module.exports = { CONTAINER, STORES, shareICloudToken };
