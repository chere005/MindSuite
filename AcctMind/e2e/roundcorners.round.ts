import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { yieldToQuiet } from '../../tools/quiet-time.cjs';
import { withStore } from './helpers';
import { chooseFile, meetNewer, walkPhone, type Stop } from './walk';
import { wideLedger } from './wide-data';

/**
 * No rounded corner may look pixelated, at any display scale or window size.
 *
 * The owner kept finding stair-stepped pills on Windows at 125% (2026-12-22):
 * an outline one device pixel wide is solid on its straight edges and broken
 * on its curves. Outlines take their width from src/ring.ts, and this walks
 * the app and measures every rounded box on screen in a screenshot, with
 * AgentSuite's round-check (rounded.md there says what it measures).
 *
 * playwright.round.config.ts runs it (it is no *.spec.ts, so the gesture suite
 * leaves it alone) once per display scale and window size; the scale comes
 * from the project, so nothing here sets a viewport. The app has one theme
 * (theme.ts), so there is one pass. The Devices sheet is walked with a fake
 * device on the wifi (nearby.ts), since the web build has no pairing. A new
 * kind of control or state gets a stop in the walk in the same change.
 */
const TOOL = join(process.env.AGENTSUITE_DIR || join(homedir(), 'GIT/AgentSuite'), 'tools/round-check/web.mjs');
const OUT = process.env.ACCTMIND_ROUND_OUT || '';
/** A folder for a picture of every stop, to look the walk over by eye. */
const SHOTS = process.env.ACCTMIND_ROUND_SHOTS || '';

type Failure = { label: string; name: string; kind?: string; widthPx?: number; problems: string[]; crop?: string };

test('every rounded corner is smooth at this scale', async ({ page }, info) => {
  test.setTimeout(900_000);
  const { checkPage } = await import(pathToFileURL(TOOL).href);
  const failures: Failure[] = [];
  const seen = new Set<string>();
  const broke: string[] = [];
  let corners = 0, shot = 0;
  const measure = async (label: string, ignore: { match: string; reason: string }[]) => {
    const r = await checkPage(page, { label: `${info.project.name} ${label}`, ignore, seen: new Set(), outDir: OUT ? join(OUT, info.project.name) : null });
    corners += r.counts.corners;
    for (const f of r.failures as Failure[]) {
      const key = f.name + f.problems.join();
      if (!seen.has(key)) { seen.add(key); failures.push(f); }
    }
  };
  const check = async (label: string) => {
    const asked = Date.now();
    await yieldToQuiet('round check');
    info.setTimeout(info.timeout + Date.now() - asked); // waiting is not the check's own time
    await page.waitForTimeout(350); // fades and slides have ended
    if (SHOTS) await page.screenshot({ path: join(SHOTS, info.project.name, `${String(++shot).padStart(2, '0')}-${label.replace(/[^\w.-]+/g, '_')}.png`) });
    // A pill cut off by the edge of a row that scrolls sideways has no whole corner to read. It is left out of that
    // look only, and the row is then scrolled along so that every pill in it is measured whole.
    for (let step = 0; step < 8; step++) {
      await measure(step ? `${label}, rows scrolled ${step}` : label, (await cutByRowEdge(page)).map((id) => ({ match: `#${id} `, reason: 'cut off by the edge of its row at this scroll position' })));
      if (!(await scrollRows(page))) break;
      await page.waitForTimeout(150);
    }
  };

  await withStore(page, wideLedger({ overspend: true }));
  const wide = (page.viewportSize()?.width ?? (await page.evaluate(() => window.innerWidth))) >= 900;
  const home = async () => {
    await page.goto('./');
    await expect(page.getByTestId(wide ? 'wide-sidebar' : 'tab-budget')).toBeVisible({ timeout: 20_000 });
  };
  // Each stop starts from the app as it opens, so one that breaks is reported and the rest still run.
  const stop: Stop = async (label, open) => {
    try {
      await home();
      if (open) await open();
      await check(label);
    } catch (e) { broke.push(`${label}: ${String(e).split('\n')[0]}`); }
  };

  if (wide) await walkWide(page, stop); else await walkPhone(page, stop);

  console.log(`${info.project.name}: ${corners} corners measured`);
  expect.soft(broke.join('\n'), 'the walk reached every stop').toBe('');
  expect(corners, 'corners were measured').toBeGreaterThan(50);
  expect(failures.map((f) => `${f.name} [${f.label}${f.kind ? `, ${f.kind} ${f.widthPx} device px` : ''}]\n    ${f.problems.join('\n    ')}${f.crop ? `\n    see ${f.crop}` : ''}`).join('\n'), 'pixelated rounded corners').toBe('');
});

const ROWS = `[...document.querySelectorAll('body *')].filter((el) => {
  if (el.scrollWidth <= el.clientWidth + 1 || !/auto|scroll/.test(getComputedStyle(el).overflowX)) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.bottom > 0 && r.top < innerHeight && getComputedStyle(el).visibility === 'visible';
})`;

/** The test ids of what the edge of a sideways-scrolling row cuts through, as it is scrolled now. */
function cutByRowEdge(page: Page): Promise<string[]> {
  return page.evaluate(`(() => {
    const ids = new Set();
    for (const row of ${ROWS}) {
      const edge = row.getBoundingClientRect();
      for (const el of row.querySelectorAll('[data-testid]')) {
        const r = el.getBoundingClientRect();
        if (r.width && r.right > edge.left && r.left < edge.right && (r.left < edge.left - 0.5 || r.right > edge.right + 0.5)) ids.add(el.getAttribute('data-testid'));
      }
    }
    return [...ids];
  })()`);
}

