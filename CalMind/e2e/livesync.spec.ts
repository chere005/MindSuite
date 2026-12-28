import { expect, test, type APIRequestContext, type Page, type Locator } from '@playwright/test';
import { bearer, enroll } from './account';
import { API, BASE } from './port';
import { inQuiet } from './quiet';

/**
 * Another device's change reaches an OPEN surface on its own, with no reload (the owner, 2026-12-18: "calmind hasn't
 * been updating quickly ... make sure things are auto updating and quickly").
 *
 * The writer is another client of the same account writing through the sync API, exactly as MindSuite Desktop's CalMind
 * pane, the phone or the CalMind desktop app does. The reader is this web build, which is also what the CalMind desktop
 * app and the MindSuite Desktop pane run, and what the MindSuite web shell frames. Each case logs its measured latency.
 *
 * Before core's freshness loop (freshness.ts) the reader polled every 30 s and woke early only on visibilitychange, so
 * every number below was up to 30 s, and the framed pane shown again waited the same. twodevice/seconddevice converge
 * by reload and zombiesheet waited out the 30 s poll: nothing held live freshness until this.
 *
 * CALMIND_LIVESYNC_MEASURE=1 only measures (45 s bounds, no "not yet" checks), to record a build from before the loop.
 */
const MEASURE = process.env.CALMIND_LIVESYNC_MEASURE === '1';
const bound = (ms: number) => (MEASURE ? 45_000 : ms);

/** document.hasFocus and visibilityState the spec can set, in every frame: headless windows do not say either reliably. */
const PRESENCE = () => {
  const w = window as unknown as { __e2eFocus?: boolean; __e2eVisible?: boolean };
  const realFocus = Document.prototype.hasFocus;
  Document.prototype.hasFocus = function () { return w.__e2eFocus === undefined ? realFocus.call(this) : w.__e2eFocus; };
  Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => (w.__e2eVisible === false ? 'hidden' : 'visible') });
  Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => w.__e2eVisible === false });
};

async function setPresence(page: Page, p: { focus?: boolean; visible?: boolean }) {
  await page.evaluate((p) => {
    const w = window as unknown as { __e2eFocus?: boolean; __e2eVisible?: boolean };
    if (p.focus !== undefined) w.__e2eFocus = p.focus;
    if (p.visible !== undefined) {
      w.__e2eVisible = p.visible;
      document.dispatchEvent(new Event('visibilitychange'));
    }
  }, p);
}

type Rec = { id: string; type: string; updated: number; deleted?: boolean; payload: Record<string, unknown> };

/** The other client: a bearer session that syncs like any device, writing one reminder into the account's General section. */
async function otherDevice(request: APIRequestContext, user: string) {
  const token = await bearer(request, user);
  const call = async (body: Record<string, unknown>) => {
    const res = await request.post(API, { data: body, headers: { Authorization: `Bearer ${token}` } });
    expect(res.status(), JSON.stringify(body).slice(0, 80)).toBe(200);
    return res.json() as Promise<{ cursor: number; changes: Rec[] }>;
  };
  // The reader's own first reminder says where General is (starter sections are seeded per device and reach the server
  // with the first edit).
  let all!: { cursor: number; changes: Rec[] };
  let anchor: Rec | undefined;
  await expect.poll(async () => {
    all = await call({ action: 'sync', cursor: 0, changes: [] });
    anchor = all.changes.find((r) => r.type === 'reminder' && !r.deleted && r.payload.text === 'anchor');
    return anchor !== undefined;
  }, { message: 'the reader\'s anchor reached the server', timeout: 20_000 }).toBe(true);
  const general = { id: anchor!.payload.sectionId as string, payload: { folderId: anchor!.payload.folderId } };
  let n = 0;
  return {
    async add(text: string): Promise<number> {
      const rec: Rec = {
        id: `live${Date.now()}${n++}`, type: 'reminder', updated: Date.now(),
        payload: { text, due: null, time: null, done: false, repeat: null, folderId: general!.payload.folderId,
          sectionId: general!.id, indent: 0, ord: `z${n}` },
      };
      await call({ action: 'sync', cursor: all.cursor, changes: [rec] });
      return Date.now();
    },
  };
}

type Writer = Awaited<ReturnType<typeof otherDevice>>;

/** How long until `row` is in the reader's DOM (drawn), from `since`. */
async function arrival(row: Locator, since: number, within: number): Promise<number> {
  await expect(row).toHaveCount(1, { timeout: within });
  return Date.now() - since;
}

async function reader(page: Page, user: string) {
  await page.addInitScript(PRESENCE);
  await enroll(page, user);
  await page.getByTestId('tab-reminders').click();
  await expect(page.getByTestId('secadd-General').first()).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('secadd-General').first().click();
  await page.getByTestId('rem-add-field').fill('anchor');
  await page.getByTestId('rem-add-field').press('Enter');
  await page.keyboard.press('Escape');
}

const rowIn = (root: Page | ReturnType<Page['frameLocator']>, text: string) => root.getByTestId('rem-row').filter({ hasText: text });

test.describe.configure({ mode: 'serial' });

