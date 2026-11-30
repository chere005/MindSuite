/**
 * Import a recipe from a link: which reader tries, in what order.
 *
 * The survey of 75 real recipe links (docs/RECIPE-URLS.md, 2026-11-29) found
 * the server's fetch, from a datacenter address, read 48 of them. The rest
 * were refused before any page arrived: People Inc's sites (allrecipes,
 * seriouseats, simplyrecipes, eatingwell…) answer every server 402, and
 * Cloudflare challenges several blogs. The SAME links fetched from the
 * reader's own device — URLSession, which is what fetch() is in the iOS
 * app — came back as the page the reader sees, 69 of 75. So:
 *
 *   1. the server, when signed in: fastest, and the only route on the web
 *      build, where the browser's CORS rule forbids reading another site;
 *   2. the device itself, on iOS and Android: an ordinary request from the
 *      reader's own phone, saying it is MealMind — no disguise, no proxy;
 *   3. the in-app browser (components/PageReader.tsx, pagereader.ts): a
 *      hidden, private WebView on the phone or window in MindSuite Desktop,
 *      for the pages only a browser is served — a check page that clears
 *      itself, a recipe built by JavaScript. Slowest, so last;
 *   4. the Internet Archive's copy, through the server (recipe_archive, the
 *      owner's yes of 2026-11-29): asked for ONLY when every reader above has
 *      failed to find a recipe, so a link goes to archive.org only when
 *      nothing else worked. The person is told the recipe came from the
 *      archive's copy and that copy's date, since it may be older than the
 *      page. Signed in only, on every build (the web build included);
 *   5. none of them: the editor opens Paste text, which reads the recipe the
 *      person copied with the same reader the photo import uses.
 *
 * Kept free of React so the order can be tested without rendering a screen.
 */
import { recipeFromHtml, type RecipeParts } from '@calmind/core';

export type LinkReader = (url: string) => Promise<string>;

/** The Internet Archive's copy of a page: its markup and the day it was saved (YYYY-MM-DD). */
export type ArchiveReader = (url: string) => Promise<{ html: string; date: string }>;

export type LinkVia = 'server' | 'device' | 'browser' | 'archive';

export type LinkResult =
  | { ok: true; parts: RecipeParts; via: LinkVia; archivedDate?: string }
  | { ok: false; why: string };

/** http(s) only, and a host: what either reader may be pointed at. */
export function linkUrl(raw: string): string | null {
  const t = raw.trim();
  if (!/^https?:\/\/[^\s/]+/i.test(t)) return null;
  try {
    const u = new URL(t);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

const NO_RECIPE = 'No recipe found on that page.';

export async function importFromLink(
  raw: string,
  readers: { server?: LinkReader; device?: LinkReader; browser?: LinkReader; archive?: ArchiveReader },
  onTry?: (via: LinkVia) => void,
): Promise<LinkResult> {
  const url = linkUrl(raw);
  if (!url) return { ok: false, why: 'That does not look like a web link.' };
  const reasons: string[] = [];
  for (const via of ['server', 'device', 'browser'] as const) {
    const read = readers[via];
    if (!read) continue;
    onTry?.(via);
    try {
      const parts = recipeFromHtml(await read(url));
      if (parts) return { ok: true, parts, via };
      reasons.push(NO_RECIPE);
    } catch (err) {
      reasons.push(err instanceof Error && err.message ? err.message : 'could not read that page');
    }
  }
  if (reasons.length === 0) return { ok: false, why: 'Sign in to import from a link.' };
  // The last reader's reason is the one that decided: a server refusal the
  // device then got past is not the story, and "no recipe" from the device
  // after a server 402 means the page itself has none.
  const why = reasons[reasons.length - 1]!;
  // Last of all, and only now that every reader has failed: the Internet
  // Archive's copy. Its failure is not the story either (most pages it has no
  // copy of are pages that are simply not there), so the live readers' reason
  // stays the one the person sees.
  if (readers.archive) {
    onTry?.('archive');
    try {
      const { html, date } = await readers.archive(url);
      const parts = recipeFromHtml(html);
      if (parts) return { ok: true, parts, via: 'archive', archivedDate: date };
    } catch {
      /* no copy, or none that reads: the live reason below */
    }
  }
  return { ok: false, why: why === NO_RECIPE ? why : `Could not read that page: ${why}` };
}

/** What the editor says after an import from the Internet Archive's copy (date: YYYY-MM-DD, or unknown). */
export function archiveNote(date?: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date ?? '');
  const when = m
    ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })
    : null;
  return `The page itself could not be read, so this recipe came from the Internet Archive's copy${when ? ` saved ${when}` : ''}. It may be older than the page.`;
}

/** The largest page the device reader keeps; recipe pages measured run 0.1 to 4.3 MB. */
export const DEVICE_MAX_CHARS = 8 * 1024 * 1024;

/** What the device reader takes as a page: HTML, or text (some sites label HTML text/plain). A missing type is let through. */
const PAGE_TYPE = /^\s*(text\/html|application\/xhtml\+xml|text\/plain)\s*(;|$)/i;

/**
 * Fetch a page from this device. fetch() on iOS and Android is the platform's
 * own HTTP client (NSURLSession, OkHttp), not a browser: no CORS, and it
 * sends the app's ordinary User-Agent. Bounded in time like the server's.
 *
 * Bounded in size BEFORE the body is read, too: React Native's fetch has no
 * streaming body, so res.text() buffers the whole answer into JavaScript
 * memory. A link to a video or a disk image is refused on its headers — a
 * Content-Type that is not a page, or a Content-Length over the cap — rather
 * than downloaded for 20 s and then thrown away. (A body with neither header
 * is still read, and still refused after if it is over the cap.)
 *
 * credentials: 'omit': React Native's fetch sends and keeps cookies by default
 * (withCredentials), so every recipe site's cookies would sit in the app's jar
 * and go back on the next read. This reader keeps none.
 */
export function deviceReader(fetchImpl: typeof fetch = fetch, ms = 20_000): LinkReader {
  return async (url) => {
    const ctl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, ms);
    try {
      const res = await fetchImpl(url, {
        headers: { Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8' },
        credentials: 'omit',
        signal: ctl.signal,
      });
      if (!res.ok) throw new Error(`that site answered ${res.status}`);
      const type = res.headers.get('content-type');
      if (type && !PAGE_TYPE.test(type)) {
        ctl.abort();
        throw new Error('that link is not a web page');
      }
      const length = Number(res.headers.get('content-length') ?? '');
      if (Number.isFinite(length) && length > DEVICE_MAX_CHARS) {
        ctl.abort();
        throw new Error('that page is too large to read');
      }
      const text = await res.text();
      if (text.length > DEVICE_MAX_CHARS) throw new Error('that page is too large to read');
      return text;
    } catch (err) {
      if (timedOut) throw new Error('that page took too long to answer');
      throw err;
    } finally {
      clearTimeout(timer);
    }
  };
}
