import { expect, test, type Locator, type Page } from '@playwright/test';
import { DAY_MIN } from '../apps/app/src/components/panecards';
import { LONG_TITLES, RING, cardBoxes, comingUp, enterQuick, mdIn, openFirstEvent, paneOf, seedDays, settle, signup, subscribeTeamSync, useTheme, type Box } from './panehelpers';

/**
 * The Calendar's right pane at desktop width: a column of cards on a recessed
 * well — quick add, the selected day, and under it the open item's editor.
 *
 * The owner, 2026-11-22: better dividers between the cards, and editing an
 * event is "another card" that does not hide the others. 2026-12-27: no Coming
 * up card, and editing sits under the day's summary. So this drives the real
 * pane with real gestures at several window heights and holds: every card is a
 * bordered surface set apart from its neighbours by a gap and, inside, a rule
 * under its header, in a dark and a light theme; opening an item leaves the
 * day card where it was, at its minimum height or more; and in a short window
 * the editor scrolls inside its own card. Last, Notes' column of the same kind.
 */
/**
 * What the owner sees: cards 12px apart and 12px in from the well's edge. Spelled
 * out here rather than read from the app, so changing the app's numbers cannot
 * quietly change the check with them. The height rule's own parameter (the
 * day's minimum) is the app's: the rule is what is under test there.
 */
const PANE_GAP = 12;
const PANE_PAD = 12;
const IDS = ['cal-pane-add', 'cal-pane-day', 'cal-pane-editor'] as const;
type Id = (typeof IDS)[number];

/** A small data set that fits a tall window whole: two events today, one each on the next two days. */
async function seedLight(page: Page) {
  const quick = async (line: string) => {
    await page.getByTestId('quick-kind-event').click();
    await page.getByTestId('quick-add').fill(line);
    await enterQuick(page.getByTestId('quick-add'));
  };
  await quick(`${LONG_TITLES[0]} 9am`);
  await quick(`${LONG_TITLES[1]} 11am`);
  await quick(`Team lunch with the design group at the corner place 12pm ${mdIn(1)}`);
  await quick(`Piano lesson 5pm ${mdIn(2)}`);
  await expect(page.getByTestId('dp-ev-body')).toHaveCount(2);
}

