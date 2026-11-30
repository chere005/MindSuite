/**
 * ONE engine, every platform: the same picture through the OCR engine on
 * onnxruntime-node (the native CPU kernels, of the release
 * onnxruntime-react-native runs on iOS and Android) and on onnxruntime-web
 * (the wasm the browser and the desktop shell run) must give exactly the same
 * text, the same line boxes and the expected reading — and the recipe parsed
 * from it must be the card.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { createOcrEngine, parseRecipeImport, type OcrEngine, type PageReading } from '@calmind/core';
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
