import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import { login, today } from './helpers';
import { seed, setTheme, useTheme, walkBar, walkDesktop, walkPhone, type Check } from './walk';

const { yieldToQuiet } = createRequire(import.meta.url)('../../tools/quiet-time.cjs');

/**
 * No rounded corner may look pixelated, at any display scale or window size.
 *
 * The owner kept finding stair-stepped pills on Windows at 125% (2026-12-22): an outline one device pixel wide is solid on its
 * straight edges and broken on its curves. Outlines take their width from apps/app/src/ring.ts, and this walks the app and measures
 * every rounded box on screen in a screenshot, with AgentSuite's round-check (rounded.md there says what it measures).
 *
 * playwright.round.config.ts runs it (it is no *.spec.ts, so `npm run test:e2e` leaves it alone) once per display scale and window
 * size, on a preview of its own; the scale comes from the project, so nothing here sets a viewport. A new kind of control or state
 * gets a stop in the walk in the same change.
 */
const TOOL = join(process.env.AGENTSUITE_DIR || join(homedir(), 'GIT/AgentSuite'), 'tools/round-check/web.mjs');
const OUT = process.env.PLANMIND_ROUND_OUT || '';
/** PLANMIND_ROUND_SHOTS=<dir> also keeps a picture of every stop, to look at what the walk saw. */
const SHOTS = process.env.PLANMIND_ROUND_SHOTS || '';
/** PLANMIND_ROUND_RING=1px draws every outline at that width whatever the scale. With 1px the walk has to fail below 200%: the gate's own proof. Its pictures, next to a normal run's, show what the wider outline moved. */
const FORCED_RING = process.env.PLANMIND_ROUND_RING || '';

type Failure = { label: string; name: string; kind?: string; widthPx?: number; problems: string[]; crop?: string };

test('every rounded corner is smooth at this scale', async ({ page, baseURL }, info) => {
  test.setTimeout(600_000);
  const { checkPage } = await import(pathToFileURL(TOOL).href);
  if (FORCED_RING) {
    await page.addInitScript(width => document.addEventListener('DOMContentLoaded', () => { const style = document.createElement('style'); style.textContent = `:root{--ring:${width} !important}`; document.head.append(style); }), FORCED_RING);
  }
  const failures: Failure[] = [];
  const seen = new Set<string>();
  let corners = 0, stops = 0;
  const check: Check = async (label, ignore = []) => {
    const asked = Date.now();
    await yieldToQuiet('round check');
    info.setTimeout(info.timeout + Date.now() - asked); // waiting is not the check's own time
    // Fades and slides have ended (a menu, a sheet, the drawer).
    await page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running'), null, { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(250);
    if (SHOTS) { mkdirSync(join(SHOTS, info.project.name), { recursive: true }); await page.screenshot({ path: join(SHOTS, info.project.name, `${String(++stops).padStart(2, '0')}-${label.replace(/[^\w.-]+/g, '_')}.png`) }); }
    const r = await checkPage(page, { label: `${info.project.name} ${label}`, ignore, seen: new Set(), outDir: OUT ? join(OUT, info.project.name) : null });
    corners += r.counts.corners;
    for (const f of r.failures as Failure[]) {
      const key = f.name + f.problems.join();
      if (!seen.has(key)) { seen.add(key); failures.push(f); }
    }
  };

  const date = today();
  await seed(baseURL!, date);
  await login(page);
  const phone = await page.locator('#menu').isVisible();

  // What was found is reported even when the walk itself breaks.
  let broke: unknown = null;
  try {
    for (const theme of ['midnight', 'sage'] as const) {
      if (theme === 'sage') await useTheme(page, theme);
      const at: Check = (label, ignore) => check(`${theme} ${label}`, ignore);
      if (phone) { await walkPhone(page, at); } else { await walkDesktop(page, at); }
      await walkBar(page, phone, at);
    }
  } catch (e) { broke = e; }
  // The theme is the account's own, kept by the server, and the next project signs the same account in.
  await setTheme(baseURL!, 'midnight');

  if (broke) expect.soft(String(broke), 'the walk reached every stop').toBe('');
  console.log(`${info.project.name}: ${corners} corners measured, ${failures.length} pixelated`);
  expect(corners, 'corners were measured').toBeGreaterThan(1000);
  expect(failures.map(f => `${f.name} [${f.label}${f.kind ? `, ${f.kind} ${f.widthPx} device px` : ''}]\n    ${f.problems.join('\n    ')}${f.crop ? `\n    see ${f.crop}` : ''}`).join('\n'), 'pixelated rounded corners').toBe('');
});
