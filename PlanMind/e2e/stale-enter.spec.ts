import { expect, test, type Page, type Route } from '@playwright/test';
import { apiLogin, farDate, login, resetPrefs, unique, type Api } from './helpers';
import { OWNER, PARTNER, OWNER_NAME } from './people';

// Enter and a save refused as stale, everywhere an item is edited where it stands. The refusal is on the page a moment before the version that
// caused it has been read: an Enter in that moment saves over it once it is known, and is never lost. An Enter pressed (or still held down) from
// before the refusal was on the page never writes over the other person's version. WebKit too: this file is in the webkit project.
const REFUSED = /changed on another device|Refresh to see the latest/;
type Kind = {
  name: string;
  /** Makes the item, opens its editor and says where the row or the shell says the refusal, and how to change and read the item from outside. */
  open(page: Page, owner: Api): Promise<{ said: string; theirs(api: Api): Promise<unknown>; stored(api: Api): Promise<string | undefined>; remove(api: Api): Promise<void> }>;
};
const post = async (api: Api, data: Record<string, unknown>) => { const reply = await api.post(data); expect(reply.status(), await reply.text()).toBe(200); };
/** An item of a day or a week: its record, opened by the button `button`. */
const item = (name: string, kind: 'todo' | 'priority' | 'event', n: number, { scope, ...over }: Record<string, unknown>, words: 'title' | 'text', look: { button(t: string): string; said: string; week?: true }): Kind => ({
  name,
  async open(page, owner) {
    const text = unique('St'), id = crypto.randomUUID(), date = farDate(n);
    const record = { kind, date, owners: [OWNER], ...over };
    await post(owner, { action: 'add', id, ...record, ...(scope ? { scope } : {}), [words]: text });
    await login(page);
    if (look.week) { await page.getByRole('button', { name: 'Week', exact: true }).click(); }
    await page.locator('#jump-date').fill(date);
    await page.getByRole('button', { name: look.button(text), exact: true }).click();
    const find = async (api: Api) => { const s = await api.snapshot(); return [...s.tasks, ...s.priorities, ...s.events].find((i: { id: string }) => i.id === id); };
    return {
      said: look.said,
      theirs: api => post(api, { action: 'edit', id, revision: 1, ...record, [words]: 'Theirs' }),
      stored: async api => (await find(api))?.[words],
      remove: async api => { const i = await find(api); if (i) { await post(api, { action: 'delete', id, revision: i.revision, confirm: true }); } },
    };
  },
});
/** The field of the one open editor: not by its name, which follows the stored words. */
const FIELD = 'input[data-ip=text], input[data-field=edit]';
const ROW = '[data-editing] .ip-error';
const KINDS: Kind[] = [
  item('a to-do of the Day', 'todo', 820, { scope: 'day' }, 'title', { button: t => `Edit ${t}`, said: ROW }),
  item('a priority', 'priority', 821, { slots: { [OWNER]: 1 } }, 'text', { button: t => `Priority 1: ${t}, ${OWNER_NAME}`, said: ROW }),
  item('a to-do of the Week', 'todo', 827, { scope: 'week' }, 'title', { button: t => `Edit ${t}`, said: ROW, week: true }),
  // An entry's block has no room for words: the shell's banner says it, with what Enter would do.
  item('a schedule entry', 'event', 822, { start: 540, length: 60 }, 'text', { button: t => `${t}, 9a to 10a, ${OWNER_NAME}`, said: '#error-message' }),
  {
    name: 'a list',
    async open(page, owner) {
      const id = crypto.randomUUID(), name = unique('St');
      await post(owner, { action: 'saveList', id, name, color: 'blue', revision: 0 });
      const find = async (api: Api) => (await api.snapshot()).lists.find((l: { id: string }) => l.id === id);
      const { revision } = await find(owner);
      await login(page);
      await page.locator('#picker-button').click();
      await page.getByRole('button', { name: 'Manage lists…', exact: true }).click();
      await page.getByRole('button', { name: `Edit ${name}`, exact: true }).click();
      return {
        said: '.manager-row-message',
        theirs: api => post(api, { action: 'saveList', id, name: 'Theirs', color: 'blue', revision }),
        stored: async api => (await find(api))?.name,
        remove: async api => { const l = await find(api); if (l) { await post(api, { action: 'deleteList', id, revision: l.revision, confirm: true }); } },
      };
    },
  },
  {
    name: 'a chore of the rhythm',
    async open(page, owner) {
      const id = crypto.randomUUID(), title = unique('St'), rule = { action: 'saveChore', id, owners: [OWNER], cadence: { kind: 'daily' } };
      await post(owner, { ...rule, title, revision: 0 });
      const find = async (api: Api) => (await api.snapshot()).chores.find((c: { id: string }) => c.id === id);
      const { revision } = await find(owner);
      await login(page);
      await page.locator('#picker-button').click();
      await page.getByRole('button', { name: 'The rhythm…', exact: true }).click();
      await page.getByRole('button', { name: `Edit ${title}`, exact: true }).click();
      return {
        said: '.manager-row-message',
        theirs: api => post(api, { ...rule, title: 'Theirs', revision }),
        stored: async api => (await find(api))?.title,
        remove: async api => { const c = await find(api); if (c) { await post(api, { action: 'deleteChore', id, revision: c.revision, confirm: true }); } },
      };
    },
  },
];