type Style = { bg: string; borderW: string[]; borderC: string[]; ruleW: string; ruleC: string };
const rgbOf = (css: string): [number, number, number] => {
  const m = css.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!m) throw new Error(`not a colour: ${css}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
};
const lum = (css: string) => {
  const [r, g, b] = rgbOf(css).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

async function styleOf(page: Page, id: Id): Promise<Style> {
  return page.evaluate((id) => {
    const card = document.querySelector(`[data-testid="${id}"]`)!;
    const head = document.querySelector(`[data-testid="${id}-head"]`)!;
    const cs = getComputedStyle(card);
    const hs = getComputedStyle(head);
    return {
      bg: cs.backgroundColor,
      borderW: [cs.borderTopWidth, cs.borderRightWidth, cs.borderBottomWidth, cs.borderLeftWidth],
      borderC: [cs.borderTopColor, cs.borderRightColor, cs.borderBottomColor, cs.borderLeftColor],
      ruleW: hs.borderBottomWidth,
      ruleC: hs.borderBottomColor,
    };
  }, id);
}

/** How far a card's content runs past what it shows: 0 when nothing is clipped or has to be scrolled. */
async function clippedBy(page: Page, id: Id): Promise<number> {
  return page.evaluate((id) => {
    const card = document.querySelector(`[data-testid="${id}"]`) as HTMLElement;
    let worst = Math.max(0, card.scrollHeight - card.clientHeight);
    for (const el of Array.from(card.querySelectorAll<HTMLElement>('*'))) {
      const oy = getComputedStyle(el).overflowY;
      if (oy === 'auto' || oy === 'scroll') worst = Math.max(worst, el.scrollHeight - el.clientHeight);
    }
    return worst;
  }, id);
}

async function paneBg(page: Page): Promise<string> {
  return paneOf(page).evaluate((el) => getComputedStyle(el).backgroundColor);
}

/** Every pair of neighbouring cards is set apart by the gap, nothing overlaps, and everything is inside the well. */
function expectStack(boxes: Record<string, Box>, well: Box, shown: Id[]) {
  const stack = IDS.filter((id) => shown.includes(id));
  for (const id of stack) expect(boxes[id], `${id} is drawn`).toBeTruthy();
  for (let i = 1; i < stack.length; i++) {
    const a = boxes[stack[i - 1]!]!;
    const b = boxes[stack[i]!]!;
    expect(b.y - (a.y + a.height), `gap between ${stack[i - 1]} and ${stack[i]}`).toBeGreaterThanOrEqual(PANE_GAP - 1);
    expect(b.y - (a.y + a.height)).toBeLessThanOrEqual(PANE_GAP + 1);
  }
  for (const id of stack) {
    const b = boxes[id]!;
    expect(b.x, `${id} inside the well, left`).toBeGreaterThanOrEqual(well.x + PANE_PAD - 1);
    expect(b.x + b.width, `${id} inside the well, right`).toBeLessThanOrEqual(well.x + well.width - PANE_PAD + 1);
    expect(b.y + b.height, `${id} inside the well, bottom`).toBeLessThanOrEqual(well.y + well.height - PANE_PAD + 1);
  }
}

/** The look of the cards: set apart from the well and each other by fill and border, a rule under every header. */
async function expectLook(page: Page, shown: Id[]) {
  const well = await paneBg(page);
  const styles: Partial<Record<Id, Style>> = {};
  for (const id of shown) styles[id] = await styleOf(page, id);
  for (const id of shown) {
    const st = styles[id]!;
    // The open item's accent edge is the border itself, 4px wider on the left (a bar laid beside it left a seam round the corners).
    const left = id === 'cal-pane-editor' ? `${parseFloat(RING) + 4}px` : RING;
    expect(st.borderW, `${id} has a border on every side`).toEqual([RING, RING, RING, left]);
    expect(contrast(st.bg, well), `${id}: card fill against the well`).toBeGreaterThanOrEqual(1.15);
    expect(contrast(st.borderC[0]!, well), `${id}: border against the well`).toBeGreaterThanOrEqual(2);
    expect(contrast(st.borderC[0]!, st.bg), `${id}: border against the card`).toBeGreaterThanOrEqual(2);
    expect(st.ruleW, `${id}: a rule under the header`).toBe('1px');
    expect(contrast(st.ruleC, st.bg), `${id}: the header rule against the card`).toBeGreaterThanOrEqual(1.4);
  }
  // The open item is visibly another kind of card: its border is not the others'.
  if (shown.includes('cal-pane-editor')) {
    const others = shown.filter((id) => id !== 'cal-pane-editor');
    for (const id of others) expect(styles['cal-pane-editor']!.borderC[0], `editor border differs from ${id}`).not.toBe(styles[id]!.borderC[0]);
  }
}

/** Outside the Calendar's cards the open item has the pane to itself: its wrapper draws no border, fill or radius. */
async function expectBare(page: Page) {
  const item = page.getByTestId('wide-item');
  await expect(item).toBeVisible();
  const look = await item.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { border: cs.borderTopWidth + cs.borderLeftWidth, radius: cs.borderTopLeftRadius, bg: cs.backgroundColor };
  });
  expect(look, 'the item is bare, not a card').toEqual({ border: '0px0px', radius: '0px', bg: 'rgba(0, 0, 0, 0)' });
}

async function resize(page: Page, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport);
  await settle(page);
}

/** Where a card's own scroll area is on screen (the first descendant that scrolls), for the wheel. */
async function scrollerCentre(page: Page, id: Id): Promise<{ x: number; y: number }> {
  return page.evaluate((id) => {
    const card = document.querySelector(`[data-testid="${id}"]`)!;
    for (const el of Array.from(card.querySelectorAll<HTMLElement>('*'))) {
      const oy = getComputedStyle(el).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 1) {
        const r = el.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      }
    }
    throw new Error(`${id} has nothing to scroll`);
  }, id);
}

for (const theme of ['midnight', 'sage'] as const) {
  test(`${theme}: with an event open, quick add, the day and the editor under it all show, set apart by clear edges`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 1200 });
    await signup(page);
    await seedLight(page);
    if (theme === 'sage') await useTheme(page, 'sage');
    await settle(page);

    // Resting: add and the day; what is on the days after it is the grid's business.
    const wellBox = () => page.getByTestId('cal-pane-cards').boundingBox().then((b) => b!);
    await expect(page.getByTestId('cal-pane-editor')).toHaveCount(0);
    expectStack(await cardBoxes(page), await wellBox(), ['cal-pane-add', 'cal-pane-day']);
    await expect(comingUp(page)).toHaveCount(0);
    await expectLook(page, ['cal-pane-add', 'cal-pane-day']);

    // Open the first event through the day card: the editor is another card.
    await page.getByTestId('dp-ev-body').first().click();
    await expect(page.getByTestId('cal-pane-editor')).toBeVisible();
    await expect(page.getByTestId('wide-detail').getByPlaceholder(/What\?/)).toHaveValue(LONG_TITLES[0]!);
    await settle(page);
    for (const id of IDS) await expect(page.getByTestId(id), `${id} stays visible beside the editor`).toBeVisible();
    const boxes = await cardBoxes(page);
    expectStack(boxes, await wellBox(), [...IDS]);
    await expectLook(page, [...IDS]);

    // In a tall window nothing is clipped or has to scroll.
    for (const id of IDS) expect(await clippedBy(page, id), `${id} is not clipped`).toBeLessThanOrEqual(1);
    // The editor card holds the whole form, Save included.
    const editor = page.getByTestId('cal-pane-editor');
    for (const label of ['Save', 'Cancel', 'Delete']) await expect(editor.getByText(label, { exact: true })).toBeInViewport({ ratio: 1 });
    // No dead gap: the stack is one tight column from the top of the well.
    expect(boxes['cal-pane-add']!.y - (await wellBox()).y).toBeCloseTo(PANE_PAD, 0);
  });
}

test('at any window height an open event leaves the day card where it was, and what does not fit scrolls in the editor', async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1440, height: 1200 });
  await signup(page);
  await seedDays(page);
  await subscribeTeamSync(page);
  const items: [string, Locator][] = [
    ['event', page.getByTestId('dp-ev-body').first()],
    ['reminder', page.getByTestId('dp-rem-body').filter({ hasText: 'Renew the parking permit' })],
    ['read-only event', page.getByTestId('dp-sub-body').filter({ hasText: 'Team sync' })],
  ];
  for (const [name, row] of items) {
    for (const height of [520, 640, 720, 820, 900, 1200, 1400]) {
      const at = `${name} h${height}`;
      await resize(page, { width: 1440, height });
      const before = await cardBoxes(page);
      const dayWhole = before['cal-pane-day']!.height + (await clippedBy(page, 'cal-pane-day'));
      await row.click();
      await expect(page.getByTestId('cal-pane-editor')).toBeVisible();
      await settle(page);
      const boxes = await cardBoxes(page);
      const well = (await page.getByTestId('cal-pane-cards').boundingBox())!;
      expectStack(boxes, well, [...IDS]);
      const day = boxes['cal-pane-day']!;
      expect(boxes['cal-pane-add'], `${at}: Add has not moved`).toEqual(before['cal-pane-add']);
      expect(day.y, `${at}: the day has not moved`).toBe(before['cal-pane-day']!.y);
      expect(day.height, `${at}: the day keeps its minimum`).toBeGreaterThanOrEqual(DAY_MIN - 1);
      // The editor is cut only by the day's minimum, and the day only by the editor's whole form.
      const cutBy = await clippedBy(page, 'cal-pane-editor');
      if (cutBy > 1) expect(day.height, `${at}: a form that scrolls has all the day can give`).toBeLessThanOrEqual(DAY_MIN + 1);
      if (day.height < dayWhole - 1) {
        const left = well.y + well.height - PANE_PAD - (boxes['cal-pane-editor']!.y + boxes['cal-pane-editor']!.height);
        expect(left, `${at}: no room wasted while the day is cut`).toBeLessThanOrEqual(2);
      }
      if (height >= 1200) expect(cutBy, `${at}: the form is whole`).toBeLessThanOrEqual(1);
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('cal-pane-editor')).toHaveCount(0);
      await settle(page);
      expect(await cardBoxes(page), `${at}: closing puts the day back`).toEqual(before);
    }
  }
});

test('a double-click on the day card never acts on the form that opened under it, nor on the day that comes back when it closes', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 820 });
  await signup(page);
  await seedDays(page);
  await subscribeTeamSync(page);
  await settle(page);
  const before = (await cardBoxes(page))['cal-pane-day']!;
  const editor = page.getByTestId('cal-pane-editor');
  const title = page.getByTestId('wide-detail').getByPlaceholder(/What\?/);
  // Two real presses at one spot, far enough apart for the first one's card to have been drawn.
  const twice = async (x: number, y: number, between: () => Promise<unknown>) => {
    await page.mouse.move(x, y);
    await page.mouse.down(); await page.mouse.up();
    await between();
    await page.mouse.down({ clickCount: 2 }); await page.mouse.up({ clickCount: 2 });
  };
  // The reminder is the day's last row: the open form covers where it was.
  const row = (await page.getByTestId('dp-rem-body').first().boundingBox())!;
  const at = { x: row.x + 30, y: row.y + row.height / 2 };
  await twice(at.x, at.y, async () => {
    await expect(editor).toBeVisible();
    await expect.poll(() => page.evaluate(([x, y]) => !!document.elementFromPoint(x!, y!)?.closest('[data-testid="cal-pane-editor"]'), [at.x, at.y])).toBe(true);
  });
  await expect(title).toHaveValue(/Renew the parking permit/);
  await expect(editor.getByText('Edit reminder', { exact: true })).toBeVisible();
  expect(await editor.evaluate((el) => el.contains(document.activeElement)), 'nothing in the form took the press').toBe(false);
  // The same spot, pressed on purpose a moment later, is the form's.
  await settle(page);
  expect((await cardBoxes(page))['cal-pane-day']!.y).toBe(before.y);
  await title.click();
  await expect(title).toBeFocused();

  await title.blur(); // a field keeps Escape to itself
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);

  // And closing: Close sits where the day's rows come back.
  await page.setViewportSize({ width: 1280, height: 700 });
  await settle(page);
  await page.getByTestId('dp-sub-body').filter({ hasText: 'Team sync' }).click();
  await expect(editor).toBeVisible();
  await settle(page);
  const close = (await editor.getByText('Close', { exact: true }).boundingBox())!;
  const spot = { x: close.x + close.width / 2, y: close.y + close.height / 2 };
  await twice(spot.x, spot.y, async () => {
    await expect(editor).toHaveCount(0);
    await expect.poll(() => page.evaluate(([x, y]) => !!document.elementFromPoint(x!, y!)?.closest('[data-testid="cal-pane-day"]'), [spot.x, spot.y])).toBe(true);
  });
  await page.waitForTimeout(300);
  await expect(editor, 'the second press opened nothing').toHaveCount(0);
});

test('a window too short for the form: the editor card scrolls inside, and Save is still reachable', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 560 });
  await signup(page);
  await seedLight(page);
  await page.getByTestId('dp-ev-body').first().click();
  const editor = page.getByTestId('cal-pane-editor');
  await expect(editor).toBeVisible();
  await settle(page);
  // The editor has what Add and the day leave, and its own scroll holds the rest of the form.
  const boxes = await cardBoxes(page);
  const well = (await page.getByTestId('cal-pane-cards').boundingBox())!;
  expectStack(boxes, well, [...IDS]);
  expect(await clippedBy(page, 'cal-pane-editor'), 'the form is taller than its card, so it scrolls').toBeGreaterThan(20);
  const save = editor.getByText('Save', { exact: true });
  await expect(save).not.toBeInViewport();
  const at = await scrollerCentre(page, 'cal-pane-editor');
  await page.mouse.move(at.x, at.y);
  await page.mouse.wheel(0, 600);
  await expect(save).toBeInViewport({ ratio: 1 });
  await page.getByTestId('wide-detail').getByPlaceholder(/What\?/).fill('Planning review, scrolled');
  await save.click();
  await expect(page.getByTestId('cal-pane-editor')).toHaveCount(0);
  await expect(page.getByTestId('cell-line').filter({ hasText: 'Planning review, scrolled' }).first()).toBeVisible();
});

test('a busy day: the day card gives up height and scrolls inside while the editor stays whole', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 1200 });
  await signup(page);
  const names = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliet', 'kilo', 'lima'];
  const quick = async (line: string) => {
    await page.getByTestId('quick-kind-event').click();
    await page.getByTestId('quick-add').fill(line);
    await enterQuick(page.getByTestId('quick-add'));
  };
  for (const n of names) await quick(`Busy review ${n} 9am`);
  await quick(`Piano lesson 5pm ${mdIn(1)}`);
  await expect(page.getByTestId('dp-ev-body')).toHaveCount(names.length);
  await page.getByTestId('dp-ev-body').first().click();
  await expect(page.getByTestId('cal-pane-editor')).toBeVisible();
  await settle(page);

  for (const id of IDS) await expect(page.getByTestId(id), `${id} stays visible`).toBeVisible();
  const boxes = await cardBoxes(page);
  const well = (await page.getByTestId('cal-pane-cards').boundingBox())!;
  expectStack(boxes, well, [...IDS]);
  // The day has more rows than its room: it is as tall as the room allows and its own scroll holds the rest.
  expect(boxes['cal-pane-day']!.height).toBeGreaterThanOrEqual(DAY_MIN);
  expect(await clippedBy(page, 'cal-pane-day'), 'the busy day scrolls inside its card').toBeGreaterThan(40);
  expect(await clippedBy(page, 'cal-pane-editor'), 'the editor is whole').toBeLessThanOrEqual(1);
  const last = page.getByTestId('dp-ev-body').last();
  await expect(last).not.toBeInViewport({ ratio: 1 });
  const at = await scrollerCentre(page, 'cal-pane-day');
  await page.mouse.move(at.x, at.y);
  await page.mouse.wheel(0, 1200);
  await expect(last).toBeInViewport({ ratio: 1 });
  // And the card it scrolled in is still where it was, and inside the well.
  expect(await cardBoxes(page)).toEqual(boxes);
});

test('Esc and the editor\'s own buttons close its card and leave the others where they are', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 1200 });
  await signup(page);
  await seedLight(page);
  const editor = page.getByTestId('cal-pane-editor');

  await page.getByTestId('dp-ev-body').first().click();
  await expect(editor).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  for (const id of ['cal-pane-add', 'cal-pane-day']) await expect(page.getByTestId(id)).toBeVisible();
  await expect(page.getByTestId('wide-rest')).toBeVisible();

  await page.getByTestId('dp-ev-body').first().click();
  await expect(editor).toBeVisible();
  await editor.getByText('Cancel', { exact: true }).click();
  await expect(editor).toHaveCount(0);

  // Save writes the edit and closes the card too.
  await page.getByTestId('dp-ev-body').first().click();
  await page.getByTestId('wide-detail').getByPlaceholder(/What\?/).fill('Planning review, saved');
  await editor.getByText('Save', { exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(page.getByTestId('dp-ev-body').filter({ hasText: 'Planning review, saved' })).toBeVisible();
});

test('opening another item from the day card or the grid replaces the editor and keeps every other card', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 1200 });
  await signup(page);
  await seedLight(page);
  const editor = page.getByTestId('cal-pane-editor');
  const title = page.getByTestId('wide-detail').getByPlaceholder(/What\?/);

  await page.getByTestId('dp-ev-body').nth(0).click();
  await expect(title).toHaveValue(LONG_TITLES[0]!);
  // From the day card: the first editor closes as the second opens, in the one card.
  await page.getByTestId('dp-ev-body').nth(1).click();
  await expect(title).toHaveValue(LONG_TITLES[1]!);
  await expect(editor).toHaveCount(1);
  for (const id of ['cal-pane-add', 'cal-pane-day']) await expect(page.getByTestId(id)).toBeVisible();

  // From the grid: the same, and its day becomes the selected one.
  await page.getByTestId('cell-line').filter({ hasText: 'Team lunch' }).first().click();
  await expect(title).toHaveValue(/Team lunch/);
  await expect(editor).toHaveCount(1);
  await expect(page.getByTestId('dp-ev-body').filter({ hasText: 'Team lunch' })).toBeVisible();
  for (const id of ['cal-pane-add', 'cal-pane-day']) await expect(page.getByTestId(id)).toBeVisible();

  // A reminder opens the same way.
  await page.getByTestId('quick-kind-reminder').click();
  await page.getByTestId('quick-add').fill('Pay the estimated taxes');
  await page.getByTestId('quick-add').press('Enter');
  await page.getByTestId('dp-rem-body').filter({ hasText: 'Pay the estimated taxes' }).click();
  await expect(title).toHaveValue('Pay the estimated taxes');
  await expect(editor).toHaveCount(1);

  // Closing the one that is open closes only its card.
  await editor.getByText('Cancel', { exact: true }).click();
  await expect(editor).toHaveCount(0);
});

test('crossing 1180 px with an editor open keeps the form and its typing, the same input, in both layouts', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 1100 });
  await signup(page);
  await seedLight(page);
  await page.getByTestId('dp-ev-body').first().click();
  const title = page.getByTestId('wide-detail').getByPlaceholder(/What\?/);
  await expect(title).toHaveValue(LONG_TITLES[0]!);
  await title.fill('Review, half typed');
  await page.getByTestId('wide-detail').getByText('+ Repeat', { exact: true }).click();
  // Mark the very input: a remount would lose the mark.
  await title.evaluate((el) => { (el as unknown as { __mark: number }).__mark = 7; });
  const marked = () => title.evaluate((el) => (el as unknown as { __mark?: number }).__mark ?? 0);

  // Below 1180 the pane opens over the main pane: the item alone, no cards around it.
  await page.setViewportSize({ width: 1100, height: 1000 });
  await expect(page.getByTestId('cal-pane-day')).toHaveCount(0);
  await expect(page.getByTestId('cal-pane-add')).toHaveCount(0);
  await expect(page.getByTestId('cal-pane-editor')).toHaveCount(0);
  await expectBare(page);
  await expect(title).toHaveValue('Review, half typed');
  await expect(page.getByTestId('wide-detail').getByText('every', { exact: true })).toBeVisible();
  expect(await marked(), 'the form did not remount going under 1180').toBe(7);

  // And back: the cards return around the very same form.
  await page.setViewportSize({ width: 1440, height: 1100 });
  await expect(page.getByTestId('cal-pane-editor')).toBeVisible();
  for (const id of ['cal-pane-add', 'cal-pane-day']) await expect(page.getByTestId(id)).toBeVisible();
  await expect(title).toHaveValue('Review, half typed');
  expect(await marked(), 'the form did not remount coming back over 1180').toBe(7);
});

// Reminders had the bare pane at every width until the owner gave it the
// Calendar's column (2026-11-28, e2e/reminderpane.spec.ts); below 1180 px the
// open reminder still has the pane to itself, over the list.
test('below 1180 px an open reminder keeps the whole pane: no cards around it', async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1100, height: 900 });
  await signup(page);
  await page.getByTestId('tab-reminders').click();
  await page.getByTestId('quick-add').fill('Buy milk');
  await enterQuick(page.getByTestId('quick-add'));
  await page.getByTestId('rem-body').filter({ hasText: 'Buy milk' }).first().click();
  const pane = page.getByTestId('wide-detail');
  await expect(pane.getByPlaceholder(/What\?/)).toHaveValue('Buy milk');
  for (const id of ['cal-pane-cards', 'cal-pane-add', 'cal-pane-editor', 'cal-pane-day', 'rem-pane-cards', 'rem-pane-editor']) await expect(page.getByTestId(id)).toHaveCount(0);
  await expectBare(page);
  // Filling the pane: the form starts at its top and runs to the bottom of the window.
  const box = (await pane.boundingBox())!;
  const save = (await pane.getByText('Save', { exact: true }).boundingBox())!;
  expect(save.y).toBeLessThan(box.y + box.height);
});

// At 1180 px and wider Calendar, Reminders and Notes have the column; Habits has
// none. Only the first two open items in it, and an item open on Reminders does
// not follow a switch to another tab.
test('at 1440 px an open reminder does not follow a switch to Notes or Habits, and Habits has no column', async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signup(page);
  await page.getByTestId('tab-reminders').click();
  await page.getByTestId('quick-add').fill('Buy milk');
  await enterQuick(page.getByTestId('quick-add'));
  await page.getByTestId('rem-body').filter({ hasText: 'Buy milk' }).first().click();
  await expect(page.getByTestId('rem-pane-editor')).toBeVisible();
  const none = ['cal-pane-cards', 'cal-pane-add', 'cal-pane-editor', 'rem-pane-cards', 'rem-pane-add', 'rem-pane-editor', 'wide-item', 'wide-detail'];
  await page.getByTestId('tab-notes').click();
  await expect(page.getByTestId('wide-rest').getByTestId('notes-pane-add')).toBeVisible();
  for (const id of none) await expect(page.getByTestId(id), `Notes: ${id}`).toHaveCount(0);
  await page.getByTestId('tab-habits').click();
  await expect(page.getByTestId('quick-add')).toHaveCount(0);
  for (const id of [...none, 'notes-pane-cards', 'wide-rest']) await expect(page.getByTestId(id), `Habits: ${id}`).toHaveCount(0);
});

test("the day card's edit mode: the row controls cover the row on the card's own fill, not a darker patch", async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1440, height: 1200 });
  await signup(page);
  await seedLight(page);
  // A long press on a row arms the panel's edit mode: Edit, Copy, Duplicate and delete appear over its right edge.
  const row = (await page.getByTestId('dp-ev-body').first().boundingBox())!;
  await page.mouse.move(row.x + row.width / 2, row.y + row.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(650);
  await page.mouse.up();
  await expect(page.getByTestId('cal-pane-day').getByLabel('Duplicate').first()).toBeVisible();
  const fills = await page.getByTestId('cal-pane-day').evaluate((card) => {
    const cardBg = getComputedStyle(card).backgroundColor;
    const covers: string[] = [];
    for (const el of Array.from(card.querySelectorAll<HTMLElement>('*'))) {
      const cs = getComputedStyle(el);
      if (cs.position === 'absolute' && cs.backgroundColor !== 'rgba(0, 0, 0, 0)') covers.push(cs.backgroundColor);
    }
    return { cardBg, covers };
  });
  expect(fills.covers.length, 'the edit controls are drawn over the rows').toBeGreaterThan(0);
  for (const c of fills.covers) expect(c, 'a cover is the card fill').toBe(fills.cardBg);
});
