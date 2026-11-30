/**
 * The in-app browser reader: what it runs inside the page, and when it has
 * seen enough. Shared by the phone's hidden WebView (components/PageReader.tsx)
 * and MindSuite Desktop's hidden window (Desktop/pagereader.cjs, handed these
 * scripts by desktopPageReader below, for components/PageReader.web.tsx).
 *
 * WHY A BROWSER AT ALL. Some pages are only served to a browser: Cloudflare
 * and Vercel check pages run JavaScript before the recipe appears, and a few
 * sites build the recipe in JavaScript. A hidden WebView is the system's own
 * browser engine (WebKit, Chromium), loading the link the person pasted, on
 * the person's own device, the way their browser would. Nothing is
 * disguised, solved or proxied: a page that asks a person to tick a box stays
 * unread, and the Paste text box takes over.
 *
 * What it reads is the page's markup with its scripts and styles removed (the
 * JSON-LD blocks kept), parsed by the same recipeFromHtml as every other path.
 *
 * Kept free of React so it can be tested without rendering.
 */
import { recipeFromHtml } from '@calmind/core';

/** The longest one load may take before what is there is read (or given up on). */
export const READER_TIMEOUT_MS = 25_000;
/** How long an ordinary page (no recipe markers yet) is watched for one to appear, after it has loaded. */
export const PAGE_SETTLE_MS = 5_000;
/** The largest snapshot kept, in characters: recipe pages measured run 0.1 to 4.3 MB before scripts are removed. */
export const SNAPSHOT_MAX_CHARS = 4 * 1024 * 1024;

export type PageState = 'loading' | 'challenge' | 'recipe' | 'page';

/**
 * A JavaScript EXPRESSION, evaluated in the page: which of PageState it is in.
 * 'challenge' is a check page (Cloudflare, Vercel, a CAPTCHA wall) that may
 * still turn into the page by itself; 'recipe' means recipe markup is there.
 */
export const PAGE_STATE_JS = `(function(){
  if (document.readyState === 'loading') return 'loading';
  // Recipe markup first: a recipe page can carry a check WIDGET (a Turnstile
  // box on its comment form) and is still the page.
  var ld = document.querySelectorAll('script[type*="ld+json" i]');
  for (var i = 0; i < ld.length; i++) if (/Recipe/.test(ld[i].textContent || '')) return 'recipe';
  if (document.querySelector('[itemtype*="schema.org/Recipe" i],[typeof*="Recipe"],[itemprop="recipeIngredient"],.wprm-recipe-ingredients,.tasty-recipes-ingredients,.mv-create-ingredients,.h-recipe')) return 'recipe';
  if (/^\\s*(just a moment|attention required|vercel security checkpoint)/i.test(document.title || '')
      || document.querySelector('#challenge-form,#challenge-running,#cf-challenge-running,#px-captcha')) return 'challenge';
  var t = ((document.body && document.body.innerText) || '').slice(0, 800);
  // A short page that is only a check: the words, or a Turnstile box with
  // nothing else around it. On a full page those are a comment form's.
  if (t.length < 800 && (/checking your browser|verify you are (a )?human|enable javascript and cookies to continue|are you a robot/i.test(t)
      || document.querySelector('[name="cf-turnstile-response"],.cf-turnstile'))) return 'challenge';
  return 'page';
})()`;

/**
 * A JavaScript EXPRESSION, evaluated in the page: its markup as a string, with
 * every script except JSON-LD removed, and styles, SVG, frames and media
 * besides. Smaller to carry back, and nothing in it runs again.
 */
export const PAGE_SNAPSHOT_JS = `(function(){
  var d = document.documentElement.cloneNode(true);
  var drop = d.querySelectorAll('script:not([type*="ld+json" i]),style,link,svg,iframe,noscript,template,video,audio,canvas,picture source');
  for (var i = 0; i < drop.length; i++) drop[i].parentNode && drop[i].parentNode.removeChild(drop[i]);
  var h = '<!doctype html>' + d.outerHTML;
  return h.length > ${SNAPSHOT_MAX_CHARS} ? h.slice(0, ${SNAPSHOT_MAX_CHARS}) : h;
})()`;

/**
 * The phone's injected script (react-native-webview `injectedJavaScript`,
 * which runs once per document): watch the page's state twice a second, and
 * post a snapshot when recipe markup appears or the page has sat recipe-less
 * for PAGE_SETTLE_MS. A check page posts nothing and is watched until it
 * becomes the page (a new document, so this runs again) or the reader's time
 * runs out. Posted as JSON so a message the page itself posts can be told
 * from ours.
 */
