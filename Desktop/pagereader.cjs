'use strict';

// MealMind's in-app browser reader, MindSuite's half: load one recipe link in a hidden, private window and hand the
// page's markup back to the hosted MealMind, which parses it with the same recipeFromHtml as every other path. It took
// over from the retired Tauri shell's src/pagereader.rs (MealMind 2.6.0 was that shell's farewell release).
//
// Why a browser: some recipe sites serve a browser and refuse a plain HTTP client (a Cloudflare or Vercel check page
// that clears itself once the browser runs it, a recipe built by JavaScript). This is Chromium loading the link the
// person pasted, on their own computer, the way their browser would, with MindSuite's ordinary User-Agent. Nothing is
// disguised or solved: a page that wants a person to tick a box stays unread, and MealMind's Paste text box takes over.
// MealMind/docs/RECIPE-URLS.md has the measurements.
//
// Bounded and isolated:
//  - one read at a time; a window of its own per read, never shown, never focusable, not in the taskbar, destroyed
//    when the read ends;
//  - an IN-MEMORY session ('mindsuite-pagereader', no "persist:"), shared with no app, cleared before and after every
//    read: no cookies, storage or cache kept, none of MealMind's sign-in reachable;
//  - sandboxed renderer, context isolation, no preload, no Node, no <webview>, no dialogs, no devtools;
//  - http(s) only, at the start, on every navigation and redirect of every frame and on every request; never a
//    loopback, private or link-local address, whether typed as a number or reached by a name: local names
//    (router.lan, nas.local, a one-word host) are refused outright, every other name is looked up before its request
//    goes and refused if any answer is private, and the address each response actually came from is checked again
//    before the page sees it (a name that answers public to the look-up and private to the connection, DNS
//    rebinding, ends the read). No proxy, and WebRTC sends no UDP of its own (it never passes the request filter).
//    Nothing handed to the operating system (no shell.openExternal anywhere here);
//  - no new windows, no downloads, no permission ever granted (camera, location, notifications...), no client
//    certificate offered, no HTTP sign-in answered; audio muted;
//  - the caller's time limit, clamped to 1-60 s; the snapshot capped at MAX_SNAPSHOT characters.
//
// The scripts it runs come from MealMind (MealMind/app/src/pagereader.ts), so the phone's WebView and this window judge
// a page by the same code: a state script answering 'loading' | 'challenge' | 'recipe' | 'page', and a snapshot script
// answering the page's markup with its scripts removed. They run in the page's own sandboxed renderer and only their
// string answer comes back.
//
// The MealMind view reaches it through mealmind-preload.cjs (window.mindsuiteDesktop.readPage); only that view's main
// frame, on MealMind's own local address, is answered.

const PARTITION = 'mindsuite-pagereader';
const PAGE = 'https://seancheren.com/MealMind/';
/** The longest a script handed in may be: both of MealMind's are under 2 KB. */
const MAX_SCRIPT = 16 * 1024;
/** The largest snapshot handed back, in characters. */
const MAX_SNAPSHOT = 8 * 1024 * 1024;
const TICK_MS = 500;
/** How long a reader window may answer nothing at all before it is replaced (once). */
const SILENT_MS = 7_000;

/** IPv4 literals that are not the public internet: this host, private networks, link-local, CGNAT, multicast, reserved. */
function privateIPv4(host) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

/** Names that only ever mean the person's own network (mDNS, home routers, company networks), never a public site. */
const LOCAL_SUFFIXES = ['.localhost', '.local', '.lan', '.home.arpa', '.internal', '.localdomain', '.home', '.corp', '.intranet', '.private'];

/**
 * A host the reader never goes to: localhost and the local-network names above, a one-word host (printer/, router/:
 * the local network's search domain finds those), and IP literals that are not public. (WHATWG URL has normalised it.)
 * A public-looking name can still point home; the session's look-up (configureSession) catches that one.
 */
function isLocalHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
  if (!host || host === 'localhost' || LOCAL_SUFFIXES.some(s => host.endsWith(s))) return true;
  if (privateIPv4(host)) return true;
  if (!host.startsWith('[') && !host.includes('.')) return true;
  if (host.startsWith('[')) {
    const v6 = host.slice(1, -1);
    if (v6 === '::' || v6 === '::1') return true;
    if (/^f[cd][0-9a-f]{0,2}:/.test(v6) || /^fe[89ab][0-9a-f]?:/.test(v6) || /^ff/.test(v6)) return true; // ULA, link-local, multicast
    // IPv4-mapped / compatible / NAT64: the URL parser writes the IPv4 part as hex (::ffff:7f00:1).
    const m = /^(?:::ffff:|::|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(v6);
    if (m) {
      const n = (parseInt(m[1], 16) << 16 >>> 0) + parseInt(m[2], 16);
      return privateIPv4([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'));
    }
  }
  return false;
}

/** An address a name answered with, or a response came from (IPv4 dotted, IPv6 bare or bracketed): true unless public. */
function isPrivateAddress(ip) {
  const s = String(ip ?? '').trim();
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) return privateIPv4(s);
  if (s.includes(':')) {
    const url = URL.parse(`http://[${s.replace(/^\[|\]$/g, '')}]/`); // a zone id (fe80::1%en0) does not parse: private
    return !url || isLocalHost(url.hostname);
  }
  return true;
}

/** The name a request's host must be looked up by: null for an IP literal, inline data or the blank page. */
function hostToResolve(raw) {
  const url = URL.parse(String(raw));
  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) return null;
  const host = url.hostname;
  if (host.startsWith('[') || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return null;
  return host;
}

/** A link the reader may open: http(s), a public host, no user name or password in it. */
function readerUrl(raw, { allowLocal = false } = {}) {
  if (typeof raw !== 'string') return null;
  const url = URL.parse(raw.trim());
  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname) return null;
  if (url.username || url.password) return null;
  if (!allowLocal && isLocalHost(url.hostname)) return null;
  return url;
}

/** Where a frame may go once open: what readerUrl allows, and the blank page. */
function mayLoad(raw, options) {
  return raw === 'about:blank' || readerUrl(raw, options) !== null;
}

/** What any request may fetch: a page it may load, and the page's own inline data. */
function mayRequest(raw, options) {
  return mayLoad(raw, options) || /^(data|blob):/i.test(String(raw));
}

/** The caller's limits, held inside sane bounds: 1 to 60 s in all, 0 to 20 s of settling. */
function limits(timeoutMs, settleMs) {
  const n = (v, d) => (Number.isFinite(v) ? v : d);
  return { timeoutMs: Math.min(60_000, Math.max(1_000, n(timeoutMs, 25_000))), settleMs: Math.min(20_000, Math.max(0, n(settleMs, 5_000))) };
}

/**
 * Read now on 'recipe', or on 'page' once it has stayed that way for settleMs; wait through 'loading' and 'challenge'
 * (a check page may still turn into the page by itself). Returns whether to read, and the new "page since" time.
 */
function nextStep(state, pageSince, now, settleMs) {
  if (state === 'recipe') return { read: true, pageSince };
  if (state === 'page') {
    const since = pageSince ?? now;
    return { read: now - since >= settleMs, pageSince: since };
  }
  return { read: false, pageSince: null };
}

/** The hidden window's options: nothing of it shown, nothing of Node or MindSuite in it. */
function windowOptions(session) {
  return {
    show: false, width: 1280, height: 900, skipTaskbar: true, focusable: false, paintWhenInitiallyHidden: true,
    title: 'Page reader',
    webPreferences: {
      session, sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: false,
      nodeIntegrationInWorker: false, webSecurity: true, allowRunningInsecureContent: false, webviewTag: false,
      backgroundThrottling: false, spellcheck: false, disableDialogs: true, devTools: false, navigateOnDragDrop: false,
      autoplayPolicy: 'document-user-activation-required', enableWebSQL: false,
    },
  };
}

/**
 * Whether a name may be fetched: it must resolve, and every address it answers with must be public. A name that does
 * not resolve is refused too (its request could not load anything, and the response check is the second line).
 */
async function nameIsPublic(session, host) {
  try {
    const { endpoints } = await session.resolveHost(host);
    return Array.isArray(endpoints) && endpoints.length > 0 && endpoints.every(e => !isPrivateAddress(e?.address));
  } catch { return false; }
}

/**
 * The reader session's rules, set once: no permission, no download, no proxy, no request that is not http(s) to a
 * public host. `onPrivateAnswer` hears of a response that came from a private address after all (the read ends).
 * Returns the promise of the proxy setting, which a read waits for.
 */
function configureSession(session, options, { onPrivateAnswer = () => {} } = {}) {
  session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.setPermissionCheckHandler(() => false);
  session.setDevicePermissionHandler?.(() => false);
  session.setSpellCheckerEnabled?.(false);
  session.on('will-download', event => event.preventDefault());
  session.webRequest.onBeforeRequest((details, callback) => {
    if (!mayRequest(details.url, options)) return callback({ cancel: true });
    const host = options.allowLocal ? null : hostToResolve(details.url);
    if (!host || typeof session.resolveHost !== 'function') return callback({ cancel: false });
    nameIsPublic(session, host).then(ok => callback({ cancel: !ok }), () => callback({ cancel: true }));
  });
  // Where the response really came from, before the page sees a byte of it: the look-up above and the connection are
  // two resolutions, and a short-lived name can answer differently to each.
  session.webRequest.onHeadersReceived((details, callback) => {
    if (!options.allowLocal && details.ip && isPrivateAddress(details.ip)) {
      callback({ cancel: true });
      onPrivateAnswer(details);
      return;
    }
    callback({});
  });
  // Straight to each site: a system proxy would hide the address a response came from (and the server's fetch uses none).
  return Promise.resolve(session.setProxy?.({ mode: 'direct' })).catch(() => {});
}

