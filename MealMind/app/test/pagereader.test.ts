import { expect, test, vi } from 'vitest';
import {
  createPageReadController, isCheckPage, readerMayLoad, readerMessage, snapshotHasRecipe, snapshotIsAnswer, webViewFinalScript, webViewWatchScript,
  PAGE_SNAPSHOT_JS, PAGE_STATE_JS, READER_WEBVIEW_PROPS, type ReaderJob,
} from '../src/pagereader';

test('the hidden browser loads http(s) and the blank page only', () => {
  for (const ok of ['https://example.com/r', 'http://example.com/', 'about:blank']) expect(readerMayLoad(ok)).toBe(true);
  for (const no of ['file:///etc/hosts', 'javascript:alert(1)', 'intent://x#Intent;end', 'com.seancheren.mealmind:/signin', 'tel:123', 'data:text/html,x']) {
    expect(readerMayLoad(no)).toBe(false);
  }
});

test('only a message with our tag and shape is taken', () => {
  expect(readerMessage(JSON.stringify({ tag: 't1', state: 'recipe', html: '<p>x</p>' }), 't1')).toEqual({ state: 'recipe', html: '<p>x</p>' });
  expect(readerMessage(JSON.stringify({ tag: 'other', state: 'recipe', html: 'x' }), 't1')).toBeNull();
  expect(readerMessage(JSON.stringify({ tag: 't1', state: 'recipe', html: 5 }), 't1')).toBeNull();
  expect(readerMessage('not json', 't1')).toBeNull();
});

test('a check page is told from the page (Cloudflare, Vercel), and an ordinary page is not one', () => {
  expect(isCheckPage('<html><head><title>Just a moment...</title></head><body><script src="/cdn-cgi/challenge-platform/x"></script></body></html>')).toBe(true);
  expect(isCheckPage('<html><head><title>Vercel Security Checkpoint</title></head></html>')).toBe(true);
  expect(isCheckPage('<html><head><title>Corned Beef Hash</title></head><body>Just a moment of prep.</body></html>')).toBe(false);
});

test('a snapshot with JSON-LD counts as a recipe', () => {
  const ld = `<script type="application/ld+json">${JSON.stringify({ '@type': 'Recipe', name: 'H', recipeIngredient: ['1 egg', '2 potatoes'], recipeInstructions: ['Fry.'] })}</script>`;
  expect(snapshotHasRecipe(`<html><head>${ld}</head></html>`)).toBe(true);
  expect(snapshotHasRecipe('<html><body>nothing</body></html>')).toBe(false);
});

test('the page scripts are expressions that parse, and carry the tag as data', () => {
  for (const js of [PAGE_STATE_JS, PAGE_SNAPSHOT_JS]) expect(() => new Function(`return ${js}`)).not.toThrow();
  const tag = 'a"b</script>';
  for (const js of [webViewWatchScript(tag), webViewFinalScript(tag)]) {
    expect(() => new Function(js)).not.toThrow();
    expect(js).toContain(JSON.stringify(tag));
  }
});

// ---- The hidden WebView hands nothing to the OS (react-native-webview's own handler) ----

const linking = vi.hoisted(() => ({ canOpenURL: vi.fn(async () => true), openURL: vi.fn(async () => true) }));
vi.mock('react-native', () => ({
  Linking: linking, View: 'View', ActivityIndicator: 'ActivityIndicator', Text: 'Text', Platform: { OS: 'ios' },
  StyleSheet: { create: <T,>(x: T) => x },
}));

