// Regenerates the OCR resize fixtures in app/test/fixtures/ocr/ from the
// committed 12 MP photo, one per platform resampler, each at exactly
// resizeTarget() (PHOTO_MAX_SIDE, @mind/core/ocr engine.ts):
//   <id>-exif6.jpg       resample.swift exif6: the same photo stored sideways
//                        with EXIF orientation 6 (a phone held sideways)
//   <id>[-exif6].ios.jpg      resample.swift ios      (STAND-IN: UIKit draw
//                             into Display P3 + jpegData, upright from EXIF)
//   <id>[-exif6].android.jpg  resample.swift android  (STAND-IN: Glide EXIF +
//                             createScaledBitmap bilinear)
//   <id>.web.png         the app's own prepare.web.ts in Electron's Chromium
//                        (the browser and MindSuite Desktop)
//   <id>-exif6.web.json  the same for the sideways photo: its size and its
//                        mean difference from the upright photo's pixels
// macOS only (swiftc, ImageIO); Electron from ../../Desktop (npm ci there
// first); esbuild from this workspace. Runs under the heavy lock (Electron).
// Usage: node tools/ocr-resize/make-fixtures.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const fixtures = resolve(root, 'app/test/fixtures/ocr');
const electron = resolve(root, '../Desktop/node_modules/.bin/electron');
const id = 'photo-recipe-hand-noteworthy-12mp';
// resizeTarget(4032, 3024) and PHOTO_JPEG_QUALITY (the fixture test checks both).
const [width, height, quality] = [2560, 1920, 0.95];

const tmp = mkdtempSync(join(tmpdir(), 'ocr-resize-'));
const bin = join(tmp, 'resample');
execFileSync('swiftc', ['-O', '-o', bin, join(here, 'resample.swift')], { stdio: 'inherit' });
const source = join(fixtures, `${id}.jpg`), sideways = join(fixtures, `${id}-exif6.jpg`);
execFileSync(bin, ['exif6', source, sideways, '0', '0', '0.92'], { stdio: 'inherit' });
for (const [name, from] of [[id, source], [`${id}-exif6`, sideways]]) {
  for (const kind of ['ios', 'android']) execFileSync(bin, [kind, from, join(fixtures, `${name}.${kind}.jpg`), String(width), String(height), String(quality)], { stdio: 'inherit' });
}
const bundle = join(tmp, 'prepare.web.js');
await build({ entryPoints: [join(root, 'app/src/ocr/prepare.web.ts')], bundle: true, format: 'iife', globalName: 'Prepare', platform: 'browser', target: 'chrome120', outfile: bundle, logLevel: 'warning' });
const lock = `. "${join(root, 'tools/heavy-lock.sh')}" && heavy_lock "MealMind OCR resize fixtures (Electron)" && "$@"`;
execFileSync('sh', ['-c', lock, 'sh', electron, join(here, 'chromium.cjs'), bundle, source, join(fixtures, `${id}.web.png`), sideways, join(fixtures, `${id}-exif6.web.json`)], { stdio: 'inherit' });
console.log(`wrote ${id}{,-exif6}.{ios.jpg,android.jpg}, ${id}.web.png, ${id}-exif6.{jpg,web.json}`);
