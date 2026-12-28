#!/usr/bin/env node
/**
 * Phone text in MealMind (the owner, 2026-12-23): on every phone screen at 320, 390 and 430 wide nothing is under 13, off
 * the phone's sizes, cut without an ellipsis, off the screen or on top of other text; at 1280 the sizes are the old ones.
 *
 *   npm run export:web
 *   node tools/phone-text.mjs [--shots <dir>] [--look] [--only <widths,...>] [--playwright <dir that has Playwright>]
 *
 * The server, the account and the walk are tools/round-check.mjs's, the reading of a screen CalMind's e2e/phonetext-check.ts.
 * --shots keeps a picture of every stop (midnight and sage at 390 and 320). --look reports without failing.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { yieldToQuiet } from '../../tools/quiet-time.cjs';
import { APP, loadPlaywright, routeApi, signup, startServer, useTheme, walkPhone, walkWide } from './round-check.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2), arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const SHOTS = arg('--shots') || '', LOOK = args.includes('--look');
const WIDTHS = (arg('--only') || '320,390,430,1280').split(',').map(Number);
/** The wide layout's sizes, as written before the phone's steps (a recipe's name is 17 since the list pages' indents, 2026-12-23). */
const WIDE = { 'recipe-row': 17, 'wide-search-field': 14, 'shopping-add': 16, 'pantry-add': 16 };

const ts = createRequire(join(ROOT, 'x.js'))('typescript');
const source = readFileSync(join(process.env.CALMIND_REPO || join(ROOT, '../CalMind'), 'e2e/phonetext-check.ts'), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { inspectText } = await import(`data:text/javascript,${encodeURIComponent(js)}`);

const wideSizes = (page) => page.evaluate((ids) => ids.flatMap((id) => {
  const el = document.querySelector(`[data-testid="${id}"]`);
  if (!el) return [];
  const text = el.matches('input,textarea') || [...el.childNodes].some((n) => n.nodeType === 3) ? el : el.querySelector('[dir="auto"], input, textarea');
  return text ? [[id, parseFloat(getComputedStyle(text).fontSize)]] : [];
}), Object.keys(WIDE));

const { chromium } = loadPlaywright();
const stopServer = await startServer();
process.once('exit', stopServer);
const problems = new Set(), broke = [];
for (const width of WIDTHS) {
  const phone = width < 900, height = width === 320 ? 640 : width === 1280 ? 820 : 844;
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width, height } });
    context.setDefaultTimeout(8_000);
    await routeApi(context);
    const page = await context.newPage();
    await signup(page, async () => {});
    const themes = SHOTS && (width === 390 || width === 320) ? ['midnight', 'sage'] : ['midnight'];
    for (const theme of themes) {
      if (theme !== 'midnight') await useTheme(page, theme);
      const stop = async (label, open) => {
        await yieldToQuiet('phone text');
        try {
          await page.goto(APP);
          await page.getByTestId('tab-shopping').or(page.getByTestId('side-shopping')).first().waitFor({ timeout: 30_000 });
          if (open) await open();
          await page.waitForTimeout(350);
          if (SHOTS) {
            const dir = join(SHOTS, `${width}-${theme}`);
            mkdirSync(dir, { recursive: true });
            await page.screenshot({ path: join(dir, `${label.replace(/[^\w.-]+/g, '_')}.png`) });
          }
          if (phone) for (const found of await inspectText(page)) problems.add(`${width} ${theme} ${label}: ${found}`);
          else for (const [id, size] of await wideSizes(page)) {
            if (WIDE[id] !== size) problems.add(`${width} ${label}: ${id} is ${size}px, was ${WIDE[id]}`);
          }
        } catch (e) { broke.push(`${width} ${theme} ${label}: ${String(e).split('\n')[0]}`); }
      };
      await (phone ? walkPhone : walkWide)(page, stop);
      if (phone) await stop('search', async () => {
        await page.getByTestId('topbar-sync').click();
        await page.getByTestId('menu-search').click();
        await page.getByTestId('search-field').fill('bread');
      });
    }
  } finally {
    await browser.close();
  }
}
console.log([...broke, ...problems].join('\n'));
console.log(`phone text: ${broke.length} stops not reached, ${problems.size} findings at ${WIDTHS.join(', ')}`);
process.exit(!LOOK && (broke.length || problems.size) ? 1 : 0);
