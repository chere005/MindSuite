#!/usr/bin/env node
// Phone text in ReadMind (owner, 2026-12-23): on every screen at 320, 390 and 430 wide nothing is under 13px, cut,
// off the page or on top of other text, also with the browser's text at 135% and 200%; at 1280 the sizes are the old ones.
//
//   node tools/phone-text.mjs [--playwright <dir that has Playwright>]
//
// It serves the real page to the fixture reader and walks the screens of tools/round-check.config.mjs (see
// tools/round-check.mjs). READMIND_ROUND_PORT names the port (default 8801).
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = Number(process.env.READMIND_ROUND_PORT || 8801);
process.env.READMIND_ROUND_URL = `http://127.0.0.1:${PORT}`;
const { serveFixture, playwrightDir } = await import('./round-check.mjs');
const config = (await import('./round-check.config.mjs')).default;

const load = createRequire(path.join(playwrightDir(), 'x.js'));
let chromium;
for (const name of ['playwright', '@playwright/test', 'playwright-core']) {
  try { ({ chromium } = load(name)); break; } catch { /* the next one */ }
}

// [selector, size on a phone, size at 1280 (as before), size on a phone under 360 wide where it differs]
const SIZES = [
  ['.ms-app-title', 28, 24, 24], ['.ms-app-account-face', 15, 14], ['.ms-app-menu-row', 18, 14], ['.shelfbar a', 15, 13.12],
  ['.bar .addbook', 18, 15.2], ['.setcoverform .addbook', 18, 13.333], ['#sortBtn', 15, 15.2], ['.sortmenu .smhead', 15, 10.56], ['.sortmenu a', 18, 14.08],
  ['.booklink .btitle', 18, 14.72], ['.booklink .bauthor', 15, 12.48], ['.foldertile .fname', 18, 15.2], ['.foldertile .fcount', 15, 12],
  ['.stat .lbl', 15, 13.6], ['.stat .lbl span', 15, 11.52], ['.folderback a', 15, 14.4], ['.folderback .folder-h', 20, 16],
  ['.bh-title', 20, 19.2], ['.bh-author', 15, 13.6], ['.bh-dates', 15, 11.52], ['.bookhead .chk', 18, 14.4], ['.flaghint', 15, 11.52],
  ['.noteitem .ntitle', 18, 16.32], ['.section-title', 20, 18.4], ['.chaptersbtn', 18, 15.2], ['.addchapter', 18, 15.2],
  ['.newsection-form input', 18, 16], ['.editor input[type=text]', 18, 16.8], ['.editor select.secsel', 18, 14.4],
  ['.rt-btn', 15, 14.4], ['.rt-body', 18, 16], ['.rt-meta', 15, 12.8], ['.editor .meta', 15, 11.52],
  ['.setmodal h2', 20, 16.8], ['.setmodal .setnote', 15, 12.48], ['.modal .mhead h2', 20, 16.8], ['.msearch input', 18, 16],
  ['.rrow .rtitle', 18, 15.2], ['.rrow .rauthor', 15, 12.8], ['.rrow .radd', 15, 12.8], ['.rt-modal h2', 20, 16], ['.rt-modal label', 15, 12.8],
];
// Names longer than their place are shortened with an ellipsis, and the title drawn in the small cover may run out of it.
const MAY_CUT = '.ms-app-title .ht-sub, .ms-app-account-label, .bookhead .coverbox .ph';

