// The engine's bookkeeping around the shared pipeline: which recogniser
// output each line read came from, so its words carry their own confidences.
import { describe, expect, it } from 'vitest';
import { PHOTO_MAX_SIDE, resizeTarget, scoreLines } from '../src/ocr/engine';
import type { OcrLine } from '../src/ocr/ppocr-core';

const line = (text: string, confidence: number, y: number): OcrLine => ({
  text, confidence, x: 0, y, width: 1, height: 0.05,
  words: text.split(' ').map((w, i) => ({ text: w, x: i * 0.2, y, width: 0.1, height: 0.05 })),
});

describe('scoreLines', () => {
  it('two lines that read alike each keep their own word confidences', () => {
    // Recogniser calls run in strip-width order, not reading order: the
    // second row's strip was read first.
    const first = line('1 tsp salt', (0.99 + 0.98 + 0.97 + 0.99 + 0.98 + 0.97 + 0.99 + 0.98) / 8, 0.1);
    const second = line('1 tsp salt', (0.31 + 0.98 + 0.97 + 0.99 + 0.98 + 0.97 + 0.99 + 0.98) / 8, 0.5);
    const scored = scoreLines([first, second], [
      { text: '1 tsp salt', confidence: second.confidence, words: [0.31, 0.98, 0.98] },
      { text: '1 tsp salt', confidence: first.confidence, words: [0.99, 0.98, 0.98] },
    ]);
    expect(scored.map((l) => l.words.map((w) => w.confidence))).toEqual([[0.99, 0.98, 0.98], [0.31, 0.98, 0.98]]);
  });

  it('identical outputs are used once each, in turn', () => {
    const a = line('Mix well', 0.9, 0.1), b = line('Mix well', 0.9, 0.3);
    const scored = scoreLines([a, b], [{ text: 'Mix well', confidence: 0.9, words: [0.8, 0.95] }, { text: 'Mix well', confidence: 0.9, words: [0.7, 0.96] }]);
    expect(scored.map((l) => l.words[0]!.confidence)).toEqual([0.8, 0.7]);
  });

  it('a line with no matching output falls back to its own confidence', () => {
    expect(scoreLines([line('Soup', 0.6, 0)], [])[0]!.words[0]!.confidence).toBe(0.6);
  });
});

describe('resizeTarget: the one size every platform resizes a photo to', () => {
  it('a 12 MP photo, either way up, gets its longest side at PHOTO_MAX_SIDE and both sides named', () => {
    expect(PHOTO_MAX_SIDE).toBe(2560);
    expect(resizeTarget(4032, 3024)).toEqual({ width: 2560, height: 1920 });
    expect(resizeTarget(3024, 4032)).toEqual({ width: 1920, height: 2560 });
    expect(resizeTarget(4000, 4000)).toEqual({ width: 2560, height: 2560 });
  });

  it('the short side rounds to nearest (never each platform its own way)', () => {
    // 3000 * 2560 / 4000 = 1920 exactly; 2999 * 0.64 = 1919.36 -> 1919; 3001 * 0.64 = 1920.64 -> 1921.
    expect(resizeTarget(4000, 2999)).toEqual({ width: 2560, height: 1919 });
    expect(resizeTarget(3001, 4000)).toEqual({ width: 1921, height: 2560 });
    expect(resizeTarget(100_000, 10)).toEqual({ width: 2560, height: 1 });
  });

  it('a picture at or below the target is read as it is (no resize, its own bytes)', () => {
    expect(resizeTarget(2560, 1920)).toBeNull();
    expect(resizeTarget(1000, 1300)).toBeNull();
    expect(resizeTarget(0, 0)).toBeNull();
    expect(resizeTarget(Number.NaN, 10)).toBeNull();
  });

  it('takes another target when asked', () => {
    expect(resizeTarget(4032, 3024, 1280)).toEqual({ width: 1280, height: 960 });
  });
});
