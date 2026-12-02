#!/usr/bin/env node
// The suite's desktop icons and monograms, checked from the files that ship.
//
//   node tools/check-icons.mjs            exit 1 and name every problem
//
// 1. Desktop icons are the ROUNDED cut (assets/logo.svg, rx 20): every frame of a Tauri shell's icon.ico (16 to 256 px),
//    its desktop PNGs, and MindSuite Desktop's icon.png (electron-builder makes the Windows .ico from it) must have
//    transparent corners. A full-bleed square cut there shows as a square tile on the Windows desktop. iOS and Android
//    icons stay full-bleed on purpose (the system masks them), so they are not checked here.
// 2. The short M of the monograms is one shape: `M 58 70 L 58 40 L 68 54 L 78 40 L 78 70`. Every copy of the AcctMind,
//    PlanMind, ReadMind and TaskMind marks draws exactly it. (MealMind draws it shifted right and CalMind its own joined
//    CM; neither is checked.)
// 3. iOS icons (each Tauri shell's icons/ios/*.png) carry no alpha channel at all: App Store Connect refuses a marketing
//    icon with one (ITMS-90717) even when every pixel is opaque. They must be PNG colour type 0 or 2 without tRNS.
// 4. An Android adaptive foreground (ADAPTIVE_FOREGROUNDS) is transparent outside the 66/108 safe-zone circle, because
//    the launcher masks it (a circle on many devices) and the background layer supplies the tile colour.
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync, inflateSync } from 'node:zlib';

export const SUITE_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const STANDARD_M = 'M 58 70 L 58 40 L 68 54 L 78 40 L 78 70';
/** A corner pixel at or under this alpha counts as transparent (antialiasing may leave a trace). */
export const CORNER_ALPHA_MAX = 16;
/** Android's adaptive-icon safe zone: a circle 66 dp across on the 108 dp foreground. */
export const SAFE_ZONE = 66 / 108;
/** The shells whose Android foreground is drawn inside the safe zone (make-icons.mjs renders it). */
export const ADAPTIVE_FOREGROUNDS = ['TaskMind/native/src-tauri/icons/android'];
const DESKTOP_PNGS = ['icon.png', '32x32.png', '64x64.png', '128x128.png', '128x128@2x.png'];

/** Every mark that must end in the standard M: the app's own cuts, its web copy, Desktop's picker copy, an in-app copy. */
export const MONOGRAMS = [
  'AcctMind/assets/logo.svg', 'AcctMind/assets/logo-square.svg', 'Desktop/assets/apps/acctmind.svg',
  'PlanMind/assets/logo.svg', 'PlanMind/assets/logo-square.svg', 'PlanMind/server/public/PlanMind/icon.svg', 'Desktop/assets/apps/planmind.svg',
  'ReadMind/assets/logo.svg', 'ReadMind/assets/logo-square.svg',
  'TaskMind/assets/logo.svg', 'TaskMind/assets/logo-square.svg', 'TaskMind/server/public/TaskMind/icon.svg', 'Desktop/assets/apps/taskmind.svg',
  'TaskMind/apps/app/src/shell/Mark.tsx',
];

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

/** The desktop raster icons under `root`: each Tauri shell's icon.ico and desktop PNGs, and Desktop's icon.png. */
export function desktopIcons(root = SUITE_ROOT) {
  const files = tracked(root) ?? [];
  const shells = files.filter((f) => /(^|\/)src-tauri\/icons\/icon\.ico$/.test(f)).map((f) => f.slice(0, -'icon.ico'.length));
  return [
    ...shells.flatMap((dir) => ['icon.ico', ...DESKTOP_PNGS].map((name) => dir + name)).filter((f) => existsSync(join(root, f))),
    ...['Desktop/assets/icon.png'].filter((f) => existsSync(join(root, f))),
  ];
}

export function iconProblems(root = SUITE_ROOT, files = desktopIcons(root)) {
  const problems = [];
  if (!files.some((f) => f.endsWith('.ico'))) problems.push('no Tauri icon.ico found to check');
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

/** Each Tauri shell's iOS icons. */
export function iosIcons(root = SUITE_ROOT) {
  return (tracked(root) ?? []).filter((f) => /(^|\/)src-tauri\/icons\/ios\/[^/]+\.png$/.test(f));
}

/** The Android adaptive foregrounds under ADAPTIVE_FOREGROUNDS (every density). */
export function adaptiveForegrounds(root = SUITE_ROOT, dirs = ADAPTIVE_FOREGROUNDS) {
  return (tracked(root) ?? []).filter((f) => dirs.some((d) => f.startsWith(`${d}/`)) && /\/mipmap-[^/]+\/ic_launcher_foreground\.png$/.test(f));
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

export function monogramProblems(root = SUITE_ROOT, files = MONOGRAMS) {
  const problems = [];
  for (const file of files) {
    const path = join(root, file);
    if (!existsSync(path)) { problems.push(`${file}: missing`); continue; }
    const text = readFileSync(path, 'utf8');
    const drawings = [...text.matchAll(/(?:\bd="|setAttribute\('d', ')([^"']+)/g)].map((m) => m[1].trim());
    if (drawings.length !== 1) { problems.push(`${file}: expected one mark path, found ${drawings.length}`); continue; }
    if (!drawings[0].endsWith(` ${STANDARD_M}`)) problems.push(`${file}: the M is not the suite's short M (${STANDARD_M}): ${drawings[0]}`);
  }
  return problems;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const problems = [...iconProblems(), ...monogramProblems(), ...mobileProblems()];
  for (const problem of problems) console.error(`check-icons: ${problem}`);
  if (problems.length) process.exit(1);
  console.log(`check-icons: ${desktopIcons().length} desktop icons have transparent corners; ${MONOGRAMS.length} monograms draw the short M; `
    + `${iosIcons().length} iOS icons are opaque RGB; ${adaptiveForegrounds().length} Android foregrounds stay in the safe zone`);
}
