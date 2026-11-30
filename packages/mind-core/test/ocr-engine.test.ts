// The engine's bookkeeping around the shared pipeline: which recogniser
// output each line read came from, so its words carry their own confidences.
import { describe, expect, it } from 'vitest';
import { pictureLayout, PHOTO_MAX_SIDE, resizeTarget, scoreLines } from '../src/ocr/engine';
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

/** A JPEG's headers only: SOI, an optional EXIF APP1 with an orientation, an SOFn of width x height, SOS. */
function jpegHeaders(width: number, height: number, orientation?: number, sof = 0xc0): Uint8Array {
  const out: number[] = [0xff, 0xd8];
  if (orientation) {
    // "Exif\0\0" + little-endian TIFF: IFD at 8 with one entry, 0x0112 SHORT 1 = orientation.
    const tiff = [0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0, 0, 0, 0, 0];
    const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
    out.push(0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255, ...body);
  }
  out.push(0xff, 0xdb, 0, 4, 0, 0); // a stray segment before the frame is skipped
  out.push(0xff, sof, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0);
  out.push(0xff, 0xda, 0, 2);
  return new Uint8Array(out);
}

describe('pictureLayout: the upright size from the headers alone, before anything is decoded', () => {
  it('a JPEG with no orientation is its stored size', () => {
    expect(pictureLayout(jpegHeaders(4032, 3024))).toEqual({ width: 4032, height: 3024, orientation: 1 });
  });

  it('EXIF 5-8 turn the picture a quarter: the usual portrait phone photo (stored 4032 x 3024, EXIF 6) is 3024 x 4032', () => {
    for (const o of [5, 6, 7, 8]) expect(pictureLayout(jpegHeaders(4032, 3024, o))).toEqual({ width: 3024, height: 4032, orientation: o });
    for (const o of [2, 3, 4]) expect(pictureLayout(jpegHeaders(4032, 3024, o))).toEqual({ width: 4032, height: 3024, orientation: o });
    expect(resizeTarget(3024, 4032)).toEqual({ width: 1920, height: 2560 });
  });

  it('a progressive frame header counts too', () => {
    expect(pictureLayout(jpegHeaders(5000, 4000, 1, 0xc2))).toEqual({ width: 5000, height: 4000, orientation: 1 });
  });

  it('a PNG is its IHDR size', () => {
    const png = new Uint8Array(33);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0x0b, 0xb8, 0, 0, 0x07, 0xd0]);
    expect(pictureLayout(png)).toEqual({ width: 3000, height: 2000, orientation: 1 });
  });

  it('anything else, or a JPEG with no frame header before its scan, is unknown', () => {
    expect(pictureLayout(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0]))).toBeNull();
    expect(pictureLayout(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2]))).toBeNull();
    expect(pictureLayout(jpegHeaders(4032, 3024).subarray(0, 12))).toBeNull();
  });
});
