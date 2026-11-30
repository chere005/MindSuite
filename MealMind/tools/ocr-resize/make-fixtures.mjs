// Regenerates the OCR resize fixtures in app/test/fixtures/ocr/ from the
// committed 12 MP photo, one per platform resampler, each at exactly
// resizeTarget() (PHOTO_MAX_SIDE, @mind/core/ocr engine.ts):
//   <id>.ios.jpg      resample.swift ios      (UIKit draw + jpegData stand-in)
//   <id>.android.jpg  resample.swift android  (createScaledBitmap bilinear stand-in)
//   <id>.web.png      chromium.cjs in Electron (the browser and MindSuite Desktop)
// macOS only (swiftc, ImageIO); Electron from ../../Desktop (npm ci there first).
// Usage: node tools/ocr-resize/make-fixtures.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = resolve(here, '../../app/test/fixtures/ocr');
const electron = resolve(here, '../../../Desktop/node_modules/.bin/electron');
const id = 'photo-recipe-hand-noteworthy-12mp';
// resizeTarget(4032, 3024) and PHOTO_JPEG_QUALITY (the fixture test checks both).
const [width, height, quality] = [2560, 1920, 0.95];

const bin = join(mkdtempSync(join(tmpdir(), 'ocr-resize-')), 'resample');
execFileSync('swiftc', ['-O', '-o', bin, join(here, 'resample.swift')], { stdio: 'inherit' });
const source = join(fixtures, `${id}.jpg`);
for (const kind of ['ios', 'android']) execFileSync(bin, [kind, source, join(fixtures, `${id}.${kind}.jpg`), String(width), String(height), String(quality)], { stdio: 'inherit' });
execFileSync(electron, [join(here, 'chromium.cjs'), source, join(fixtures, `${id}.web.png`), String(width), String(height)], { stdio: 'inherit' });
console.log(`wrote ${id}.{ios.jpg,android.jpg,web.png}`);
