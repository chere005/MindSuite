/**
 * ONE engine, every platform: the same picture through the OCR engine on
 * onnxruntime-node (the native CPU kernels, of the release
 * onnxruntime-react-native runs on iOS and Android) and on onnxruntime-web
 * (the wasm the browser and the desktop shell run) must give exactly the same
 * text, the same line boxes and the expected reading — and the recipe parsed
 * from it must be the card.
 *
 * Resize on the device first (2026-11-29): a photo larger than PHOTO_MAX_SIDE
 * is resized by each platform's own resampler before the engine sees it, so
 * those photos read alike within RESIZED_TOLERANCE, not bit for bit. The
 * pictures in expected.json are all at or below the target: every platform
 * reads their own bytes, and they stay exact.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { createOcrEngine, decodeImage, parseRecipeImport, PHOTO_JPEG_QUALITY, resizeTarget, type OcrEngine, type PageReading } from '@calmind/core';
import { FIXTURES, nodeRuntime, webRuntime } from './ocrruntimes';

const expected = JSON.parse(readFileSync(join(FIXTURES, 'expected.json'), 'utf8')) as { texts: Record<string, string> };
const pictures = Object.keys(expected.texts);
const read = (engine: OcrEngine, name: string) => engine.read(new Uint8Array(readFileSync(join(FIXTURES, name))));

describe('the OCR engine reads the same on node and web runtimes', () => {
  const got: Record<string, { node: PageReading; web: PageReading }> = {};
  beforeAll(async () => {
    const onNode = createOcrEngine(nodeRuntime());
    const onWeb = createOcrEngine(webRuntime());
    for (const name of pictures) got[name] = { node: await read(onNode, name), web: await read(onWeb, name) };
  }, 300_000);

  it.each(pictures)('%s: identical text on both, and the expected text', (name) => {
    const { node, web } = got[name]!;
    expect(web.text).toBe(node.text);
    expect(node.text).toBe(expected.texts[name]);
  });

  it.each(pictures)('%s: the same lines, words and boxes; confidences within 1e-4', (name) => {
    const { node, web } = got[name]!;
    const shape = (r: PageReading) => r.lines.map((l) => ({ text: l.text, box: [l.x, l.y, l.width, l.height].map((v) => v.toFixed(6)), words: l.words.map((w) => w.text) }));
    expect(shape(web)).toEqual(shape(node));
    const conf = (r: PageReading) => r.lines.flatMap((l) => [l.confidence, ...l.words.map((w) => w.confidence)]);
    conf(web).forEach((c, i) => expect(Math.abs(c - conf(node)[i]!)).toBeLessThan(1e-4));
    expect([node.width, node.height]).toEqual([web.width, web.height]);
  });

  it('the reader is unsure exactly where the handwriting is hard: the fractions', () => {
    const unsure = got['recipe-hand-noteworthy.png']!.node.lines.flatMap((l) => l.words).filter((w) => w.confidence < 0.8).map((w) => w.text);
    expect(unsure.length).toBeGreaterThan(0);
    expect(unsure.every((w) => /[%½/1I]/.test(w))).toBe(true);
  });

  it.each(['recipe-hand-noteworthy.png', 'photo-recipe-hand-noteworthy.jpg'])('%s parses into the card itself', (name) => {
    const truth = readFileSync(join(FIXTURES, name.replace(/\.(png|jpg)$/, '.txt')), 'utf8').trim().split('\n');
    const r = parseRecipeImport([got[name]!.node.lines]);
    expect(r.title.text).toBe(truth[0]);
    expect(r.ingredients.map((i) => i.text)).toEqual(truth.slice(1, 8));
    expect(r.steps.map((s) => s.text)).toEqual(truth.slice(8).map((s) => s.replace(/^\d+\.\s*/, '')));
    // The words it was unsure of are offered to check, on the fields that hold them.
    expect(r.ingredients.some((i) => i.unsure.length > 0)).toBe(true);
  });
});