/** Lock one reader window's contents: http(s) navigation only, no windows, no prompts, no sound. */
function lockContents(contents, options) {
  const guard = (event, legacyUrl) => { if (!mayLoad(event?.url ?? legacyUrl, options)) event.preventDefault(); };
  contents.on('will-navigate', guard);
  contents.on('will-frame-navigate', guard);
  contents.on('will-redirect', guard);
  contents.on('will-attach-webview', event => event.preventDefault());
  contents.on('select-client-certificate', (event, _url, _list, callback) => { event.preventDefault(); callback(); });
  contents.on('login', (event, _details, _info, callback) => { event.preventDefault(); callback(); });
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.setAudioMuted(true);
  // WebRTC's STUN/TURN traffic never passes onBeforeRequest: no UDP that does not go through a proxy, and there is none.
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Evaluate an expression in the page and wait (up to `ms`) for its answer; a string, or null for anything else. */
async function evalString(contents, js, ms) {
  if (contents.isDestroyed()) return null;
  const wrapped = `(function(){try{return ${js};}catch(e){return null;}})()`;
  let timer;
  try {
    const value = await Promise.race([
      contents.executeJavaScript(wrapped, false),
      new Promise(resolve => { timer = setTimeout(() => resolve(null), ms); }),
    ]);
    return typeof value === 'string' ? value : null;
  } catch { return null; } finally { clearTimeout(timer); }
}

/**
 * The reader. `electron` supplies BrowserWindow, session and powerSaveBlocker (tests pass fakes); allowLocal is for
 * tests against a loopback server only.
 */
function createPageReader({ BrowserWindow, session, powerSaveBlocker }, { allowLocal = false, tickMs = TICK_MS } = {}) {
  const options = { allowLocal };
  let readerSession = null;
  let sessionReady = null;
  let current = null;

  function getSession() {
    if (!readerSession) {
      readerSession = session.fromPartition(PARTITION, { cache: false });
      sessionReady = configureSession(readerSession, options, {
        onPrivateAnswer: () => current?.fail('that link leads to a private network address'),
      });
    }
    return readerSession;
  }

  async function clear(ses) {
    try { await ses.clearStorageData(); } catch { /* nothing kept to clear */ }
    try { await ses.clearCache(); } catch { /* idem */ }
  }

  async function read(url, request = {}) {
    const target = readerUrl(url, options);
    if (!target) throw new Error('that does not look like a web link the reader may open');
    const { stateJs, snapshotJs } = request;
    if (typeof stateJs !== 'string' || typeof snapshotJs !== 'string' || !stateJs || !snapshotJs
      || stateJs.length > MAX_SCRIPT || snapshotJs.length > MAX_SCRIPT) {
      throw new Error('the page reader was handed no usable script');
    }
    const { timeoutMs, settleMs } = limits(request.timeoutMs, request.settleMs);
    const ses = getSession();
    const previous = current;
    previous?.cancel('another page was opened');
    const job = { cancelled: null, failure: null, window: null };
    job.cancel = why => {
      job.cancelled ??= why;
      if (job.window && !job.window.isDestroyed()) job.window.destroy();
    };
    job.fail = why => {
      job.failure ??= why;
      if (job.window && !job.window.isDestroyed()) job.window.destroy();
    };
    // Settles when this read has cleaned up after itself (the next read waits for it: one session, one read in it).
    let finished;
    job.done = new Promise(resolve => { finished = resolve; });
    current = job;
    let blocker = null;
    try {
      // The cancelled read clears the shared session on its way out; it must not do so while this one is loading.
      if (previous) await previous.done;
      await sessionReady;
      if (job.cancelled) throw new Error(job.cancelled);
      await clear(ses);
      if (job.cancelled) throw new Error(job.cancelled);
      let failed = null;
      let contents = null;
      // One hidden window, locked before it loads anything. Called again (once) for a window that stays silent.
      const open = () => {
        if (job.window && !job.window.isDestroyed()) job.window.destroy();
        failed = null;
        const win = new BrowserWindow(windowOptions(ses));
        job.window = win;
        const c = win.webContents;
        lockContents(c, options);
        c.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
          if (c === contents && isMainFrame && code !== -3) failed = 'that page did not open'; // -3: aborted, e.g. a navigation refused above
        });
        c.on('render-process-gone', () => { if (c === contents) failed = 'that page stopped loading'; });
        contents = c;
        c.loadURL(target.href).catch(() => { /* judged by did-fail-load and by what the page then holds */ });
      };
      // The read was asked for by the person: no App Nap throttling a hidden page while it runs.
      try { blocker = powerSaveBlocker?.start('prevent-app-suspension') ?? null; } catch { blocker = null; }
      open();

      const start = Date.now();
      let pageSince = null;
      let lastAnswer = start;
      let retried = false;
      for (;;) {
        await wait(tickMs);
        if (job.cancelled) throw new Error(job.cancelled);
        if (job.failure) throw new Error(job.failure);
        if (failed) throw new Error(failed);
        if (Date.now() - start >= timeoutMs) break;
        const state = await evalString(contents, stateJs, 3_000);
        if (state !== null) lastAnswer = Date.now();
        // Measured on the corpus (MealMind/docs/RECIPE-URLS.md): now and then a hidden window stops answering
        // evaluations (from the start, or after its first answer) while the same link reads at once in the next one.
        // A window silent for SILENT_MS in a row is replaced, once, within the same time limit.
        if (state === null && !retried && Date.now() - lastAnswer >= Math.min(SILENT_MS, timeoutMs / 2)) {
          retried = true;
          lastAnswer = Date.now();
          pageSince = null;
          open();
          continue;
        }
        const step = nextStep(state, pageSince, Date.now(), settleMs);
        pageSince = step.pageSince;
        if (step.read) break;
      }
      let html = null;
      // A busy page (ads still arriving) can let one evaluation go unanswered: three asks, then give up.
      for (let i = 0; i < 3 && html === null && !job.cancelled && !job.failure && !failed; i++) html = await evalString(contents, snapshotJs, 5_000);
      if (job.cancelled) throw new Error(job.cancelled);
      if (job.failure) throw new Error(job.failure);
      if (html === null) throw new Error(failed ?? 'that page took too long to open');
      if (html.length > MAX_SNAPSHOT) throw new Error('that page is too large to read');
      return html;
    } finally {
      if (blocker !== null) { try { powerSaveBlocker.stop(blocker); } catch { /* already stopped */ } }
      if (job.window && !job.window.isDestroyed()) job.window.destroy();
      if (current === job) current = null;
      try { await clear(ses); } finally { finished(); }
    }
  }

  return {
    read,
    cancel: why => current?.cancel(why ?? 'the page reader was closed'),
    get busy() { return current !== null; },
  };
}

