#!/usr/bin/env node
// The suite's app icons and monograms, checked from the files that ship.
//
//   node tools/check-icons.mjs            exit 1 and name every problem
//   node tools/check-icons.mjs --root <repo>   checks 1, 3, 4, 5, 6 for a plain-layout repo (<repo>/assets/logo.svg + assets/icons)
//
// 1. Desktop icons and favicons are the ROUNDED cut (assets/logo.svg, rx 20): MindSuite Desktop's icon.png (electron-builder
//    makes the Windows .ico from it) and every rounded raster of tools/make-app-icons.mjs have transparent corners (an
//    .ico is checked at every frame). A full-bleed square cut there shows as a square tile on the Windows desktop.
// 2. The short M of the monograms is one shape: `M 58 70 L 58 40 L 68 54 L 78 40 L 78 70`. Every copy of every app's
//    mark ends in exactly it; CalMind's one-stroke CM joins its C into the M at 58,70 instead of moving there. Every copy
//    of an app's mark draws the same path as that app's assets/logo.svg.
// 3. iOS icons (IOS_ICONS: every square cut) carry no alpha channel at all: App Store Connect refuses a marketing
//    icon with one (ITMS-90717) even when every pixel is opaque. They must be PNG colour type 0 or 2 without tRNS.
// 4. An Android adaptive foreground or monochrome layer (ADAPTIVE_FOREGROUNDS) is transparent outside the 66/108
//    safe-zone circle, because the launcher masks it (a circle on many devices) and the background supplies the tile.
// 5. Every raster of make-app-icons.mjs is what it draws from the app's assets/logo.svg today (no stale icon).
// 7. Every Expo app's config (app.json / app.config.js) names the generator's files for icon, android.adaptiveIcon.
//    {foreground,background,monochrome}Image and web.favicon.
// 8. Every Windows .ico (ICO_TARGETS; in a sibling repo PLAIN_ICOS, where present) has every size of ICO_SIZES, drawn from
//    the mark: Windows shrinks a larger picture, blurred, for a size that is missing (20 px in the notification area at 125 %).
// 6. Every app with an assets/logo.svg is in make-app-icons.mjs APPS and has every scenario of the full set (iOS,
//    Android foreground/background/monochrome, desktop, favicons 16/32, Apple touch, web 192/512), shipped or not.
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { APPS, CRISP_BELOW, ICO_SIZES, ICO_TARGETS, ICON_TARGETS, drawMark, iconSet, parseMark } from './make-app-icons.mjs';

export const SUITE_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const STANDARD_M = 'M 58 70 L 58 40 L 68 54 L 78 40 L 78 70';
/** A corner pixel at or under this alpha counts as transparent (antialiasing may leave a trace). */
export const CORNER_ALPHA_MAX = 16;
/** Android's adaptive-icon safe zone: a circle 66 dp across on the 108 dp foreground. */
export const SAFE_ZONE = 66 / 108;
/** The Android adaptive foregrounds and monochrome layers. */
export const ADAPTIVE_FOREGROUNDS = ICON_TARGETS.filter(([, , cut]) => cut === 'foreground' || cut === 'monochrome').map(([, file]) => file);
/** The iOS, watchOS and Apple touch icons: the square cut, opaque RGB. */
export const IOS_ICONS = ICON_TARGETS.filter(([, , cut]) => cut === 'square').map(([, file]) => file);
/** The rounded rasters: MindSuite Desktop's icon (every app's desktop app since the Tauri shells were retired), the favicons and web pictures. */
export const DESKTOP_ICONS = ['Desktop/assets/icon.png', ...ICON_TARGETS.filter(([, , cut]) => cut === 'rounded').map(([, file]) => file)];

/** Where a sibling repo keeps its Windows icon, drawn with make-app-icons.mjs --ico. */
export const PLAIN_ICOS = ['assets/icons/windows/icon.ico', 'Windows/Resources/App.ico'];

