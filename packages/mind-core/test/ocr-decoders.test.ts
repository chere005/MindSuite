// The shared picture decoders in front of the OCR (src/ocr/inflate.ts, png.ts,
// jpeg.ts) and the engine's shrink. They exist so every platform hands the
// models the same pixels; these tests pin them against zlib and libjpeg.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync, deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { inflateRaw, inflateZlib } from '../src/ocr/inflate';
import { decodePng, isPng } from '../src/ocr/png';
import { decodeJpeg, isJpeg, orient, UnsupportedJpeg } from '../src/ocr/jpeg';
import { decodeImage, shrinkToFit, UnsupportedImage } from '../src/ocr/engine';
import type { Rgba } from '../src/ocr/ppocr-core';

const FIX = join(dirname(fileURLToPath(import.meta.url)), 'fixtures/ocr');
const file = (name: string) => new Uint8Array(readFileSync(join(FIX, name)));

/** A deterministic byte stream (a linear congruential generator). */
function noise(n: number, seed = 7): Uint8Array {
  const out = new Uint8Array(n);
  let x = seed;
  for (let i = 0; i < n; i++) { x = (x * 1103515245 + 12345) >>> 0; out[i] = x >>> 24; }
  return out;
}

describe('inflate matches zlib', () => {
  const text = new TextEncoder().encode('1 ½ cups flour\n'.repeat(4000) + 'the end');
  const cases: [string, Uint8Array][] = [['repetitive text', text], ['noise', noise(70000)], ['empty', new Uint8Array(0)], ['one byte', new Uint8Array([42])]];
  it.each(cases.flatMap(([name, data]) => [0, 1, 6, 9].map((level) => [name, level, data] as const)))('%s at level %i', (_n, level, data) => {
    expect(inflateZlib(new Uint8Array(deflateSync(data, { level })))).toEqual(data);
    expect(inflateRaw(new Uint8Array(deflateRawSync(data, { level })))).toEqual(data);
  });
  it('refuses output past its limit (a compression bomb)', () => {
    const bomb = new Uint8Array(deflateSync(new Uint8Array(5_000_000)));
    expect(bomb.length).toBeLessThan(10_000);
    expect(() => inflateZlib(bomb, 1000, 100_000)).toThrow(/more data/);
    expect(inflateZlib(bomb, 1000, 5_000_000).length).toBe(5_000_000);
  });
  it('refuses a stream that is not zlib, or is cut short', () => {
    expect(() => inflateZlib(new Uint8Array([1, 2, 3]))).toThrow(/zlib/);
    const whole = new Uint8Array(deflateSync(text));
    expect(() => inflateZlib(whole.subarray(0, 40))).toThrow(/truncated/);
  });
});

// ── PNG ─────────────────────────────────────────────────────────────────────
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b: Uint8Array) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + body.length), dv = new DataView(out.buffer);
  dv.setUint32(0, body.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  dv.setUint32(8 + body.length, crc(out.subarray(4, 8 + body.length)));
  return out;
}
const cat = (...parts: Uint8Array[]) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };

/** Packs one row of samples at a bit depth. */
function packRow(samples: number[], depth: number): Uint8Array {
  if (depth === 8) return new Uint8Array(samples);
  if (depth === 16) return new Uint8Array(samples.flatMap((v) => [v >> 8, v & 255]));
  const out = new Uint8Array(Math.ceil((samples.length * depth) / 8));
  samples.forEach((v, i) => { const bit = i * depth; out[bit >> 3]! |= v << (8 - depth - (bit & 7)); });
  return out;
}

