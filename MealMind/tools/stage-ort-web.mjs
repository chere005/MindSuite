#!/usr/bin/env node
/**
 * Copies onnxruntime-web's wasm build from node_modules into
 * app/public/<ORT_WEB_DIR>/, which the Expo web export serves beside the app
 * (the photo importer's OCR runtime; app/src/ocr/runtime.web.ts). Run before
 * every web export (`npm run export:web` and `npm run web` do). Never fetched
 * from a CDN: the app serves its own copy of the version the lockfile pins.
 *
 * Only the three files the wasm CPU backend uses are copied; the old
 * ort-* folders are removed so a stale runtime cannot ride along.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const app = join(root, 'app');
const dir = /ORT_WEB_DIR = '([^']+)'/.exec(readFileSync(join(app, 'src/ocr/ortversion.ts'), 'utf8'))?.[1];
if (!dir) throw new Error('stage-ort-web: no ORT_WEB_DIR in app/src/ocr/ortversion.ts');
// Node's own lookup, by hand: the package's exports map hides package.json.
let pkgFile = '';
for (let d = app; !pkgFile; d = dirname(d)) {
  const f = join(d, 'node_modules/onnxruntime-web/package.json');
  if (existsSync(f)) pkgFile = f;
  else if (dirname(d) === d) throw new Error('stage-ort-web: onnxruntime-web is not installed (npm install)');
}
const version = JSON.parse(readFileSync(pkgFile, 'utf8')).version;
if (dir !== `ort-${version}`) {
  throw new Error(`stage-ort-web: app/src/ocr/ortversion.ts names ${dir}, but onnxruntime-web ${version} is installed; update ORT_WEB_DIR`);
}
const from = join(dirname(pkgFile), 'dist');
const pub = join(app, 'public');
mkdirSync(pub, { recursive: true });
for (const old of readdirSync(pub)) if (/^ort-/.test(old) && old !== dir) rmSync(join(pub, old), { recursive: true, force: true });
const to = join(pub, dir);
mkdirSync(to, { recursive: true });
for (const f of ['ort.wasm.min.js', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) copyFileSync(join(from, f), join(to, f));
console.log(`staged onnxruntime-web ${version} in app/public/${dir}`);