/** Scroll every sideways-scrolling row on by most of its width. False once none has further to go. */
function scrollRows(page: Page): Promise<boolean> {
  return page.evaluate(`(() => {
    let moved = false;
    for (const row of ${ROWS}) {
      const before = row.scrollLeft;
      row.scrollLeft = before + Math.max(40, Math.floor(row.clientWidth * 0.6));
      if (row.scrollLeft > before + 0.5) moved = true;
    }
    return moved;
  })()`);
}

/** The desktop-size layout: sidebar, tables, the detail pane, the dialogs. */
async function walkWide(page: Page, stop: Stop) {
  const tid = (id: string) => page.getByTestId(id);
  const row = () => tid('wide-row').filter({ hasText: 'Grocery store' }).first();

  // Budget: the month stepper, the table, its snooze and pick boxes.
  await stop('budget');
  await stop('budget, a line open', async () => {
    await tid('wide-line').first().getByTestId('wide-line-name').click();
    await expect(tid('line-detail')).toBeVisible();
    await tid('line-target-input').focus();
  });
  await stop('budget, lines picked', async () => {
    await tid('wide-line-pick-l-rent').click();
    await tid('wide-line-pick-l-groc').click();
  });
  await stop('budget, a line snoozed', async () => { await tid('wide-line').first().getByTestId('wide-line-snooze').click(); });
  await stop('budget, the section menu', async () => { await tid('section-pick').click(); });

  // Transactions: the quick entry, the table, the editor beside it and its pickers.
  await stop('transactions', async () => { await tid('wide-nav-transactions').click(); await expect(row()).toBeVisible(); });
  await stop('transactions, one open', async () => {
    await tid('wide-nav-transactions').click();
    await row().getByTestId('wide-row-name').click();
    await expect(tid('txn-detail')).toBeVisible();
  });
  await stop('transactions, the editor\'s category list', async () => {
    await tid('wide-nav-transactions').click();
    await row().getByTestId('wide-row-name').click();
    await tid('txn-detail').getByTestId('category-button').click();
  });
  await stop('transactions, the editor\'s day picker', async () => {
    await tid('wide-nav-transactions').click();
    await row().getByTestId('wide-row-name').click();
    await tid('txn-detail').getByTestId('date-button').click();
  });
  await stop('transactions, the editor\'s account list', async () => {
    await tid('wide-nav-transactions').click();
    await row().getByTestId('wide-row-name').click();
    await tid('txn-detail').getByTestId('account-select').click();
  });
  await stop('transactions, a row\'s category list', async () => {
    await tid('wide-nav-transactions').click();
    await row().getByTestId('wide-row-category-pick').click();
  });
  await stop('transactions, a quick entry typed', async () => {
    await tid('wide-nav-transactions').click();
    await tid('quick-name').fill('Bagel');
    await tid('quick-category').fill('din');
  });
  await stop('transactions, a quick entry refused', async () => {
    await tid('wide-nav-transactions').click();
    await tid('quick-name').fill('Bagel');
    await tid('quick-amount').fill('x');
    await tid('quick-amount').press('Enter');
  });
  await stop('transactions, one account, searched', async () => {
    await tid('wide-nav-transactions').click();
    await tid('wide-account-a-cc').click();
    await tid('wide-search').fill('coffee');
  });
  await stop('transactions, the new form', async () => { await tid('wide-nav-transactions').click(); await tid('wide-new').click(); });

  // Reports: the period pills, the charts and their tables.
  for (const tab of ['spending', 'trends', 'flow']) {
    await stop(`reports, ${tab}`, async () => { await tid('wide-nav-reports').click(); await tid(`report-tab-${tab}`).click(); });
  }
  await stop('reports, the category list', async () => { await tid('wide-nav-reports').click(); await tid('report-tab-trends').click(); await tid('report-category').click(); });

  // The dialogs behind the sidebar's More list.
  await stop('accounts', async () => { await tid('wide-more-accounts').click(); await expect(tid('wide-manage')).toBeVisible(); });
  await stop('accounts, one being edited', async () => {
    await tid('wide-more-accounts').click();
    await tid('manage-edit-a-chk').click();
  });
  await stop('categories', async () => { await tid('wide-more-categories').click(); await expect(tid('wide-manage')).toBeVisible(); });
  await stop('auto-categorize rules', async () => {
    await tid('wide-more-categories').click();
    await tid('manage-rules').click();
    await expect(tid('auto-category-match')).toBeVisible();
    await tid('auto-category-match').fill('coffee');
  });
  await stop('import', async () => {
    await tid('wide-more-import').click();
    await expect(tid('import-title')).toBeVisible();
  });
  await stop('import, a file read', async () => {
    await tid('wide-more-import').click();
    await chooseFile(page);
    await tid('import-account-a-cc').click();
    await expect(tid('import-plan')).toBeVisible();
  });
  await stop('the cog menu', async () => { await tid('app-menu-button').click(); await expect(tid('menu-whole')).toBeVisible(); });
  // The keyboard's ring: on the menu's first, second and last rows, and on the first controls of the page.
  for (const key of ['Home', 'Tab', 'End']) await stop(`the cog menu, a row reached with ${key}`, async () => { await tid('app-menu-button').click(); await expect(tid('menu-whole')).toBeVisible(); await page.keyboard.press(key); });
  for (const tabs of [1, 2, 3, 4]) await stop(`the page, ${tabs} along by keyboard`, async () => { for (let i = 0; i < tabs; i++) await page.keyboard.press('Tab'); });
  await stop('the cog menu, whole dollars on', async () => { await tid('app-menu-button').click(); await tid('menu-whole').click(); });
  await stop('software licenses', async () => { await tid('app-menu-button').click(); await page.getByText('Software licenses', { exact: true }).click(); });
  await stop('a newer device nearby', () => meetNewer(page));
}