/** A PNG from per-pixel samples, each row with the given filter (0 none, 1 sub, 2 up, 4 paeth — applied for real). */
function makePng(width: number, height: number, colour: number, depth: number, pixel: (x: number, y: number) => number[], options: { interlace?: boolean; filter?: number; extra?: Uint8Array[] } = {}): Uint8Array {
  const header = new Uint8Array(13), dv = new DataView(header.buffer);
  dv.setUint32(0, width); dv.setUint32(4, height);
  header.set([depth, colour, 0, 0, options.interlace ? 1 : 0], 8);
  const bpp = Math.max(1, (pixel(0, 0).length * depth) >> 3);
  const image = (w: number, h: number, at: (x: number, y: number) => number[]) => {
    const rows: Uint8Array[] = [];
    let prior: Uint8Array | null = null;
    for (let y = 0; y < h; y++) {
      const row = packRow(Array.from({ length: w }, (_, x) => at(x, y)).flat(), depth);
      const f = options.filter ?? 0, out = new Uint8Array(row.length);
      for (let i = 0; i < row.length; i++) {
        const a = i >= bpp ? row[i - bpp]! : 0, b = prior ? prior[i]! : 0, c = prior && i >= bpp ? prior[i - bpp]! : 0;
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        const pred = f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? b : c) : 0;
        out[i] = (row[i]! - pred) & 255;
      }
      rows.push(cat(new Uint8Array([f]), out));
      prior = row;
    }
    return cat(...rows);
  };
  let raw: Uint8Array;
  if (!options.interlace) raw = image(width, height, pixel);
  else {
    const passes = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
    raw = cat(...passes.map(([x0, y0, dx, dy]) => {
      const w = Math.ceil((width - x0!) / dx!), h = Math.ceil((height - y0!) / dy!);
      return w > 0 && h > 0 ? image(w, h, (x, y) => pixel(x0! + x * dx!, y0! + y * dy!)) : new Uint8Array(0);
    }));
  }
  return cat(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), ...(options.extra ?? []), chunk('IDAT', new Uint8Array(deflateSync(raw))), chunk('IEND', new Uint8Array(0)));
}

const px = (img: Rgba, x: number, y: number) => Array.from(img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));

describe('PNG', () => {
  const W = 13, H = 9;
  const r = (x: number, y: number) => (x * 19 + y * 7) & 255, g = (x: number, y: number) => (x * 3 + y * 29) & 255, b = (x: number, y: number) => (x * y * 5) & 255;

  it.each([0, 1, 2, 3, 4])('RGB 8-bit, filter %i', (filter) => {
    const img = decodePng(makePng(W, H, 2, 8, (x, y) => [r(x, y), g(x, y), b(x, y)], { filter }));
    expect([img.width, img.height]).toEqual([W, H]);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) expect(px(img, x, y)).toEqual([r(x, y), g(x, y), b(x, y), 255]);
  });

  it('RGBA 8-bit, Adam7 interlaced, paeth', () => {
    const img = decodePng(makePng(W, H, 6, 8, (x, y) => [r(x, y), g(x, y), b(x, y), (x * 31) & 255], { interlace: true, filter: 4 }));
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) expect(px(img, x, y)).toEqual([r(x, y), g(x, y), b(x, y), (x * 31) & 255]);
  });

  it('grey 16-bit keeps the high byte; grey+alpha 8-bit', () => {
    const g16 = decodePng(makePng(W, H, 0, 16, (x, y) => [(r(x, y) << 8) | 0x7f], { filter: 2 }));
    expect(px(g16, 5, 3)).toEqual([r(5, 3), r(5, 3), r(5, 3), 255]);
    const ga = decodePng(makePng(W, H, 4, 8, (x, y) => [g(x, y), 100]));
    expect(px(ga, 4, 4)).toEqual([g(4, 4), g(4, 4), g(4, 4), 100]);
  });

  it.each([1, 2, 4])('grey %i-bit scales to 0..255', (depth) => {
    const max = (1 << depth) - 1;
    const img = decodePng(makePng(W, H, 0, depth, (x) => [x % (max + 1)], { interlace: depth === 2 }));
    for (let x = 0; x < W; x++) expect(px(img, x, 2)[0]).toBe(Math.round(((x % (max + 1)) * 255) / max));
  });

  it('palette with transparency, 4-bit', () => {
    const plte = chunk('PLTE', new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255]));
    const trns = chunk('tRNS', new Uint8Array([0, 128]));
    const img = decodePng(makePng(W, H, 3, 4, (x) => [x % 3], { extra: [plte, trns] }));
    expect(px(img, 0, 0)).toEqual([255, 0, 0, 0]);
    expect(px(img, 1, 0)).toEqual([0, 255, 0, 128]);
    expect(px(img, 2, 0)).toEqual([0, 0, 255, 255]);
  });

  it('a corpus picture decodes whole', () => {
    const img = decodePng(file('s444.libjpeg.png'));
    expect([img.width, img.height, img.data.length]).toEqual([300, 200, 300 * 200 * 4]);
  });

  it('a 10 x 10 PNG whose data inflates to megabytes is refused', () => {
    const header = new Uint8Array(13), dv = new DataView(header.buffer);
    dv.setUint32(0, 10); dv.setUint32(4, 10); header.set([8, 2, 0, 0, 0], 8);
    const bomb = cat(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', new Uint8Array(deflateSync(new Uint8Array(20_000_000)))), chunk('IEND', new Uint8Array(0)));
    expect(() => decodePng(bomb)).toThrow(/more data/);
  });
  it('refuses what is not a PNG', () => {
    expect(isPng(file('gray.jpg'))).toBe(false);
    expect(() => decodePng(file('gray.jpg'))).toThrow(/not a PNG/);
  });
});