/** Every copy of each app's mark, its own assets/logo.svg first: the square cut, the web copy, Desktop's picker copy, in-app copies. */
export const MARKS = {
  AcctMind: ['AcctMind/assets/logo.svg', 'AcctMind/assets/logo-square.svg', 'Desktop/assets/apps/acctmind.svg'],
  CalMind: ['CalMind/assets/logo.svg', 'Desktop/assets/apps/calmind.svg', 'CalMind/apps/app/src/Logo.tsx', 'MealMind/app/src/Logo.tsx'],
  MealMind: ['MealMind/assets/logo.svg', 'Desktop/assets/apps/mealmind.svg', 'MealMind/app/app.json'],
  PlanMind: ['PlanMind/assets/logo.svg', 'PlanMind/assets/logo-square.svg', 'PlanMind/server/public/PlanMind/icon.svg', 'Desktop/assets/apps/planmind.svg'],
  ReadMind: ['ReadMind/assets/logo.svg', 'ReadMind/assets/logo-square.svg'],
  TaskMind: ['TaskMind/assets/logo.svg', 'TaskMind/assets/logo-square.svg', 'TaskMind/server/public/TaskMind/icon.svg', 'Desktop/assets/apps/taskmind.svg', 'TaskMind/apps/app/src/shell/Mark.tsx'],
};
/** Every mark that must end in the standard M. */
export const MONOGRAMS = Object.values(MARKS).flat();
/** The marks whose M is joined from a curve rather than started with its own M (CalMind's one-stroke CM). */
export const JOINED = new Set(MARKS.CalMind);

/** Decode an 8-bit PNG to { width, height, type, trns, alpha(x, y), rgba(x, y) }. */
export function decodePng(bytes) {
  if (bytes.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let width = 0, height = 0, depth = 0, type = 0, palette = null, trns = null;
  const data = [];
  for (let at = 8; at < bytes.length;) {
    const length = bytes.readUInt32BE(at), kind = bytes.toString('ascii', at + 4, at + 8), body = bytes.subarray(at + 8, at + 8 + length);
    if (kind === 'IHDR') { width = body.readUInt32BE(0); height = body.readUInt32BE(4); depth = body[8]; type = body[9]; if (body[12]) throw new Error('interlaced PNG'); }
    else if (kind === 'PLTE') palette = body;
    else if (kind === 'tRNS') trns = body;
    else if (kind === 'IDAT') data.push(body);
    at += 12 + length;
  }
  if (depth !== 8) throw new Error(`PNG bit depth ${depth} is not supported`);
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  if (!channels) throw new Error(`PNG colour type ${type} is not supported`);
  const raw = inflateSync(Buffer.concat(data)), stride = width * channels, rows = [];
  let previous = Buffer.alloc(stride);
  for (let y = 0, p = 0; y < height; y++) {
    const filter = raw[p++], line = Buffer.from(raw.subarray(p, p + stride));
    p += stride;
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? line[i - channels] : 0, b = previous[i], c = i >= channels ? previous[i - channels] : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      line[i] = (line[i] + add) & 255;
    }
    rows.push(line);
    previous = line;
  }
  const alpha = (x, y) => {
    const row = rows[y];
    if (type === 6) return row[x * 4 + 3];
    if (type === 4) return row[x * 2 + 1];
    if (type === 3) return trns && row[x] < trns.length ? trns[row[x]] : 255;
    return 255; // grey or RGB without alpha: opaque (a tRNS colour key is not used by these icons)
  };
  const rgba = (x, y) => {
    const row = rows[y];
    if (type === 6) return [...row.subarray(x * 4, x * 4 + 4)];
    if (type === 2) return [row[x * 3], row[x * 3 + 1], row[x * 3 + 2], 255];
    if (type === 3) return [palette[row[x] * 3], palette[row[x] * 3 + 1], palette[row[x] * 3 + 2], alpha(x, y)];
    const grey = row[x * channels];
    return [grey, grey, grey, alpha(x, y)];
  };
  return { width, height, type, trns: Boolean(trns), alpha, rgba };
}