/** What is wrong with the text on screen now. */
function look({ mayCut }) {
  const bad = [], boxes = [];
  const name = (el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${typeof el.className === 'string' && el.className ? `.${el.className.trim().split(/\s+/).join('.')}` : ''}`;
  if (document.documentElement.scrollWidth > innerWidth) bad.push(`the page is ${document.documentElement.scrollWidth} wide in ${innerWidth}`);
  // An open window or menu covers what is under it: only its own text is judged against itself.
  const layer = (el) => el.closest('.modal-backdrop.open, .setmodal-backdrop.open, .ms-app-menu, .sortmenu, .shelfbar, #toast, .bdel') || document.body;
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const el = node.parentElement, text = node.textContent.trim();
    if (!text || !el || el.closest('script, style, option')) continue;
    if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true, contentVisibilityAuto: true })) continue;
    const style = getComputedStyle(el), size = parseFloat(style.fontSize);
    if (size === 0) continue;
    if (size < 12.99) bad.push(`${name(el)} "${text.slice(0, 30)}" is ${size}px`);
    const range = document.createRange(); range.selectNodeContents(node);
    const rects = [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1);
    if (!el.closest(mayCut)) {
      for (let box = el; box && box !== document.body; box = box.parentElement) {
        const s = getComputedStyle(box), own = box.getBoundingClientRect();
        const clipsX = s.overflowX !== 'visible', clipsY = s.overflowY !== 'visible';
        const scrolls = /auto|scroll/.test(s.overflowY);
        if (rects.some((r) => (clipsX && (r.right > own.right + 1 || r.left < own.left - 1)) || (clipsY && !scrolls && (r.bottom - r.height * 0.15 > own.bottom + 1 || r.top + r.height * 0.15 < own.top - 1)))) { bad.push(`${name(el)} "${text.slice(0, 30)}" is cut by ${name(box)}`); break; }
        if (scrolls) break;
      }
      if (rects.some((r) => r.right > innerWidth + 1 || r.left < -1)) bad.push(`${name(el)} "${text.slice(0, 30)}" is off the page`);
    }
    // The line box is taller than the letters: overlap is judged on the letters' own height.
    for (const r of rects) boxes.push({ el, text, layer: layer(el), l: r.left, r: r.right, t: r.top + r.height * 0.2, b: r.bottom - r.height * 0.2 });
  }
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (a.layer !== b.layer || a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el) || a.el.closest(mayCut) || b.el.closest(mayCut)) continue;
    if (a.el.closest('.coverbox') || b.el.closest('.coverbox')) continue;   // the cover picture lies over its title
    if (Math.min(a.r, b.r) - Math.max(a.l, b.l) > 1 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 1) bad.push(`${name(a.el)} "${a.text.slice(0, 24)}" overlaps ${name(b.el)} "${b.text.slice(0, 24)}"`);
  }
  return bad;
}

const RUNS = [
  { width: 320, text: 100 }, { width: 390, text: 100 }, { width: 430, text: 100 },
  { width: 320, text: 135 }, { width: 390, text: 135 }, { width: 390, text: 200 },
  { width: 1280, text: 100 },
];
const fixture = await serveFixture(ROOT, PORT);
const browser = await chromium.launch();
const failures = new Set(), seen = new Set();
let views = 0;
try {
  for (const { width, text } of RUNS) {
    const phone = width < 560;
    for (const scene of config.scenes) {
      if (scene.name === 'licenses') continue;
      const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, isMobile: phone, hasTouch: phone });
      const page = await context.newPage();
      await page.goto(scene.url);
      if (text !== 100) await page.addStyleTag({ content: `html { font-size: ${text}%; }` });
      await scene.prepare?.(page);
      for (const [i, step] of [null, ...(scene.steps || [])].entries()) {
        if (step) await step(page);
        views++;
        const where = `${width} at ${text}%, ${scene.name}, step ${i}`;
        if (phone) for (const why of await page.evaluate(look, { mayCut: MAY_CUT })) failures.add(`${where}: ${why}`);
        if (text !== 100) continue;
        for (const [selector, onPhone, wide, narrow = onPhone] of SIZES) {
          const sizes = await page.evaluate((s) => [...document.querySelectorAll(s)].filter((el) => el.checkVisibility()).map((el) => parseFloat(getComputedStyle(el).fontSize)), selector);
          if (sizes.length) seen.add(`${phone} ${selector}`);
          const want = !phone ? wide : width < 360 ? narrow : onPhone;
          for (const size of sizes) if (Math.abs(size - want) > 0.05) failures.add(`${where}: ${selector} is ${size}px, not ${want}px`);
        }
      }
      await context.close();
    }
  }
  for (const [selector] of SIZES) for (const phone of [true, false]) if (!seen.has(`${phone} ${selector}`)) failures.add(`${selector} was never on screen ${phone ? 'on a phone' : 'at 1280'}`);
} finally {
  await browser.close();
  fixture.stop();
}
for (const why of failures) console.log(`FAIL ${why}`);
console.log(failures.size ? `FAILED: ${failures.size} phone text defects in ${views} views.` : `ok: 0 phone text defects in ${views} views.`);
process.exit(failures.size ? 1 : 0);