// ── JPEG ────────────────────────────────────────────────────────────────────
/** Mean and largest per-channel difference over RGB. */
function diff(a: Rgba, b: Rgba): { mean: number; max: number } {
  expect([a.width, a.height]).toEqual([b.width, b.height]);
  let sum = 0, max = 0, n = 0;
  for (let i = 0; i < a.data.length; i++) {
    if (i % 4 === 3) continue;
    const d = Math.abs(a.data[i]! - b.data[i]!);
    sum += d; n++; if (d > max) max = d;
  }
  return { mean: sum / n, max };
}

describe('JPEG against libjpeg (djpeg, islow, fancy upsampling)', () => {
  // Made with cjpeg from a crop of the OCR corpus's handwritten-card photo.
  it.each(['s444', 'gray'])('%s is bit-exact', (name) => {
    expect(diff(decodeJpeg(file(`${name}.jpg`)), decodePng(file(`${name}.libjpeg.png`)))).toEqual({ mean: 0, max: 0 });
  });
  it.each(['s420-restart', 's422'])('%s (chroma subsampled; 4:2:0 with restart markers) is within 2 levels', (name) => {
    const d = diff(decodeJpeg(file(`${name}.jpg`)), decodePng(file(`${name}.libjpeg.png`)));
    expect(d.max).toBeLessThanOrEqual(2);
    expect(d.mean).toBeLessThan(0.1);
  });
  // The twins are jpegtran's lossless transcodes: the same coefficients, so
  // the same pixels, progressive or not.
  it.each([
    ['progressive.jpg', 'progressive.baseline.jpg'],
    ['s420-progressive.jpg', 's420-restart.jpg'],
    ['gray-progressive.jpg', 'gray.jpg'],
  ])('progressive %s reads as its baseline twin %s, bit for bit', (prog, base) => {
    expect(diff(decodeJpeg(file(prog)), decodeJpeg(file(base)))).toEqual({ mean: 0, max: 0 });
  });
  it('a progressive greyscale picture matches libjpeg exactly', () => {
    expect(diff(decodeJpeg(file('gray-progressive.jpg')), decodePng(file('gray.libjpeg.png')))).toEqual({ mean: 0, max: 0 });
  });
  it('a picture over MAX_JPEG_PIXELS is refused as UnsupportedJpeg, before any decoding', () => {
    const big = file('s444.jpg').slice();
    // The SOF0 header's height and width: 9000 x 6000.
    for (let i = 2; i < big.length - 9; i++) if (big[i] === 0xff && big[i + 1] === 0xc0) { big[i + 5] = 6000 >> 8; big[i + 6] = 6000 & 255; big[i + 7] = 9000 >> 8; big[i + 8] = 9000 & 255; break; }
    expect(() => decodeJpeg(big)).toThrow(UnsupportedJpeg);
    expect(() => decodeJpeg(big)).toThrow(/54 MP/);
  });
  it('refuses what is not a JPEG', () => {
    expect(isJpeg(file('s444.libjpeg.png'))).toBe(false);
    expect(() => decodeJpeg(file('s444.libjpeg.png'))).toThrow(/not a JPEG/);
  });
});

describe('EXIF orientation', () => {
  /** The JPEG with an APP1 Exif block (big-endian, one IFD0 entry) put after SOI. */
  function withOrientation(jpeg: Uint8Array, value: number): Uint8Array {
    const tiff = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, value, 0, 0, 0, 0, 0, 0];
    const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
    const app1 = [0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
    return cat(jpeg.subarray(0, 2), new Uint8Array(app1), jpeg.subarray(2));
  }
  const plain = decodeJpeg(file('s444.jpg'));
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('orientation %i', (o) => {
    const img = decodeJpeg(withOrientation(file('s444.jpg'), o));
    expect(img).toEqual(orient(plain, o));
    expect([img.width, img.height]).toEqual(o >= 5 ? [200, 300] : [300, 200]);
  });
  it('6 turns the picture a quarter clockwise', () => {
    const img = orient(plain, 6);
    // The top-left pixel of the stored picture ends at the top-right.
    expect(px(img, img.width - 1, 0)).toEqual(px(plain, 0, 0));
    expect(px(img, 0, img.height - 1)).toEqual(px(plain, plain.width - 1, plain.height - 1));
  });
  it('ignoreOrientation keeps the stored pixels', () => {
    expect(decodeJpeg(withOrientation(file('s444.jpg'), 6), { ignoreOrientation: true })).toEqual(plain);
  });
});