/** Re-encode a PNG as 8-bit RGB (colour type 2, no alpha channel), compositing any translucency onto `background`. */
export function opaqueRgbPng(bytes, background = '#111111') {
  const image = decodePng(bytes);
  const under = [1, 3, 5].map((i) => parseInt(background.slice(i, i + 2), 16));
  const raw = Buffer.alloc(image.height * (1 + image.width * 3));
  for (let y = 0, p = 0; y < image.height; y++) {
    raw[p++] = 0;
    for (let x = 0; x < image.width; x++) {
      const [r, g, b, a] = image.rgba(x, y);
      for (const [c, u] of [[r, under[0]], [g, under[1]], [b, under[2]]]) raw[p++] = Math.round((c * a + u * (255 - a)) / 255);
    }
  }
  const chunk = (kind, body) => {
    const out = Buffer.alloc(12 + body.length);
    out.writeUInt32BE(body.length, 0);
    out.write(kind, 4, 'ascii');
    body.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(image.width, 0); ihdr.writeUInt32BE(image.height, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([bytes.subarray(0, 8), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/** The frames of an .ico as { width, height, alpha(x, y) }; a BMP frame's alpha is read when it has 32 bits. */
export function decodeIco(bytes) {
  if (bytes.readUInt16LE(0) !== 0 || bytes.readUInt16LE(2) !== 1) throw new Error('not an ICO');
  const frames = [];
  for (let i = 0; i < bytes.readUInt16LE(4); i++) {
    const entry = 6 + i * 16, size = bytes.readUInt32LE(entry + 8), offset = bytes.readUInt32LE(entry + 12);
    const body = bytes.subarray(offset, offset + size);
    if (body.readUInt32BE(0) === 0x89504e47) { frames.push(decodePng(body)); continue; }
    const header = body.readUInt32LE(0), width = body.readInt32LE(4), height = body.readInt32LE(8) / 2, bits = body.readUInt16LE(14);
    frames.push({ width, height, alpha: bits === 32 ? (x, y) => body[header + ((height - 1 - y) * width + x) * 4 + 3] : () => 255 });
  }
  return frames;
}

const corners = (image) => [[0, 0], [image.width - 1, 0], [0, image.height - 1], [image.width - 1, image.height - 1]].map(([x, y]) => image.alpha(x, y));

function tracked(root) {
  const listed = spawnSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' });
  if (listed.status === 0) return listed.stdout.split('\0').filter(Boolean);
  return null;
}

/** The desktop raster icons under `root` that exist. */
export function desktopIcons(root = SUITE_ROOT) {
  return DESKTOP_ICONS.filter((f) => existsSync(join(root, f)));
}

export function iconProblems(root = SUITE_ROOT, files = desktopIcons(root)) {
  const problems = [];
  if (!files.length) problems.push('no desktop icon found to check');
  for (const file of files) {
    let frames;
    try {
      const bytes = readFileSync(join(root, file));
      frames = file.endsWith('.ico') ? decodeIco(bytes) : [decodePng(bytes)];
    } catch (error) { problems.push(`${file}: ${error.message}`); continue; }
    if (file.endsWith('.ico')) {
      const sizes = frames.map((f) => f.width);
      for (const want of [16, 32, 48, 256]) if (!sizes.includes(want)) problems.push(`${file}: no ${want}px frame`);
    }
    for (const frame of frames) {
      const alpha = corners(frame);
      if (alpha.some((a) => a > CORNER_ALPHA_MAX)) {
        problems.push(`${file}: the ${frame.width}px image has opaque corners (alpha ${alpha.join(', ')}); desktop icons use the rounded cut`);
      }
    }
  }
  return problems;
}

/** The tracked iOS icons of IOS_ICONS. */
export function iosIcons(root = SUITE_ROOT, files = IOS_ICONS) {
  const tracked_ = tracked(root) ?? [];
  return files.filter((f) => tracked_.includes(f));
}

/** The tracked Android adaptive foregrounds of ADAPTIVE_FOREGROUNDS. */
export function adaptiveForegrounds(root = SUITE_ROOT, files = ADAPTIVE_FOREGROUNDS) {
  const tracked_ = tracked(root) ?? [];
  return files.filter((f) => tracked_.includes(f));
}

export function mobileProblems(root = SUITE_ROOT, ios = iosIcons(root), foregrounds = adaptiveForegrounds(root)) {
  const problems = [];
  for (const file of ios) {
    let image;
    try { image = decodePng(readFileSync(join(root, file))); } catch (error) { problems.push(`${file}: ${error.message}`); continue; }
    if (![0, 2].includes(image.type) || image.trns) {
      problems.push(`${file}: has an alpha channel (PNG colour type ${image.type}${image.trns ? ' with tRNS' : ''}); iOS icons must be opaque RGB`);
    }
  }
  for (const file of foregrounds) {
    let image;
    try { image = decodePng(readFileSync(join(root, file))); } catch (error) { problems.push(`${file}: ${error.message}`); continue; }
    const centre = image.width / 2, radius = (image.width * SAFE_ZONE) / 2;
    let worst = 0;
    for (let y = 0; y < image.height; y++) {
      for (let x = 0; x < image.width; x++) {
        if (image.alpha(x, y) > CORNER_ALPHA_MAX) worst = Math.max(worst, Math.hypot(x + 0.5 - centre, y + 0.5 - centre));
      }
    }
    if (worst > radius + 1) {
      problems.push(`${file}: the ${image.width}px foreground draws ${worst.toFixed(1)}px from the centre; Android's safe zone ends at ${radius.toFixed(1)}px`);
    }
  }
  return problems;
}

const drawingsOf = (text) => [...text.matchAll(/(?:\bd="|setAttribute\('d', '|\?\? "|"markPath": ")([^"']+)/g)].map((m) => m[1].trim());

export function monogramProblems(root = SUITE_ROOT, marks = MARKS) {
  const problems = [];
  const tail = STANDARD_M.replace(/^M /, '');
  for (const files of Object.values(marks)) {
    let canonical = null;
    files.forEach((file, index) => {
      const path = join(root, file);
      if (!existsSync(path)) { problems.push(`${file}: missing`); return; }
      const drawings = drawingsOf(readFileSync(path, 'utf8'));
      if (drawings.length !== 1) { problems.push(`${file}: expected one mark path, found ${drawings.length}`); return; }
      const d = drawings[0];
      if (index === 0) canonical = d;
      const joined = JOINED.has(file) && new RegExp(` A [\\d. ]+ ${tail}$`).test(d);
      if (!d.endsWith(` ${STANDARD_M}`) && !joined) problems.push(`${file}: the M is not the suite's short M (${STANDARD_M}): ${d}`);
      else if (canonical !== null && d !== canonical) problems.push(`${file}: draws ${d}, not ${files[0]}'s ${canonical}`);
    });
  }
  return problems;
}

/** The largest difference in any channel between a decoded image and drawMark's pixels (colour weighted by alpha); stops past `slack`. */
function difference(image, want, size, slack) {
  let worst = 0;
  for (let y = 0; y < size && worst <= slack; y++) {
    for (let x = 0; x < size; x++) {
      const p = (y * size + x) * 4, a = want[p + 3], got = image.rgba(x, y);
      const expect = [0, 1, 2].map((c) => Math.round(Math.min(1, a ? want[p + c] / a : 0) * 255));
      const alpha = Math.round(Math.min(1, a) * 255);
      worst = Math.max(worst, Math.abs(got[3] - alpha), ...(alpha ? expect.map((v, c) => Math.abs(v - got[c]) * (alpha / 255)) : []));
      if (worst > slack) break;
    }
  }
  return worst;
}

/** Windows icons that miss a size of ICO_SIZES, or hold a picture make-app-icons.mjs does not draw from the app's mark today. */
export function icoProblems(root = SUITE_ROOT, targets = ICO_TARGETS, slack = 2) {
  const problems = [];
  for (const [app, file] of targets) {
    let frames;
    try { frames = decodeIco(readFileSync(join(root, file))); } catch (error) { problems.push(`${file}: ${error.message}`); continue; }
    const sizes = frames.map((f) => f.width), missing = ICO_SIZES.filter((size) => !sizes.includes(size));
    if (missing.length) { problems.push(`${file}: no ${missing.join(', ')} px picture; run node tools/make-app-icons.mjs`); continue; }
    const mark = parseMark(readFileSync(join(root, app, 'assets/logo.svg'), 'utf8'));
    for (const frame of frames) {
      const size = frame.width;
      if (!frame.rgba || difference(frame, drawMark(mark, 'rounded', size, size < CRISP_BELOW), size, slack) > slack) {
        problems.push(`${file}: the ${size}px picture is not what make-app-icons.mjs draws from ${app ? `${app}/` : ''}assets/logo.svg`);
      }
    }
  }
  return problems;
}

/** Rasters that are not what tools/make-app-icons.mjs draws from their app's assets/logo.svg today (each channel within `slack`). */
export function staleRasters(root = SUITE_ROOT, targets = ICON_TARGETS, slack = 2) {
  const problems = [];
  for (const [app, file, cut, size] of targets) {
    let image;
    try { image = decodePng(readFileSync(join(root, file))); } catch (error) { problems.push(`${file}: ${error.message}`); continue; }
    if (image.width !== size || image.height !== size) { problems.push(`${file}: ${image.width}x${image.height}, not ${size}px; run node tools/make-app-icons.mjs`); continue; }
    const want = drawMark(parseMark(readFileSync(join(root, app, 'assets/logo.svg'), 'utf8')), cut, size);
    if (difference(image, want, size, slack) > slack) problems.push(`${file}: not what make-app-icons.mjs draws from ${app}/assets/logo.svg; run node tools/make-app-icons.mjs ${app}`);
  }
  return problems;
}

/** Apps with a mark that miss APPS, and every scenario of an app's full set that has no file. */
export function scenarioProblems(root = SUITE_ROOT, apps = APPS, scan = true) {
  const problems = [];
  for (const entry of scan ? readdirSync(root, { withFileTypes: true }) : []) {
    if (entry.isDirectory() && existsSync(join(root, entry.name, 'assets/logo.svg')) && !apps[entry.name]) {
      problems.push(`${entry.name}: has assets/logo.svg but no icon set; add it to APPS in tools/make-app-icons.mjs`);
    }
  }
  for (const [app, [layout, dir]] of Object.entries(apps)) {
    for (const [scenario, file] of iconSet(layout)) {
      if (!existsSync(join(root, dir, file))) problems.push(`${app}: no ${scenario} icon (${dir}/${file}); run node tools/make-app-icons.mjs ${app}`);
    }
  }
  return problems;
}

/** What each Expo config key must point at: the generator's file for that app. */
const EXPO_KEYS = [
  ['icon', 'icon.png'], ['foregroundImage', 'android-icon-foreground.png'], ['backgroundImage', 'android-icon-background.png'],
  ['monochromeImage', 'android-icon-monochrome.png'], ['favicon', 'favicon.png'],
];

/** Each Expo app's config (app.json or app.config.js) must name the generator's files for icon, adaptive layers and favicon. */
export function expoConfigProblems(root = SUITE_ROOT, apps = APPS, targets = ICON_TARGETS) {
  const problems = [];
  for (const [app, [layout, dir]] of Object.entries(apps)) {
    if (layout !== 'expo') continue;
    const base = dirname(dir), config = ['app.json', 'app.config.js'].map((f) => posix.join(base, f)).find((f) => existsSync(join(root, f)));
    if (!config) { problems.push(`${app}: no app.json or app.config.js in ${base}`); continue; }
    const text = readFileSync(join(root, config), 'utf8');
    for (const [key, name] of EXPO_KEYS) {
      const found = [...text.matchAll(new RegExp(`["']?\\b${key}["']?\\s*:\\s*['"]([^'"]+)['"]`, 'g'))].map((m) => m[1]);
      if (found.length !== 1) { problems.push(`${config}: expected one ${key}, found ${found.length}`); continue; }
      const want = `${dir}/${name}`;
      if (!targets.some(([a, f]) => a === app && f === want)) problems.push(`${config}: ${key} wants ${want}, which make-app-icons.mjs does not draw for ${app}`);
      else if (posix.join(base, found[0]) !== want) problems.push(`${config}: ${key} is ${found[0]}, not ./${want.slice(base.length + 1)}`);
    }
  }
  return problems;
}

/** All four checks over a plain-layout repo whose mark is <repo>/assets/logo.svg and set is <repo>/assets/icons. */
export function repoProblems(repo) {
  const root = resolve(repo), name = '';
  if (!existsSync(join(root, 'assets/logo.svg'))) return [`${root}: no assets/logo.svg`];
  const apps = { [name]: ['plain', 'assets/icons'] };
  const targets = iconSet('plain').map(([, file, cut, size]) => [name, `assets/icons/${file}`, cut, size]);
  const present = (cuts) => targets.filter(([, f, cut]) => cuts.includes(cut) && existsSync(join(root, f))).map(([, f]) => f);
  const scenarios = scenarioProblems(root, apps, false);
  const problems = [...scenarios, ...iconProblems(root, present(['rounded'])), ...mobileProblems(root, present(['square']), present(['foreground', 'monochrome'])),
    ...(scenarios.length ? [] : staleRasters(root, targets)),
    ...icoProblems(root, PLAIN_ICOS.filter((f) => existsSync(join(root, f))).map((f) => [name, f]))];
  return problems.map((p) => `${root}: ${p}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1] && process.argv[2] === '--root') {
  const repo = process.argv[3];
  if (!repo) { console.error('usage: check-icons.mjs --root <repo>'); process.exit(2); }
  const problems = repoProblems(repo);
  for (const problem of problems) console.error(`check-icons: ${problem}`);
  if (problems.length) process.exit(1);
  console.log(`check-icons: ${resolve(repo)}: all ${iconSet().length} scenarios present and correct`);
} else if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const scenarios = scenarioProblems();
  const problems = [...scenarios, ...iconProblems(), ...monogramProblems(), ...expoConfigProblems(), ...mobileProblems(), ...(scenarios.length ? [] : staleRasters()), ...icoProblems()];
  for (const problem of problems) console.error(`check-icons: ${problem}`);
  if (problems.length) process.exit(1);
  console.log(`check-icons: ${desktopIcons().length} rounded icons have transparent corners; ${MONOGRAMS.length} monograms draw the short M; `
    + `${Object.keys(APPS).length} apps have all ${iconSet().length} scenarios; ${iosIcons().length} iOS icons are opaque RGB; ${adaptiveForegrounds().length} Android foregrounds stay in the safe zone; ${ICON_TARGETS.length} rasters match their marks`);
}