export function webViewWatchScript(tag: string): string {
  return `(function(){
  if (window.__mmReader) return; window.__mmReader = 1;
  var since = 0;
  function post(state){ try { window.ReactNativeWebView.postMessage(JSON.stringify({ tag: ${JSON.stringify(tag)}, state: state, html: ${PAGE_SNAPSHOT_JS} })); } catch (e) {} }
  function tick(){
    var s; try { s = ${PAGE_STATE_JS}; } catch (e) { s = 'page'; }
    if (s === 'recipe') return post(s);
    if (s === 'page') { since += 500; if (since >= ${PAGE_SETTLE_MS}) return post(s); } else since = 0;
    setTimeout(tick, 500);
  }
  tick();
})(); true;`;
}

/** The script the phone injects when time is up: whatever is there now. */
export function webViewFinalScript(tag: string): string {
  return `(function(){ try { window.ReactNativeWebView.postMessage(JSON.stringify({ tag: ${JSON.stringify(tag)}, state: 'final', html: ${PAGE_SNAPSHOT_JS} })); } catch (e) {} })(); true;`;
}

/** One message from the hidden WebView, if it is ours (the right tag, the right shape). */
export function readerMessage(data: string, tag: string): { state: string; html: string } | null {
  try {
    const m = JSON.parse(data) as { tag?: unknown; state?: unknown; html?: unknown };
    if (m.tag !== tag || typeof m.state !== 'string' || typeof m.html !== 'string') return null;
    return { state: m.state, html: m.html.slice(0, SNAPSHOT_MAX_CHARS) };
  } catch {
    return null;
  }
}

/**
 * Is this markup a check page rather than the page? Only a check page's own
 * marks: its title, or the interstitial's form ids. Not a Turnstile widget or
 * Cloudflare's challenge-platform script, which ordinary pages carry too (a
 * comment form, bot management on every page), and not when the shared
 * parser finds a recipe in it: a recipe is the answer whatever else is there.
 */