/** Same size and the same bytes (toEqual on megabyte arrays exhausts the heap). */
const same = (a: Rgba, b: Rgba) => a.width === b.width && a.height === b.height && Buffer.from(a.data.buffer, a.data.byteOffset, a.data.length).equals(Buffer.from(b.data.buffer, b.data.byteOffset, b.data.length));

describe('decoding and shrinking in one pass', () => {
  function withOrientation(jpeg: Uint8Array, value: number): Uint8Array {
    const tiff = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, value, 0, 0, 0, 0, 0, 0];
    const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
    const app1 = [0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
    return cat(jpeg.subarray(0, 2), new Uint8Array(app1), jpeg.subarray(2));
  }
  // 300 x 200: factor 3 leaves 2 rows over, 7 leaves 6 columns and 4 rows,
  // so the boxes' anchoring under each orientation is what is tested.
  const cases = [1, 2, 3, 4, 5, 6, 7, 8].flatMap((o) => [100, 43, 75, 150].map((side) => [o, side] as const));
  it.each(cases)('orientation %i, maxSide %i: the same pixels as decode, turn, then shrinkToFit', (o, side) => {
    for (const name of ['s420-restart.jpg', 'progressive.jpg']) {
      const bytes = withOrientation(file(name), o);
      expect(same(decodeJpeg(bytes, { maxSide: side }), shrinkToFit(decodeJpeg(bytes), side))).toBe(true);
    }
  });
  it('a 12 MP photo, turned by EXIF, never holds a full-size picture', () => {
    const bytes = withOrientation(file('big-12mp.jpg'), 6);
    const sizes: number[] = [];
    const Real = globalThis.Uint8Array;
    class Counting extends Real { constructor(...a: unknown[]) { super(...(a as [number])); if (typeof a[0] === 'number') sizes.push(a[0]); } }
    globalThis.Uint8Array = Counting as unknown as Uint8ArrayConstructor;
    let small: Rgba | undefined;
    try { small = decodeJpeg(bytes, { maxSide: 2400 }); } finally { globalThis.Uint8Array = Real; }
    // 4033 x 3025 at factor 2, turned: 1512 x 2016.
    if (!small) throw new Error('no picture');
    expect([small.width, small.height]).toEqual([1512, 2016]);
    const full = 4033 * 3025 * 4;
    // The largest buffer is the luma plane (one byte a pixel, padded to whole MCUs).
    expect(Math.max(...sizes)).toBeLessThan(full / 3);
    expect(Math.max(...sizes)).toBeGreaterThanOrEqual(4033 * 3025);
    expect(same(decodeImage(bytes, 2400), small)).toBe(true);
    expect(same(small, shrinkToFit(decodeJpeg(bytes), 2400))).toBe(true);
  });
});

describe('decodeImage and shrinkToFit', () => {
  it('sniffs JPEG and PNG and refuses the rest', () => {
    expect(decodeImage(file('gray.jpg')).width).toBe(300);
    expect(decodeImage(file('gray.libjpeg.png')).width).toBe(300);
    expect(() => decodeImage(new TextEncoder().encode('GIF89a....'))).toThrow(UnsupportedImage);
  });
  it('shrinks by the smallest whole factor that fits, averaging boxes', () => {
    const src: Rgba = { width: 5, height: 4, data: new Uint8Array(5 * 4 * 4).map((_, i) => (i % 4 === 3 ? 255 : (i >> 2) * 10)) };
    expect(shrinkToFit(src, 5)).toBe(src);
    const out = shrinkToFit(src, 3);
    expect([out.width, out.height]).toEqual([2, 2]);
    // Box (0,0)-(1,1): pixels 0, 1, 5, 6 → values 0, 10, 50, 60 → 30.
    expect(px(out, 0, 0)).toEqual([30, 30, 30, 255]);
    const big = decodeImage(file('s444.jpg'));
    expect(shrinkToFit(big, 100)).toMatchObject({ width: 100, height: 66 });
  });
});