test("the WebView's props let no page-chosen link reach Linking: the library's own handler, as 13.16.1 ships it", async () => {
  // createOnShouldStartLoadWithRequest checks originWhitelist BEFORE our
  // callback and hands anything that fails it to Linking.openURL. With
  // ['*'] everything reaches readerMayLoad, which refuses it.
  // A variable specifier keeps the library's .tsx out of this app's typecheck (it does not pass our tsconfig).
  const lib = 'react-native-webview/src/WebViewShared';
  type Handler = (e: { nativeEvent: { url: string; lockIdentifier: number } }) => void;
  const { createOnShouldStartLoadWithRequest } = (await import(/* @vite-ignore */ lib)) as {
    createOnShouldStartLoadWithRequest: (load: (go: boolean, url: string) => void, whitelist: readonly string[], cb?: (r: { url: string }) => boolean) => Handler;
  };
  expect(READER_WEBVIEW_PROPS.originWhitelist).toEqual(['*']);
  const decided: [boolean, string][] = [];
  const handler = createOnShouldStartLoadWithRequest((go: boolean, url: string) => decided.push([go, url]),
    READER_WEBVIEW_PROPS.originWhitelist, READER_WEBVIEW_PROPS.onShouldStartLoadWithRequest);
  for (const url of ['tel:1', 'itms-apps://apps.apple.com/app/id1', 'sms:1', 'mailto:a@example.com', 'intent://x#Intent;end', 'com.seancheren.mealmind:/signin', 'https://example.com/r']) {
    handler({ nativeEvent: { url, lockIdentifier: 1 } });
  }
  await new Promise((r) => setTimeout(r, 0));
  expect(linking.openURL).not.toHaveBeenCalled();
  expect(linking.canOpenURL).not.toHaveBeenCalled();
  expect(decided.filter(([go]) => go).map(([, u]) => u)).toEqual(['https://example.com/r']);

  // The bug this replaced: the http(s) whitelist sends tel: straight to the OS.
  createOnShouldStartLoadWithRequest(() => {}, ['http://*', 'https://*'], () => true)({ nativeEvent: { url: 'tel:1', lockIdentifier: 2 } });
  await new Promise((r) => setTimeout(r, 0));
  expect(linking.openURL).toHaveBeenCalledWith('tel:1');
});

test('the WebView stays private and silent', () => {
  expect(READER_WEBVIEW_PROPS).toMatchObject({
    incognito: true, sharedCookiesEnabled: false, thirdPartyCookiesEnabled: false, setSupportMultipleWindows: false,
    javaScriptCanOpenWindowsAutomatically: false, mediaPlaybackRequiresUserAction: true, allowFileAccess: false, geolocationEnabled: false,
  });
});

// ---- A Turnstile box on a recipe page's comment form is not a check page ----

const LD = `<script type="application/ld+json">${JSON.stringify({ '@type': 'Recipe', name: 'H', recipeIngredient: ['1 egg', '2 potatoes'], recipeInstructions: ['Fry.'] })}</script>`;
const TURNSTILE_RECIPE = `<html><head><title>Corned Beef Hash</title>${LD}<script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script></head>` +
  `<body><article>Recipe</article><form id="commentform"><div class="cf-turnstile" data-sitekey="x"></div><input type="hidden" name="cf-turnstile-response"></form></body></html>`;

test('a recipe page with a Turnstile comment form and the challenge-platform script is the answer, not a check page', () => {
  expect(isCheckPage(TURNSTILE_RECIPE)).toBe(false);
  expect(snapshotIsAnswer(TURNSTILE_RECIPE)).toBe(true);
  // A real interstitial still is one, by its title or its form.
  expect(isCheckPage('<html><head><title>Just a moment...</title></head><body><form id="challenge-form"></form></body></html>')).toBe(true);
  expect(isCheckPage('<html><head><title>x</title></head><body><div id="challenge-running"></div></body></html>')).toBe(true);
});

/**
 * A stand-in document for PAGE_STATE_JS (no DOM library is installed): enough
 * of querySelector/querySelectorAll for the selector forms the script uses —
 * #id, .class, [attr="v"], [attr*="v" i], tag[...], comma lists.
 */
type El = { tag: string; attrs: Record<string, string>; text?: string };
function stubDocument(els: El[], title: string, bodyText: string) {
  const one = (sel: string, e: El): boolean => {
    const m = /^([a-z]+)?(.*)$/i.exec(sel.trim())!;
    if (m[1] && m[1].toLowerCase() !== e.tag) return false;
    let rest = m[2]!;
    if (!rest) return !!m[1];
    for (const part of rest.match(/#[\w-]+|\.[\w-]+|\[[^\]]+\]/g) ?? []) {
      if (part[0] === '#') { if (e.attrs.id !== part.slice(1)) return false; continue; }
      if (part[0] === '.') { if (!(e.attrs.class ?? '').split(/\s+/).includes(part.slice(1))) return false; continue; }
      const a = /^\[([\w-]+)(\*?=)"([^"]*)"( i)?\]$/.exec(part)!;
      const v = e.attrs[a[1]!];
      if (v === undefined) return false;
      const [have, want] = a[4] ? [v.toLowerCase(), a[3]!.toLowerCase()] : [v, a[3]!];
      if (a[2] === '=' ? have !== want : !have.includes(want)) return false;
      rest = '';
    }
    return true;
  };
  const all = (sels: string) => els.filter((e) => sels.split(',').some((s) => one(s, e))).map((e) => ({ textContent: e.text ?? '' }));
  return { readyState: 'complete', title, body: { innerText: bodyText }, querySelectorAll: all, querySelector: (s: string) => all(s)[0] ?? null };
}
const pageState = (doc: ReturnType<typeof stubDocument>) => new Function('document', `return ${PAGE_STATE_JS}`)(doc) as string;

