// The engine's bookkeeping around the shared pipeline: which recogniser
// output each line read came from, so its words carry their own confidences.
import { describe, expect, it } from 'vitest';
import { scoreLines } from '../src/ocr/engine';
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