test('focused, unfocused, hidden then shown: another device\'s write arrives with no reload', async ({ page }) => {
  test.setTimeout(MEASURE ? 240_000 : 120_000);
  const user = `ls${Date.now()}`.toLowerCase();
  await reader(page, user);
  const other = await otherDevice(page.request, user);
  let round = 0;
  await inQuiet((judged) => cadences(page, other, judged, ++round));
});

/** Every presence in turn; `round` keeps the rows of a second run apart from the first's. */
async function cadences(page: Page, other: Writer, judged: boolean, round: number) {
  const add = (text: string) => other.add(`${text} ${round}`), row = (text: string) => rowIn(page, `${text} ${round}`);
  const within = (ms: number) => (judged ? bound(ms) : 45_000);
  const report: string[] = [];

  // Focused (the window someone is looking at): one probe interval (4 s) plus the sync.
  await setPresence(page, { focus: true, visible: true });
  await page.waitForTimeout(1_000);
  let t = await add('while focused');
  const focused = await arrival(row('while focused'), t, within(6_000));
  report.push(`focused ${focused} ms`);

  // Visible, not focused (beside the window in use): the 15 s cadence.
  await setPresence(page, { focus: false });
  await page.waitForTimeout(1_000);
  t = await add('while unfocused');
  const unfocused = await arrival(row('while unfocused'), t, within(17_000));
  report.push(`visible, unfocused ${unfocused} ms`);

  // Hidden (another tab, minimised): nothing for a while, then shown is one round trip.
  await setPresence(page, { visible: false });
  await page.waitForTimeout(1_000);
  t = await add('while hidden');
  await page.waitForTimeout(3_000);
  if (!MEASURE) await expect(row('while hidden'), 'a hidden page does not chase every write').toHaveCount(0);
  t = Date.now();
  await setPresence(page, { visible: true, focus: true });
  const shown = await arrival(row('while hidden'), t, within(3_000));
  report.push(`hidden then shown ${shown} ms after showing`);

  // Focus without any visibility change (another window was in front): the focus event probes at once.
  await setPresence(page, { focus: false });
  await page.waitForTimeout(1_000);
  t = await add('refocused');
  await page.waitForTimeout(1_500);
  t = Date.now();
  await page.evaluate(() => { (window as unknown as { __e2eFocus?: boolean }).__e2eFocus = true; window.dispatchEvent(new Event('focus')); });
  const refocus = await arrival(row('refocused'), t, within(3_000));
  report.push(`refocused ${refocus} ms after focus`);

  // The network back: one probe at once.
  await setPresence(page, { focus: false });
  await page.context().setOffline(true);
  await page.waitForTimeout(500);
  t = await add('back online');
  await page.waitForTimeout(1_500);
  await page.context().setOffline(false);
  t = Date.now();
  const online = await arrival(row('back online'), t, within(3_000));
  report.push(`back online ${online} ms after the network`);

  test.info().annotations.push({ type: 'livesync', description: report.join('; ') });
  console.log(`livesync${MEASURE ? ' (measure)' : ''}: ${report.join('; ')}`);
}

test('a MindSuite web shell pane (display:none iframe) shown again catches up in one round trip', async ({ page }) => {
  test.setTimeout(MEASURE ? 180_000 : 90_000);
  const user = `lf${Date.now()}`.toLowerCase();
  await reader(page, user);
  const other = await otherDevice(page.request, user);

  // The shell's own arrangement (seancheren-site public/MindSuite/index.php): every app pane is kept, the inactive ones
  // hidden with display:none. Same origin as the app, as on the site, so the suite cookie is the frame's session.
  const shell = new URL('/__e2e-livesync-shell.html', BASE).href;
  await page.route(shell, (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><body style="margin:0"><iframe id="cal" src="${BASE}" style="border:0;width:420px;height:900px"></iframe></body>`,
  }));
  await page.goto(shell);
  const frame = page.frameLocator('#cal');
  await expect(frame.getByTestId('tab-reminders')).toBeVisible({ timeout: 20_000 });
  await frame.getByTestId('tab-reminders').click();
  await page.waitForTimeout(2_000);
  let round = 0;
  await inQuiet((judged) => shownAgain(page, frame, other, judged, `framed write ${++round}`));
});

async function shownAgain(page: Page, frame: ReturnType<Page['frameLocator']>, other: Writer, judged: boolean, text: string) {
  // Another app's tab is chosen: this pane goes display:none. Its visibilityState stays 'visible'; only its 0x0 size says so.
  await page.evaluate(() => { (document.getElementById('cal') as HTMLIFrameElement).style.display = 'none'; });
  await page.waitForTimeout(1_000);
  await other.add(text);
  await page.waitForTimeout(4_000);
  if (!MEASURE) await expect(rowIn(frame, text), 'a hidden pane does not poll at the focused rate').toHaveCount(0);

  // Back to the CalMind tab.
  const t = Date.now();
  await page.evaluate(() => { (document.getElementById('cal') as HTMLIFrameElement).style.display = 'block'; });
  const shown = await arrival(rowIn(frame, text), t, judged ? bound(3_000) : 45_000);
  test.info().annotations.push({ type: 'livesync', description: `shell pane shown ${shown} ms` });
  console.log(`livesync${MEASURE ? ' (measure)' : ''}: shell pane shown ${shown} ms after showing`);
}