test('PAGE_STATE_JS: recipe markup wins over a Turnstile comment form; a real check page is still one', () => {
  const comment: El[] = [{ tag: 'div', attrs: { class: 'cf-turnstile' } }, { tag: 'input', attrs: { name: 'cf-turnstile-response', type: 'hidden' } }];
  const ld: El = { tag: 'script', attrs: { type: 'application/ld+json' }, text: JSON.stringify({ '@type': 'Recipe' }) };
  const long = 'Corned beef hash. '.repeat(100);
  expect(pageState(stubDocument([ld, ...comment], 'Corned Beef Hash', long))).toBe('recipe');
  expect(pageState(stubDocument([{ tag: 'div', attrs: { class: 'wprm-recipe-ingredients' } }, ...comment], 'Hash', long))).toBe('recipe');
  // A long page with a comment-form Turnstile and no recipe is a page, not a check.
  expect(pageState(stubDocument(comment, 'About us', long))).toBe('page');
  // The check pages themselves.
  expect(pageState(stubDocument([], 'Just a moment...', 'Checking your browser before accessing'))).toBe('challenge');
  expect(pageState(stubDocument([{ tag: 'form', attrs: { id: 'challenge-form' } }], 'x', long))).toBe('challenge');
  expect(pageState(stubDocument(comment, 'example.com', 'Verify you are human by completing the action below.'))).toBe('challenge');
  expect(pageState(stubDocument(comment, 'example.com', ''))).toBe('challenge');
  expect(pageState({ ...stubDocument([], '', ''), readyState: 'loading' })).toBe('loading');
});

// ---- The phone reader's job logic ----

function rig(timeoutMs = 25_000) {
  const shown: (ReaderJob | null)[] = [];
  const injected: string[] = [];
  const c = createPageReadController({ show: (j) => shown.push(j), inject: (js) => injected.push(js), timeoutMs });
  const post = (html: string, state = 'page') => c.message(JSON.stringify({ tag: (shown.at(-1) ?? shown.findLast((j) => j))!.tag, state, html }));
  return { c, shown, injected, post };
}
const PAGE_HTML = `<html><head><title>Hash</title>${LD}</head></html>`;
const CHECK_HTML = '<html><head><title>Just a moment...</title></head><body><form id="challenge-form"></form></body></html>';

test('reader: a check page is waited out and the page after it is the answer', async () => {
  const { c, shown, post } = rig();
  const p = c.read('https://example.com/r');
  expect(shown).toHaveLength(1);
  post(CHECK_HTML, 'final');
  expect(shown).toHaveLength(1); // still mounted, still waiting
  post(PAGE_HTML, 'recipe');
  await expect(p).resolves.toBe(PAGE_HTML);
  expect(shown.at(-1)).toBeNull();
});

test('reader: a recipe with a Turnstile box settles at once', async () => {
  const { c, post } = rig();
  const p = c.read('https://example.com/r');
  post(TURNSTILE_RECIPE, 'recipe');
  await expect(p).resolves.toBe(TURNSTILE_RECIPE);
});

test('reader: at the time limit it asks the page, then settles with what it has or names the check page', async () => {
  vi.useFakeTimers();
  try {
    const { c, injected, post, shown } = rig(1000);
    const p = c.read('https://example.com/r');
    const caught = p.catch((e: Error) => e.message);
    post(CHECK_HTML);
    await vi.advanceTimersByTimeAsync(1000);
    expect(injected).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1500);
    expect(await caught).toBe('that site wants a person to confirm in a browser first');
    expect(shown.at(-1)).toBeNull();

    const q = rig(1000);
    const silent = q.c.read('https://example.com/r').catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(2500);
    expect(await silent).toBe('that page took too long to open');
  } finally {
    vi.useRealTimers();
  }
});