/** The MealMind view's own main frame, on MealMind's local address: the only caller answered. */
function isMealMindPage(event, contents) {
  return Boolean(contents) && !contents.isDestroyed() && event.sender === contents && event.senderFrame === contents.mainFrame
    && typeof event.senderFrame?.url === 'string' && event.senderFrame.url.startsWith(PAGE);
}

/**
 * Answer the MealMind view's bridge. `view()` is its WebContents (or null while it is closed). Two calls: read a page,
 * and cancel the read (the recipe editor closed: the window and its sleep blocker go now, not when time runs out).
 */
function installPageReader(ipcMain, { view, reader }) {
  ipcMain.handle('mealmind:cancel-read', event => {
    if (!isMealMindPage(event, view())) throw new Error('This action is unavailable.');
    reader.cancel('the page reader was closed');
  });
  ipcMain.handle('mealmind:read-page', async (event, request) => {
    const contents = view();
    if (!isMealMindPage(event, contents)) throw new Error('This action is unavailable.');
    const r = request && typeof request === 'object' ? request : {};
    // Closing MealMind's view mid-read ends the read now.
    const stop = () => reader.cancel('the page reader was closed');
    contents.once('destroyed', stop);
    try {
      return await reader.read(r.url, { stateJs: r.stateJs, snapshotJs: r.snapshotJs, timeoutMs: r.timeoutMs, settleMs: r.settleMs });
    } catch (error) {
      // The reason travels as the message, as the Tauri shell's Err(String) did.
      throw new Error(typeof error?.message === 'string' && error.message ? error.message : 'that page did not open');
    } finally {
      if (!contents.isDestroyed()) contents.removeListener('destroyed', stop);
    }
  });
}

module.exports = {
  PARTITION, PAGE, MAX_SCRIPT, MAX_SNAPSHOT,
  isLocalHost, isPrivateAddress, hostToResolve, nameIsPublic, readerUrl, mayLoad, mayRequest, limits, nextStep, windowOptions, configureSession, lockContents,
  createPageReader, isMealMindPage, installPageReader,
};
