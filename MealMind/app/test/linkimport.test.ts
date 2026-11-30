import { expect, test, vi } from 'vitest';
import { archiveNote, deviceReader, importFromLink, linkUrl } from '../src/linkimport';

const PAGE = `<html><head><script type="application/ld+json">${JSON.stringify({
  '@type': 'Recipe', name: 'Hash', recipeIngredient: ['2 cups potatoes', '1 onion'], recipeInstructions: ['Fry it all.'],
})}</script></head></html>`;
// What allrecipes.com hands every server since 2026 (People Inc's bot wall), in shape.
const refuse = async () => { throw new Error('that site blocks servers like this one (402)'); };

test('the server reads first, and its recipe is used as it stands', async () => {
  const device = vi.fn(async () => PAGE);
  const r = await importFromLink('https://example.com/hash', { server: async () => PAGE, device });
  expect(r).toMatchObject({ ok: true, via: 'server', parts: { title: 'Hash', ingredients: ['2 cups potatoes', '1 onion'] } });
  expect(device).not.toHaveBeenCalled();
});

test('a server refusal falls through to the device, which the site serves', async () => {
  const r = await importFromLink('https://www.allrecipes.com/recipe/33129/corned-beef-hash/', { server: refuse, device: async () => PAGE });
  expect(r).toMatchObject({ ok: true, via: 'device', parts: { steps: ['Fry it all.'] } });
});

test('a server page with no recipe in it also tries the device (a challenge page is HTML too)', async () => {
  const r = await importFromLink('https://example.com/x', { server: async () => '<html>Just a moment…</html>', device: async () => PAGE });
  expect(r).toMatchObject({ ok: true, via: 'device' });
});

test('signed out on a phone, the device alone reads it', async () => {
  const r = await importFromLink('https://example.com/x', { device: async () => PAGE });
  expect(r).toMatchObject({ ok: true, via: 'device' });
});

test('when every reader fails it says why, the LAST reader\'s reason', async () => {
  expect(await importFromLink('https://example.com/x', { server: refuse })).toEqual({ ok: false, why: 'Could not read that page: that site blocks servers like this one (402)' });
  expect(await importFromLink('https://example.com/x', { server: refuse, device: async () => '<html>prose</html>' })).toEqual({ ok: false, why: 'No recipe found on that page.' });
  expect(await importFromLink('https://example.com/x', {})).toEqual({ ok: false, why: 'Sign in to import from a link.' });
});

test('only http(s) links reach a reader', async () => {
  const server = vi.fn(async () => PAGE);
  for (const bad of ['file:///etc/passwd', 'javascript:alert(1)', 'allrecipes.com/recipe/1', '']) {
    expect((await importFromLink(bad, { server })).ok).toBe(false);
  }
  expect(server).not.toHaveBeenCalled();
  expect(linkUrl('https:///nohost')).toBeNull();
  expect(linkUrl(' https://example.com/hash ')).toBe('https://example.com/hash');
});

test('the device reader names a refusal and a timeout, and asks for HTML', async () => {
  const seen: RequestInit[] = [];
  const ok = deviceReader(async (_u, init) => { seen.push(init!); return new Response(PAGE, { status: 200 }); });
  expect(await ok('https://example.com/')).toBe(PAGE);
  expect((seen[0]!.headers as Record<string, string>).Accept).toMatch(/^text\/html/);

  const no = deviceReader(async () => new Response('denied', { status: 403 }));
  await expect(no('https://example.com/')).rejects.toThrow('that site answered 403');

  vi.useFakeTimers();
  try {
    const slow = deviceReader((_u, init) => new Promise((_, reject) => init!.signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))), 1000);
    const p = slow('https://example.com/');
    const caught = p.catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(1001);
    expect(await caught).toBe('that page took too long to answer');
  } finally {
    vi.useRealTimers();
  }
});

test('the device reader refuses a non-page or an over-cap body on its headers, without reading it', async () => {
  const text = vi.fn(async () => PAGE);
  const answer = (headers: Record<string, string>) => async () => ({ ok: true, status: 200, headers: new Headers(headers), text }) as unknown as Response;
  await expect(deviceReader(answer({ 'content-type': 'text/html', 'content-length': '999999999' }))('https://example.com/'))
    .rejects.toThrow('that page is too large to read');
  await expect(deviceReader(answer({ 'content-type': 'video/mp4' }))('https://example.com/v.mp4')).rejects.toThrow('that link is not a web page');
  await expect(deviceReader(answer({ 'content-type': 'application/octet-stream', 'content-length': '10' }))('https://example.com/x.iso'))
    .rejects.toThrow('that link is not a web page');
  expect(text).not.toHaveBeenCalled();
  // A page says so in any of its usual ways, or not at all.
  for (const t of ['text/html; charset=utf-8', 'application/xhtml+xml', 'text/plain', 'TEXT/HTML']) {
    expect(await deviceReader(answer({ 'content-type': t }))('https://example.com/')).toBe(PAGE);
  }
  expect(await deviceReader(answer({}))('https://example.com/')).toBe(PAGE);
});