export function isCheckPage(html: string): boolean {
  const head = html.slice(0, 200_000);
  return /<title>\s*(just a moment|attention required|vercel security checkpoint)/i.test(head) ||
    /\bid=["']?(challenge-form|challenge-running|cf-challenge-running|px-captcha)\b/i.test(head);
}

/** Is this snapshot the answer? A recipe always is; otherwise anything that is not a check page. */
export function snapshotIsAnswer(html: string): boolean {
  return snapshotHasRecipe(html) || !isCheckPage(html);
}

/** Has a snapshot got what the reader came for: a recipe the shared parser can read? */
export function snapshotHasRecipe(html: string): boolean {
  return recipeFromHtml(html) !== null;
}

/** The only links the hidden browser may load or move to: http(s), and the blank page. */
export function readerMayLoad(url: string): boolean {
  return /^https?:\/\//i.test(url) || url === 'about:blank';
}

/**
 * The hidden WebView's fixed props (components/PageReader.tsx spreads them).
 *
 * originWhitelist is ['*'] ON PURPOSE. react-native-webview checks it BEFORE
 * onShouldStartLoadWithRequest, and hands every URL that fails it to
 * Linking.openURL — so with ['http://*','https://*'] a page (or an ad frame in
 * it) setting location to itms-apps:, tel:, sms: or another app's scheme
 * would have the OS open that app from an invisible view, with no tap.
 * Passing everything through the whitelist means the library never calls
 * Linking; readerMayLoad then refuses all but http(s). Tested against the
 * library's own handler (test/pagereader.test.ts).
 */
export const READER_WEBVIEW_PROPS = {
  originWhitelist: ['*'],
  onShouldStartLoadWithRequest: (r: { url: string }) => readerMayLoad(r.url),
  incognito: true,
  cacheEnabled: false,
  sharedCookiesEnabled: false,
  thirdPartyCookiesEnabled: false,
  setSupportMultipleWindows: false,
  javaScriptCanOpenWindowsAutomatically: false,
  mediaPlaybackRequiresUserAction: true,
  allowsInlineMediaPlayback: false,
  allowsLinkPreview: false,
  allowFileAccess: false,
  allowFileAccessFromFileURLs: false,
  allowUniversalAccessFromFileURLs: false,
  geolocationEnabled: false,
} as const;

/** The bridge MindSuite Desktop gives its MealMind view (Desktop/mealmind-preload.cjs); absent anywhere else. */
type DesktopBridge = {
  readPage: (url: string, scripts: { stateJs: string; snapshotJs: string; timeoutMs: number; settleMs: number }) => Promise<unknown>;
  /** Ends the read in progress (MindSuite Desktop 0.7+; an older one has no cancel and its read runs out its time). */
  cancelRead?: () => Promise<unknown>;
};

/** The desktop reader, and cancel: called when the recipe editor goes, it ends a read this reader started. */
export type DesktopPageReader = ((url: string) => Promise<string>) & { cancel(): void };

/**
 * The desktop reader: MindSuite Desktop's hidden, private window, run with
 * the same scripts as the phone's WebView. undefined outside MindSuite (a
 * plain browser has no reader). The window hands back whatever the page held
 * when it settled or time ran out; this side judges it as the phone does.
 */
export function desktopPageReader(host: unknown = globalThis): DesktopPageReader | undefined {
  const bridge = (host as { mindsuiteDesktop?: Partial<DesktopBridge> } | null)?.mindsuiteDesktop;
  const readPage = bridge?.readPage;
  if (typeof readPage !== 'function') return undefined;
  let running = 0;
  const read = async (url: string): Promise<string> => {
    let html: unknown;
    running++;
    try {
      html = await readPage(url, { stateJs: PAGE_STATE_JS, snapshotJs: PAGE_SNAPSHOT_JS, timeoutMs: READER_TIMEOUT_MS, settleMs: PAGE_SETTLE_MS });
    } catch (e) {
      // Electron wraps a handler's error: "Error invoking remote method 'mealmind:read-page': Error: <reason>".
      const msg = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
      throw new Error(msg.replace(/^.*?Error: /, '') || 'that page did not open');
    } finally {
      running--;
    }
    if (typeof html !== 'string') throw new Error('that page did not open');
    // A recipe is the answer whatever else the page carries (a Turnstile box on its comment form).
    if (!snapshotIsAnswer(html)) throw new Error('that site wants a person to confirm in a browser first');
    return html.slice(0, SNAPSHOT_MAX_CHARS);
  };
  return Object.assign(read, {
    cancel: () => {
      const cancelRead = bridge?.cancelRead;
      if (running > 0 && typeof cancelRead === 'function') void Promise.resolve(cancelRead()).catch(() => {});
    },
  });
}

/** What the hidden WebView is showing for one read. */
export type ReaderJob = { url: string; tag: string };

export type PageReadController = {
  /** Read one page. A read already running is cancelled first: one WebView, one page. */
  read(url: string): Promise<string>;
  /** A message the WebView posted. */
  message(data: string): void;
  /** The WebView failed (did not open, its process went). */
  fail(why: string): void;
  /** The screen is going: settle what is running now, show nothing. */
  dispose(): void;
};

/**
 * The phone reader's job logic, free of React so it can be tested with fake
 * timers. `show` mounts (job) or unmounts (null) the hidden WebView; `inject`
 * runs a script in it.
 *
 *  - A check page is waited out: a snapshot that is one does not settle the
 *    read; the next document's does. A snapshot with a recipe always settles.
 *  - At `timeoutMs` the page is asked for what it has; 1.5 s later the read
 *    settles with the last snapshot (if it is the answer) or fails.
 *  - Only the CURRENT job touches the view: a cancelled job's timers do not
 *    unmount the WebView of the job after it.
 */
export function createPageReadController(io: {
  show: (job: ReaderJob | null) => void;
  inject: (js: string) => void;
  timeoutMs?: number;
}): PageReadController {
  const timeoutMs = io.timeoutMs ?? READER_TIMEOUT_MS;
  let current: { tag: string; settle: (html: string | null, why?: string) => void; offer: (html: string) => void } | null = null;

  const read = (url: string) => new Promise<string>((resolve, reject) => {
    current?.settle(null, 'another page was opened');
    const tag = `mm${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    let last: string | null = null;
    let done = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const job = {
      tag,
      settle: (html: string | null, why?: string) => {
        if (done) return;
        done = true;
        timers.forEach(clearTimeout);
        if (current === job) {
          current = null;
          io.show(null); // unmounts the WebView: the page and its private session go
        }
        const got = html ?? last;
        if (got !== null && snapshotIsAnswer(got)) resolve(got);
        else reject(new Error(why ?? (got !== null ? 'that site wants a person to confirm in a browser first' : 'that page took too long to open')));
      },
      offer: (html: string) => {
        last = html;
        // A check page may still turn into the page: wait for the next document.
        if (snapshotIsAnswer(html)) job.settle(html);
      },
    };
    current = job;
    // Time up: ask the page for what it has, give it a moment, then settle.
    timers.push(setTimeout(() => {
      if (current === job) io.inject(webViewFinalScript(tag));
      timers.push(setTimeout(() => job.settle(null), 1500));
    }, timeoutMs));
    io.show({ url, tag });
  });

  return {
    read,
    message: (data) => {
      if (!current) return;
      const m = readerMessage(data, current.tag);
      if (m) current.offer(m.html);
    },
    fail: (why) => current?.settle(null, why),
    dispose: () => current?.settle(null, 'the page reader was closed'),
  };
}
