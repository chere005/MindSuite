'use strict';

// App sign-in for a CalMind page (and, in MindSuite, MealMind's, which signs in to CalMind's API the same way): the four
// commands the desktop-shell flow calls (CalMind/apps/app/src/appsignin-browser.ts, MealMind's twin), as the retired Tauri
// shells had them. CalMind owns this contract: the standalone CalMind app (../main.cjs) installs it for its one window, and
// MindSuite Desktop loads this same file from the CalMind app it hosts (Desktop/stage-local.cjs) for its CalMind and
// MealMind panes.
//   signin_listen({ state }) -> port     a one-shot 127.0.0.1 listener for the return (signin-loopback.cjs); an earlier
//                                        sign-in of the same view is cancelled
//   open_in_browser({ url })             one of the suite's account pages, in the system browser
//   signin_wait() -> query | null        the return's query string, null when cancelled, 'timeout' after ten minutes
//   signin_cancel()                      end the wait
// In MindSuite (`suite` given) they are answered by its one sign-in (suite-signin.cjs, `suite`): a page's Sign in becomes the one trip for
// every app, its own code still comes back to its own signin_wait, and two commands are added:
//   signin_suite_take() -> { token, username } | null   the session MindSuite's one sign-in made for this app, once
//   signin_signout_wait() -> 'signout' | null           answers when "Sign Out of MindSuite" signs every app out
// The views' sandboxed preloads (preload.cjs) expose them as window.__TAURI__.core.invoke. Only the main frame of a view
// named in `apps` may call; every answer is { ok, value } or { ok: false, error } with a short fixed word, and no code or state is logged.

const loopback = require('./signin-loopback.cjs');

const CHANNEL = 'appsignin:invoke';

/**
 * `apps` maps each view key that may sign in to the name its browser page shows ({ calmind: 'CalMind' } standalone).
 * `view(key)` is the WebContents of that app's view or null; `openExternal(url)` opens the system browser; `focus(key)`
 * brings the view back after the browser half. Returns { handle(key, cmd, args), dispose() } for tests and shutdown.
 */
function installAppSignin(ipcMain, { apps, origin, view, openExternal, focus = () => {}, listen = loopback.listen, limitMs = loopback.LIMIT_MS, suite = null }) {
  if (!apps || typeof apps !== 'object' || !Object.keys(apps).length) throw new Error('installAppSignin needs the apps that sign in');
  const names = Object.freeze({ ...apps });
  const flights = new Map(); // key -> { pending, taken }

  function cancel(key) {
    const flight = flights.get(key);
    flights.delete(key);
    flight?.pending.cancel();
  }

  const suiteCommands = suite && {
    signin_listen: (key, args) => suite.page.listen(key, args?.state),
    async open_in_browser(key, args) {
      if (!loopback.checkUrl(args?.url, origin)) throw new Error('not an account page');
      if (await suite.page.open(key, args.url)) return null;
      try { await openExternal(args.url); } catch { throw new Error('could not open the browser'); }
      return null;
    },
    async signin_wait(key) {
      const query = await suite.page.wait(key);
      if (query !== null) { try { focus(key); } catch { /* the page still gets its answer */ } }
      return query;
    },
    signin_cancel: async key => { await suite.page.cancel(key); return null; },
    signin_suite_take: async key => suite.take(key),
    signin_signout_wait: key => suite.signoutWait(key),
  };

  const commands = suiteCommands || {
    async signin_listen(key, args) {
      cancel(key);
      const pending = await listen(args?.state, { appName: names[key], limitMs });
      flights.set(key, { pending, taken: false });
      return pending.port;
    },
    async open_in_browser(_key, args) {
      if (!loopback.checkUrl(args?.url, origin)) throw new Error('not an account page');
      try { await openExternal(args.url); } catch { throw new Error('could not open the browser'); }
      return null;
    },
    async signin_wait(key) {
      const flight = flights.get(key);
      if (!flight || flight.taken) throw new Error('no sign-in is waiting');
      flight.taken = true;
      try {
        const query = await flight.pending.wait();
        if (query !== null) { try { focus(key); } catch { /* the page still gets its answer */ } }
        return query;
      } finally {
        if (flights.get(key) === flight) flights.delete(key);
      }
    },
    async signin_cancel(key) {
      cancel(key);
      return null;
    },
  };

  async function handle(key, cmd, args) {
    if (!Object.hasOwn(names, key) || !Object.hasOwn(commands, cmd)) return { ok: false, error: 'unavailable' };
    try {
      return { ok: true, value: await commands[cmd](key, args && typeof args === 'object' ? args : {}) };
    } catch (error) {
      return { ok: false, error: typeof error?.message === 'string' ? error.message : 'the sign-in stopped' };
    }
  }

  ipcMain.handle(CHANNEL, (event, cmd, args) => {
    const key = Object.keys(names).find(k => {
      const contents = view(k);
      return contents && event.sender === contents && event.senderFrame === contents.mainFrame;
    });
    if (!key) return { ok: false, error: 'unavailable' };
    return handle(key, cmd, args);
  });

  return { handle, dispose: () => { for (const key of [...flights.keys()]) cancel(key); } };
}

module.exports = { CHANNEL, installAppSignin };