test('the device reader sends and keeps no cookies', async () => {
  const seen: RequestInit[] = [];
  await deviceReader(async (_u, init) => { seen.push(init!); return new Response(PAGE, { status: 200 }); })('https://example.com/');
  expect(seen[0]!.credentials).toBe('omit');
});

test('the in-app browser reads last, after the server and the device both fail', async () => {
  const tried: string[] = [];
  const r = await importFromLink('https://food52.com/recipes/1', {
    server: async () => { throw new Error('that site is limiting requests (429)'); },
    device: async () => { throw new Error('that site answered 429'); },
    browser: async () => PAGE,
  }, (via) => tried.push(via));
  expect(r).toMatchObject({ ok: true, via: 'browser', parts: { title: 'Hash' } });
  expect(tried).toEqual(['server', 'device', 'browser']);
});

test('the browser is not opened when the device already read the recipe', async () => {
  const browser = vi.fn(async () => PAGE);
  const r = await importFromLink('https://example.com/x', { server: refuse, device: async () => PAGE, browser });
  expect(r).toMatchObject({ ok: true, via: 'device' });
  expect(browser).not.toHaveBeenCalled();
});

test("the browser's reason is the one reported when it fails last", async () => {
  const r = await importFromLink('https://example.com/x', {
    server: refuse, browser: async () => { throw new Error('that site wants a person to confirm in a browser first'); },
  });
  expect(r).toEqual({ ok: false, why: 'Could not read that page: that site wants a person to confirm in a browser first' });
});

// ---- The Internet Archive, last of all (owner's yes, 2026-11-29) ----

test('the archive is asked ONLY after every reader failed to find a recipe, and its date comes back', async () => {
  const order: string[] = [];
  const archive = vi.fn(async () => ({ html: PAGE, date: '2023-12-01' }));
  const r = await importFromLink('https://example.com/gone', {
    server: async () => { order.push('server'); throw new Error('there is nothing at that address (404)'); },
    device: async () => { order.push('device'); return '<html>prose</html>'; },
    browser: async () => { order.push('browser'); throw new Error('that site wants a person to confirm in a browser first'); },
    archive,
  }, (via) => order.push(`try:${via}`));
  expect(r).toMatchObject({ ok: true, via: 'archive', archivedDate: '2023-12-01', parts: { title: 'Hash' } });
  expect(order).toEqual(['try:server', 'server', 'try:device', 'device', 'try:browser', 'browser', 'try:archive']);
  expect(archive).toHaveBeenCalledWith('https://example.com/gone');
});

test('a link any reader can read never goes to the archive', async () => {
  const archive = vi.fn(async () => ({ html: PAGE, date: '2023-12-01' }));
  expect(await importFromLink('https://example.com/x', { server: async () => PAGE, archive })).toMatchObject({ via: 'server' });
  expect(await importFromLink('https://example.com/x', { server: refuse, device: async () => PAGE, archive })).toMatchObject({ via: 'device' });
  expect(await importFromLink('https://example.com/x', { server: refuse, browser: async () => PAGE, archive })).toMatchObject({ via: 'browser' });
  expect(archive).not.toHaveBeenCalled();
  // Nor does a link no reader may take.
  expect((await importFromLink('file:///etc/passwd', { server: refuse, archive })).ok).toBe(false);
  expect(archive).not.toHaveBeenCalled();
});

test('no archived copy, or one with no recipe, leaves the live reason as the answer', async () => {
  const none = async () => { throw new Error('the Internet Archive has no copy of that page'); };
  expect(await importFromLink('https://example.com/x', { server: refuse, archive: none }))
    .toEqual({ ok: false, why: 'Could not read that page: that site blocks servers like this one (402)' });
  expect(await importFromLink('https://example.com/x', { server: async () => '<html>prose</html>', archive: async () => ({ html: '<html>also prose</html>', date: '2020-01-01' }) }))
    .toEqual({ ok: false, why: 'No recipe found on that page.' });
});

test('the archive note says where the recipe came from and when, and that it may be older', () => {
  const n = archiveNote('2023-12-01');
  expect(n).toMatch(/Internet Archive's copy saved .*2023/);
  expect(n).toMatch(/may be older than the page/);
  expect(archiveNote('')).toBe("The page itself could not be read, so this recipe came from the Internet Archive's copy. It may be older than the page.");
  expect(archiveNote('2023-13-99x')).not.toMatch(/saved/);
});