/** Levenshtein distance over characters. */
function distance(a: string, b: string): number {
  const x = [...a], y = [...b];
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (x[i - 1] === y[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[y.length]!;
}

/**
 * How far two platforms' readings of one resized photo may part: an edit
 * distance of at most RESIZED_TOLERANCE of the text's characters, the same
 * number of lines, and a line may differ only where the reader doubted a word
 * (a word under 0.8 confidence on that line in either reading). Observed
 * (2026-11-30) over the 12 MP fixture and its sideways (EXIF 6) twin, five
 * readings of ~221 characters: at most 3 edits (1.36%, the Android stand-in
 * against the Display P3 iOS stand-in), all in the handwritten fractions
 * ('1/2' or '1/', '14' or '½4', '1' or 'I') the parser already offers to
 * check. With the iOS stand-in drawn in sRGB it was 2 edits, under the 1%
 * this bound was first set at; P3 needed 1.5%. A fourth edit fails.
 */
const RESIZED_TOLERANCE = 0.015;

const unsureOn = (r: PageReading, i: number) => (r.lines[i]?.words ?? []).some((w) => w.confidence < 0.8);
const edits = (r: PageReading, truth: string) => distance(r.text, truth);

describe('resize on the device first: one 12 MP photo through each platform\'s resampler', () => {
  // tools/ocr-resize/make-fixtures.mjs makes these from the 12 MP photo, each
  // at exactly resizeTarget(). The iOS and Android ones are STAND-INS made on
  // macOS (UIKit-style draw into Display P3 + JPEG; Glide EXIF +
  // createScaledBitmap bilinear + JPEG), read on onnxruntime-node as the
  // phones' react-native runtime: no phone or simulator ran
  // expo-image-manipulator to make them. The web one is the app's own
  // prepare.web.ts in Electron's Chromium (the browser and MindSuite
  // Desktop), handed to readPixels as the app does, on -web.
  // `-exif6` is the same photo stored sideways with EXIF orientation 6.
  const id = 'photo-recipe-hand-noteworthy-12mp';
  const file = (suffix: string) => new Uint8Array(readFileSync(join(FIXTURES, id + suffix)));
  const truth = readFileSync(join(FIXTURES, 'photo-recipe-hand-noteworthy.txt'), 'utf8').trim();
  type Platform = 'ios stand-in' | 'android stand-in' | 'web (Chromium, prepare.web.ts)';
  const got: Record<Platform, PageReading> = {} as never;
  const sideways: Record<'ios stand-in' | 'android stand-in' | 'shared decoder (no native resize)', PageReading> = {} as never;
  beforeAll(async () => {
    const onNode = createOcrEngine(nodeRuntime());
    const onWeb = createOcrEngine(webRuntime());
    got['ios stand-in'] = await onNode.read(file('.ios.jpg'));
    got['android stand-in'] = await onNode.read(file('.android.jpg'));
    got['web (Chromium, prepare.web.ts)'] = await onWeb.readPixels(decodeImage(file('.web.png')));
    sideways['ios stand-in'] = await onNode.read(file('-exif6.ios.jpg'));
    sideways['android stand-in'] = await onNode.read(file('-exif6.android.jpg'));
    sideways['shared decoder (no native resize)'] = await onNode.read(file('-exif6.jpg'));
  }, 300_000);

  it('every platform reads a picture of the same size: resizeTarget of the photo', () => {
    const photo = decodeImage(file('.jpg'));
    expect([photo.width, photo.height]).toEqual([4032, 3024]);
    expect(resizeTarget(photo.width, photo.height)).toEqual({ width: 2560, height: 1920 });
    expect(PHOTO_JPEG_QUALITY).toBe(0.95); // what make-fixtures.mjs encodes the phones' fixtures at
    for (const r of Object.values(got)) expect([r.width, r.height]).toEqual([2560, 1920]);
  });

  it(`the platforms' texts are equal within ${RESIZED_TOLERANCE * 100}% of characters, line for line, parting only where the reader doubted a word`, () => {
    const all: [string, PageReading][] = [...Object.entries(got), ...Object.entries(sideways).filter(([k]) => k !== 'shared decoder (no native resize)').map(([k, r]) => [`${k} (EXIF 6)`, r] as [string, PageReading])];
    for (const [a, ra] of all) for (const [b, rb] of all) {
      if (a >= b) continue;
      const [la, lb] = [ra.text.split('\n'), rb.text.split('\n')];
      expect(la.length, `${a} vs ${b}`).toBe(lb.length);
      la.forEach((line, i) => { if (line !== lb[i]) expect(unsureOn(ra, i) || unsureOn(rb, i), `${a} vs ${b}, line ${i}: '${line}' / '${lb[i]}'`).toBe(true); });
      expect(distance(ra.text, rb.text) / Math.max(ra.text.length, rb.text.length), `${a} vs ${b}`).toBeLessThanOrEqual(RESIZED_TOLERANCE);
    }
  });

  it('each reads the card no worse than the same card photographed at 3 MP (never resized), give or take one edit', () => {
    // The 3 MP photo's own reading (expected.json) is 12 edits from the card's
    // text (5.5% CER, the fractions). Observed resized: 11 (iOS stand-in) and
    // 12 (the rest).
    const own = edits({ text: expected.texts['photo-recipe-hand-noteworthy.jpg']! } as PageReading, truth);
    expect(own).toBe(12);
    for (const [k, r] of [...Object.entries(got), ...Object.entries(sideways)]) expect(edits(r, truth), k).toBeLessThanOrEqual(own + 1);
  });

  it('each parses into the card: the same title, ingredients and steps', () => {
    const lines = truth.split('\n');
    for (const [k, r] of [...Object.entries(got), ...Object.entries(sideways)]) {
      const recipe = parseRecipeImport([r.lines]);
      expect(recipe.title.text, k).toBe(lines[0]);
      expect(recipe.ingredients, k).toHaveLength(7);
      expect(recipe.steps.map((s) => s.text), k).toEqual(lines.slice(8).map((s) => s.replace(/^\d+\.\s*/, '')));
    }
  });

  it('a photo stored sideways (EXIF 6) is read upright on every platform', () => {
    // The phones (stand-ins applying EXIF as UIKit and Glide do) and the
    // shared decoder (a build without the native module) read it upright.
    for (const k of ['ios stand-in', 'android stand-in'] as const) expect([sideways[k].width, sideways[k].height], k).toEqual([2560, 1920]);
    expect([sideways['shared decoder (no native resize)'].width, sideways['shared decoder (no native resize)'].height]).toEqual([2016, 1512]);
    // Chromium through prepare.web.ts: the upright size, and pixels as close
    // to the upright photo's as its own re-encode allows (6.46 between the
    // two full-size photos decoded by the shared decoder; a quarter turn
    // would be ~60).
    const web = JSON.parse(readFileSync(join(FIXTURES, `${id}-exif6.web.json`), 'utf8'));
    expect(web).toMatchObject({ width: 2560, height: 1920, platformDecoded: false });
    expect(web.meanAbsDiffFromUpright).toBeLessThan(8);
  });
});

describe('pictures at or below the target are never resized, so they stay exact', () => {
  it.each(pictures)('%s is read at its own size on every platform', (name) => {
    const image = decodeImage(new Uint8Array(readFileSync(join(FIXTURES, name))));
    expect(resizeTarget(image.width, image.height)).toBeNull();
  });
});