test('reader: a second read cancels the first, and the first one’s timers leave the second alone', async () => {
  vi.useFakeTimers();
  try {
    const { c, shown, post } = rig(1000);
    const first = c.read('https://example.com/1').catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(500);
    const second = c.read('https://example.com/2');
    expect(await first).toBe('another page was opened');
    // The first is unmounted, the second mounted (one render: React batches the two).
    expect(shown.map((j) => j?.url ?? null)).toEqual(['https://example.com/1', null, 'https://example.com/2']);
    // Past the first read's limit: nothing unmounts the second's WebView.
    await vi.advanceTimersByTimeAsync(800);
    expect(shown.at(-1)?.url).toBe('https://example.com/2');
    post(PAGE_HTML, 'recipe');
    await expect(second).resolves.toBe(PAGE_HTML);
  } finally {
    vi.useRealTimers();
  }
});

test('reader: leaving the screen settles the read now; a WebView failure names itself', async () => {
  const { c } = rig();
  const p = c.read('https://example.com/r').catch((e: Error) => e.message);
  c.dispose();
  expect(await p).toBe('the page reader was closed');
  const f = c.read('https://example.com/r').catch((e: Error) => e.message);
  c.fail('that page did not open');
  expect(await f).toBe('that page did not open');
  c.message('{"tag":"stale","state":"recipe","html":"x"}'); // after the read: ignored, no throw
});

// ---- MindSuite Desktop's reader, through the MealMind view's bridge ----

test('outside MindSuite there is no desktop reader; inside, it hands over the shared scripts and judges the answer', async () => {
  const { desktopPageReader, PAGE_STATE_JS, PAGE_SNAPSHOT_JS, READER_TIMEOUT_MS, PAGE_SETTLE_MS } = await import('../src/pagereader');
  expect(desktopPageReader({})).toBeUndefined();
  expect(desktopPageReader({ mindsuiteDesktop: { readPage: 'no' } })).toBeUndefined();
  expect(desktopPageReader(null)).toBeUndefined();
  const recipe = '<script type="application/ld+json">{"@type":"Recipe","name":"Hash","recipeIngredient":["1 onion"],"recipeInstructions":["Fry."]}</script><div class="cf-turnstile"></div>';
  const calls: unknown[][] = [];
  const read = desktopPageReader({ mindsuiteDesktop: { readPage: async (...a: unknown[]) => { calls.push(a); return recipe; } } })!;
  expect(await read('https://example.com/r')).toBe(recipe);
  expect(calls[0]).toEqual(['https://example.com/r', { stateJs: PAGE_STATE_JS, snapshotJs: PAGE_SNAPSHOT_JS, timeoutMs: READER_TIMEOUT_MS, settleMs: PAGE_SETTLE_MS }]);
  const check = desktopPageReader({ mindsuiteDesktop: { readPage: async () => '<title>Just a moment...</title>' } })!;
  await expect(check('https://example.com/r')).rejects.toThrow('wants a person to confirm');
  const failing = desktopPageReader({ mindsuiteDesktop: { readPage: async () => { throw new Error("Error invoking remote method 'mealmind:read-page': Error: that page did not open"); } } })!;
  await expect(failing('https://example.com/r')).rejects.toThrow(/^that page did not open$/);
  const odd = desktopPageReader({ mindsuiteDesktop: { readPage: async () => 42 } })!;
  await expect(odd('https://example.com/r')).rejects.toThrow('that page did not open');
});

test('cancel ends a desktop read in progress, and only one: nothing running, nothing cancelled', async () => {
  const { desktopPageReader } = await import('../src/pagereader');
  let cancels = 0;
  let finish: (v: unknown) => void = () => {};
  const read = desktopPageReader({ mindsuiteDesktop: {
    readPage: () => new Promise((resolve) => { finish = resolve; }),
    cancelRead: async () => { cancels++; finish(null); },
  } })!;
  read.cancel();
  expect(cancels).toBe(0);
  const pending = read('https://example.com/r');
  read.cancel();
  expect(cancels).toBe(1);
  await expect(pending).rejects.toThrow('that page did not open');
  read.cancel();
  expect(cancels).toBe(1);
  // A MindSuite without cancelRead: cancel does nothing, and throws nothing.
  const old = desktopPageReader({ mindsuiteDesktop: { readPage: async () => '' } })!;
  expect(() => old.cancel()).not.toThrow();
});
