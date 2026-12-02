import { readFile, writeFile, mkdtemp, copyFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SAFE_ZONE, opaqueRgbPng } from '../../tools/check-icons.mjs';

// assets/logo.svg owns the mark; the square mobile cut and every export follow it.
// Desktop icons (Windows .ico, macOS .icns, the Linux/window PNGs) come from the rounded cut, so their corners are
// transparent; only iOS and Android get the full-bleed square, because those systems mask icons themselves.
// iOS icons are re-encoded without an alpha channel (App Store Connect refuses one), and Android's adaptive foreground
// is its own cut: the bare mark inside the 66/108 safe zone on a transparent canvas, over the #111111 background layer.
// node tools/check-icons.mjs at the suite root checks all of this.
const root = fileURLToPath(new URL('..', import.meta.url));
const at = (name) => path.join(root, name);
const rounded = await readFile(at('assets/logo.svg'), 'utf8');
const mark = rounded.match(/<path\b[^>]*\bd="([^"]+)"[^>]*\bstroke="(#[a-f\d]{6})"/i);
if (!mark) throw new Error('assets/logo.svg must contain the canonical path and stroke colour.');
const [, drawing, colour] = mark;
function replaceOne(source, pattern, replacement) {
  if ((source.match(pattern) ?? []).length !== 1) throw new Error('Expected exactly one logo definition.');
  return source.replace(pattern, replacement);
}
function normalizedIcns(bytes) {
  if (bytes.length < 8 || bytes.toString('ascii', 0, 4) !== 'icns' || bytes.readUInt32BE(4) !== bytes.length) {
    throw new Error('Invalid generated ICNS header.');
  }
  const chunks = [];
  for (let offset = 8; offset < bytes.length;) {
    if (bytes.length - offset < 8) throw new Error('Truncated generated ICNS chunk.');
    const length = bytes.readUInt32BE(offset + 4);
    if (length < 8 || length > bytes.length - offset) throw new Error('Invalid generated ICNS chunk length.');
    chunks.push(bytes.subarray(offset, offset + length));
    offset += length;
  }
  if (!chunks.length) throw new Error('Generated ICNS contains no image chunks.');
  // Tauri emits chunks from an unordered map. Change only their order, retaining every encoded payload.
  chunks.sort((a, b) => Buffer.compare(a.subarray(0, 4), b.subarray(0, 4)) || Buffer.compare(a, b));
  return Buffer.concat([bytes.subarray(0, 8), ...chunks]);
}

let square = await readFile(at('assets/logo-square.svg'), 'utf8');
square = replaceOne(square, /\bd="[^"]+"/g, `d="${drawing}"`);
square = replaceOne(square, /\bstroke="#[a-f\d]{6}"/gi, `stroke="${colour}"`);
const MARK = 'apps/app/src/shell/Mark.tsx';
let mark = await readFile(at(MARK), 'utf8');
mark = replaceOne(mark, /\bd="[^"]+"/g, `d="${drawing}"`);
mark = replaceOne(mark, /\bstroke="#[a-f\d]{6}"/gi, `stroke="${colour}"`);

// The mark spans x 9.5..82.5 and y 21.5..74.5 (stroke 9, round caps); its farthest points (the T's left end and the
// M's foot, caps included) sit 32+22 off its centre (46, 48) plus the 4.5 cap radius. Scale that into the safe circle,
// with a pixel of margin at 432 px, and centre it on the 108 unit canvas.
const reach = Math.hypot(32, 22) + 4.5;
const scale = ((108 * SAFE_ZONE) / 2 - 0.5) / reach;
const foreground = `<svg xmlns="http://www.w3.org/2000/svg" width="108" height="108" viewBox="0 0 108 108">
  <path transform="translate(54 54) scale(${scale.toFixed(4)}) translate(-46 -48)" d="${drawing}"
        fill="none" stroke="${colour}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
</svg>
`;

const work = await mkdtemp(path.join(tmpdir(), 'TaskMind-icons-'));
try {
  // Tauri renders SVG directly; only mobile icons use the full-bleed cut.
  await writeFile(path.join(work, 'mobile.svg'), square);
  await writeFile(path.join(work, 'foreground.svg'), foreground);
  // The CLI's JS entry, not .bin/tauri: on Windows that is a shell shim node cannot run.
  const cli = at('native/node_modules/@tauri-apps/cli/tauri.js');
  for (const [input, output] of [[at('assets/logo.svg'), 'desktop'], [path.join(work, 'mobile.svg'), 'mobile'], [path.join(work, 'foreground.svg'), 'foreground']]) {
    const result = spawnSync(process.execPath, [cli, 'icon', input, '--output', path.join(work, output), '--ios-color', '#111111'], { cwd: root, stdio: 'inherit' });
    if (result.error || result.status !== 0) throw result.error ?? new Error('Tauri icon generation failed.');
  }
  // Retain the platform formats this repo ships; unrelated generated formats stay in the scratch directory.
  const listed = spawnSync('git', ['ls-files', '-z', '--', 'native/src-tauri/icons'], { cwd: root, encoding: 'utf8' });
  if (listed.error || listed.status !== 0) throw listed.error ?? new Error('Could not list the tracked icon formats.');
  const files = listed.stdout.split('\0').filter(Boolean);
  if (!files.length) throw new Error('No tracked native icons found.');
  const exports = files.map((file) => {
    const relative = file.slice('native/src-tauri/icons/'.length);
    const cut = /^android\/.*\/ic_launcher_foreground\.png$/.test(relative) ? 'foreground' : /^(ios|android)\//.test(relative) ? 'mobile' : 'desktop';
    return { source: path.join(work, cut, relative), target: at(file) };
  });
  // Check the complete generated set before replacing any shipped asset.
  for (const item of exports) {
    const bytes = await readFile(item.source);
    if (path.extname(item.source) === '.icns') await writeFile(item.source, normalizedIcns(bytes));
    if (/[\\/]ios[\\/][^\\/]+\.png$/.test(item.source)) await writeFile(item.source, opaqueRgbPng(bytes, '#111111'));
  }
  await writeFile(at('assets/logo-square.svg'), square);
  await writeFile(at('server/public/TaskMind/icon.svg'), rounded);
  // MindSuite Desktop's app picker shows the same rounded cut.
  await writeFile(path.join(root, '..', 'Desktop/assets/apps/taskmind.svg'), rounded);
  await writeFile(at(MARK), mark);
  for (const item of exports) await copyFile(item.source, item.target);
  // The Expo app's icons are the same cuts: the 1024 px iOS icon, the adaptive foreground and the 64 px favicon.
  for (const [from, to] of [['ios/AppIcon-512@2x.png', 'icon.png'], ['android/mipmap-xxxhdpi/ic_launcher_foreground.png', 'android-icon-foreground.png'], ['64x64.png', 'favicon.png']]) {
    await copyFile(at(`native/src-tauri/icons/${from}`), at(`apps/app/assets/${to}`));
  }
  console.log(`Updated TaskMind's web mark and ${exports.length} native icon assets.`);
} finally {
  await rm(work, { recursive: true, force: true });
}