/** Holds the page's writes or its polls until they are let go, and keeps the status of every write's answer. */
async function gate(page: Page) {
  const held: Record<'GET' | 'POST', (() => void)[] | null> = { GET: null, POST: null };
  const answers: number[] = [];
  await page.route(url => url.pathname.endsWith('/api.php') && !url.search.includes('calmind'), async (route: Route) => {
    const request = route.request(), method = request.method() as 'GET' | 'POST';
    if (method === 'POST' && request.postDataJSON().action === 'savePrefs') { return route.continue(); }
    const line = held[method];
    if (line) { await new Promise<void>(go => line.push(go)); }
    const response = await route.fetch();
    if (method === 'POST') { answers.push(response.status()); }
    return route.fulfill({ response });
  });
  return {
    answers,
    hold: (method: 'GET' | 'POST') => { held[method] = []; },
    waiting: (method: 'GET' | 'POST') => held[method]?.length ?? 0,
    free: (method: 'GET' | 'POST') => { const line = held[method] ?? []; held[method] = null; line.forEach(go => go()); },
  };
}

test.afterEach(async ({ baseURL }) => { await resetPrefs(baseURL!); });

for (const kind of KINDS) {
  test.describe(kind.name, () => {
    test('Enter as soon as the refusal is on the page saves over the newer version, though that version is still being read', async ({ page, baseURL }) => {
      const owner = await apiLogin(baseURL!, OWNER), partner = await apiLogin(baseURL!, PARTNER);
      const row = await kind.open(page, owner);
      try {
        const net = await gate(page), input = page.locator(FIELD);
        await input.fill('Mine');
        await row.theirs(partner);
        net.hold('GET');
        await input.press('Enter');
        await expect(page.locator(row.said)).toContainText(REFUSED);
        await expect(page.locator(row.said)).toContainText('Enter saves yours over it');
        await expect.poll(() => net.waiting('GET')).toBeGreaterThan(0);
        await input.press('Enter');
        net.free('GET');
        await expect(input).toHaveCount(0);
        expect(await row.stored(owner)).toBe('Mine');
        // One write refused, one taken: the second waited to know the version it goes over.
        expect(net.answers).toEqual([409, 200]);
      } finally { await page.unrouteAll({ behavior: 'ignoreErrors' }); await row.remove(owner); await owner.dispose(); await partner.dispose(); }
    });

    test('Enter before the refusal is on the page, while the save is out or just answered, leaves the newer version alone', async ({ page, baseURL }) => {
      // The last of the early presses comes after the answer has been read and before the page has drawn it.
      await page.addInitScript(() => {
        const json = Response.prototype.json;
        let once = true;
        Response.prototype.json = async function (this: Response) {
          const body = await json.call(this);
          if (this.status === 409 && once) {
            once = false;
            const { port1, port2 } = new MessageChannel();
            port1.onmessage = () => {
              const field = document.activeElement!;
              (window as unknown as { early: object }).early = { tag: field.tagName, shown: [...document.querySelectorAll('.ip-error, .manager-row-message, #error-message')].some(e => e.textContent!.includes('Enter saves yours')) };
              field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
            };
            port2.postMessage(0);
          }
          return body;
        };
      });
      const owner = await apiLogin(baseURL!, OWNER), partner = await apiLogin(baseURL!, PARTNER);
      const row = await kind.open(page, owner);
      try {
        const net = await gate(page), input = page.locator(FIELD);
        await input.fill('Mine');
        await row.theirs(partner);
        net.hold('POST');
        await input.press('Enter');
        await expect.poll(() => net.waiting('POST')).toBe(1);
        await input.press('Enter');
        await input.press('Enter');
        net.free('POST');
        await expect(page.locator(row.said)).toContainText('Enter saves yours over it');
        expect(await page.evaluate(() => (window as unknown as { early: object }).early)).toEqual({ tag: 'INPUT', shown: false });
        await page.waitForTimeout(500);
        expect(await row.stored(owner)).toBe('Theirs');
        expect(net.answers.filter(status => status !== 409)).toEqual([]);
        await expect(input).toHaveValue('Mine');
        // Told now: the next Enter goes over it.
        await input.press('Enter');
        await expect(input).toHaveCount(0);
        expect(await row.stored(owner)).toBe('Mine');
      } finally { await page.unrouteAll({ behavior: 'ignoreErrors' }); await row.remove(owner); await owner.dispose(); await partner.dispose(); }
    });

    test('an Enter held down through the refusal is still the first press: it does not save over the newer version', async ({ page, baseURL }) => {
      const owner = await apiLogin(baseURL!, OWNER), partner = await apiLogin(baseURL!, PARTNER);
      const row = await kind.open(page, owner);
      try {
        const input = page.locator(FIELD);
        await input.fill('Mine');
        await row.theirs(partner);
        await page.keyboard.down('Enter');
        await expect(page.locator(row.said)).toContainText('Enter saves yours over it');
        for (let i = 0; i < 10; i++) { await page.keyboard.down('Enter'); await page.waitForTimeout(30); }
        await page.keyboard.up('Enter');
        await expect(input).toHaveValue('Mine');
        expect(await row.stored(owner)).toBe('Theirs');
        await input.press('Enter');
        await expect(input).toHaveCount(0);
        expect(await row.stored(owner)).toBe('Mine');
      } finally { await row.remove(owner); await owner.dispose(); await partner.dispose(); }
    });
  });
}
