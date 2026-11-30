/**
 * Resize on the device first, around the platforms' own resamplers
 * (src/ocr/prepare.ts on iOS and Android, prepare.web.ts in a browser and
 * MindSuite Desktop), with fakes for expo-image-manipulator, the file system
 * and the browser: what is resized and to what size, that every native
 * context and image is released and the saved JPEG deleted whatever happens,
 * that a native failure falls back to the photo's own bytes, and that a
 * quarter-turned JPEG reads upright however the browser treats its EXIF.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { orient, type Rgba } from '@calmind/core';
import { FIXTURES } from './ocrruntimes';

const files = new Map<string, Uint8Array>();
const deleted: string[] = [];
let nativeModule: unknown = null;

vi.mock('expo', () => ({ requireOptionalNativeModule: () => nativeModule }));
vi.mock('expo-file-system', () => ({
  File: class {
    constructor(private uri: string) {}
    async bytes() { const b = files.get(this.uri); if (!b) throw new Error(`no file ${this.uri}`); return b; }
    delete() { deleted.push(this.uri); files.delete(this.uri); }
  },
}));

/** A JPEG's headers only (SOI, optional EXIF orientation, SOF0 of width x height, SOS). */
function jpegHeaders(width: number, height: number, orientation?: number): Uint8Array {
  const out: number[] = [0xff, 0xd8];
  if (orientation) {
    const body = [0x45, 0x78, 0x69, 0x66, 0, 0, 0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0, 0, 0, 0, 0];
    out.push(0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255, ...body);
  }
  out.push(0xff, 0xc0, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0, 0xff, 0xda, 0, 2);
  return new Uint8Array(out);
}

type Log = { manipulated: unknown[]; resized: { width: number; height: number }[]; released: string[]; saved: string[] };

/** A fake ExpoImageManipulator: renders `upright` (the photo as seen), resizes to what it is asked. */
function fakeManipulator(upright: { width: number; height: number }, fail?: 'render' | 'save') {
  const log: Log = { manipulated: [], resized: [], released: [], saved: [] };
  let n = 0;
  const ref = (size: { width: number; height: number }) => {
    const id = `ref${n++}`;
    return {
      ...size, id,
      async saveAsync(opts: { format: string; compress: number }) {
        if (fail === 'save') throw new Error('Loading bitmap failed');
        const uri = `file:///cache/${id}.jpg`;
        files.set(uri, new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
        log.saved.push(`${uri} ${opts.format} ${opts.compress}`);
        return { uri, ...size };
      },
      release() { log.released.push(id); },
    };
  };
  return {
    log,
    module: {
      manipulate(source: unknown) {
        log.manipulated.push(typeof source === 'string' ? source : (source as { id: string }).id);
        const id = `ctx${n++}`;
        let size = typeof source === 'string' ? upright : { width: (source as { width: number }).width, height: (source as { height: number }).height };
        const ctx = {
          resize(t: { width: number; height: number }) { log.resized.push(t); size = t; return ctx; },
          async renderAsync() { if (fail === 'render') throw new Error('out of memory'); return ref(size); },
          release() { log.released.push(id); },
        };
        return ctx;
      },
    },
  };
}

async function nativePrepare() {
  vi.resetModules();
  return (await import('../src/ocr/prepare')).preparePicture;
}

describe('iOS and Android: expo-image-manipulator', () => {
  beforeEach(() => { files.clear(); deleted.length = 0; nativeModule = null; });

  it('a 12 MP photo is resized in ONE native pass straight to the target, everything released, the JPEG deleted', async () => {
    const photo = new Uint8Array(readFileSync(join(FIXTURES, 'photo-recipe-hand-noteworthy-12mp.jpg')));
    files.set('file:///photo.jpg', photo);
    const fake = fakeManipulator({ width: 4032, height: 3024 });
    nativeModule = fake.module;
    const picture = await (await nativePrepare())('file:///photo.jpg');
    expect(fake.log.manipulated).toEqual(['file:///photo.jpg']);
    expect(fake.log.resized).toEqual([{ width: 2560, height: 1920 }]);
    expect(fake.log.saved).toEqual(['file:///cache/ref1.jpg jpeg 0.95']);
    expect(fake.log.released.sort()).toEqual(['ctx0', 'ref1']);
    expect(deleted).toEqual(['file:///cache/ref1.jpg']);
    expect(picture).toEqual({ bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]) });
  });

  it('a portrait phone photo (stored 4032 x 3024, EXIF 6) is resized to the UPRIGHT target', async () => {
    files.set('file:///p.jpg', jpegHeaders(4032, 3024, 6));
    const fake = fakeManipulator({ width: 3024, height: 4032 });
    nativeModule = fake.module;
    await (await nativePrepare())('file:///p.jpg');
    expect(fake.log.resized).toEqual([{ width: 1920, height: 2560 }]);
  });

  it('a picture at or below the target is never handed to the native side: its own bytes', async () => {
    const small = new Uint8Array(readFileSync(join(FIXTURES, 'photo-recipe-hand-noteworthy.jpg')));
    files.set('file:///small.jpg', small);
    const fake = fakeManipulator({ width: 1, height: 1 });
    nativeModule = fake.module;
    expect(await (await nativePrepare())('file:///small.jpg')).toEqual({ bytes: small });
    expect(fake.log.manipulated).toEqual([]);
  });

  it('a photo over 50 MP is never decoded natively: its own bytes go to the shared decoder, which refuses it', async () => {
    const huge = jpegHeaders(12000, 9000);
    files.set('file:///huge.jpg', huge);
    const fake = fakeManipulator({ width: 12000, height: 9000 });
    nativeModule = fake.module;
    expect(await (await nativePrepare())('file:///huge.jpg')).toEqual({ bytes: huge });
    expect(fake.log.manipulated).toEqual([]);
  });

  it.each(['render', 'save'] as const)('a native %s failure falls back to the own bytes, with everything released', async (fail) => {
    const photo = jpegHeaders(4032, 3024);
    files.set('file:///photo.jpg', photo);
    const fake = fakeManipulator({ width: 4032, height: 3024 }, fail);
    nativeModule = fake.module;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await (await nativePrepare())('file:///photo.jpg')).toEqual({ bytes: photo });
    warn.mockRestore();
    expect(fake.log.released).toContain('ctx0');
    if (fail === 'save') expect(fake.log.released).toContain('ref1');
    expect(deleted).toEqual([]);
    expect([...files.keys()]).toEqual(['file:///photo.jpg']);
  });

  it('a picture whose headers are unknown (a HEIC) is rendered upright to learn its size, then resized; both passes released', async () => {
    files.set('file:///x.heic', new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]));
    const fake = fakeManipulator({ width: 3024, height: 4032 });
    nativeModule = fake.module;
    await (await nativePrepare())('file:///x.heic');
    expect(fake.log.manipulated).toEqual(['file:///x.heic', 'ref1']);
    expect(fake.log.resized).toEqual([{ width: 1920, height: 2560 }]);
    expect(fake.log.released.sort()).toEqual(['ctx0', 'ctx2', 'ref1', 'ref3']);
    expect(deleted).toEqual(['file:///cache/ref3.jpg']);
  });

  it('a small unknown picture is released after its size is learnt, and keeps its bytes', async () => {
    const heic = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]);
    files.set('file:///s.heic', heic);
    const fake = fakeManipulator({ width: 2000, height: 1500 });
    nativeModule = fake.module;
    expect(await (await nativePrepare())('file:///s.heic')).toEqual({ bytes: heic });
    expect(fake.log.released.sort()).toEqual(['ctx0', 'ref1']);
  });

  it('a build without the native module reads the own bytes', async () => {
    const photo = jpegHeaders(4032, 3024);
    files.set('file:///photo.jpg', photo);
    expect(await (await nativePrepare())('file:///photo.jpg')).toEqual({ bytes: photo });
  });
});

/** A fake browser: createImageBitmap that does or does not honour EXIF, and a canvas that hands back a pattern. */
function fakeBrowser(stored: { width: number; height: number }, honoursExif: boolean, orientation: number) {
  const calls: { options?: ImageBitmapOptions }[] = [];
  const bitmap = (w: number, h: number) => ({ width: w, height: h, close() {} });
  (globalThis as Record<string, unknown>).createImageBitmap = async (_src: unknown, options?: ImageBitmapOptions) => {
    calls.push({ options });
    if (options?.resizeWidth) return bitmap(options.resizeWidth, options.resizeHeight!);
    const turned = honoursExif && orientation >= 5;
    return bitmap(turned ? stored.height : stored.width, turned ? stored.width : stored.height);
  };
  (globalThis as Record<string, unknown>).document = {
    createElement: () => {
      const canvas = {
        width: 0, height: 0,
        getContext: () => ({
          drawImage() {},
          getImageData: (_x: number, _y: number, w: number, h: number) => {
            const data = new Uint8ClampedArray(w * h * 4);
            // The pixel's own (x, y) in red/green, so a turn shows.
            for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { data[(y * w + x) * 4] = x & 255; data[(y * w + x) * 4 + 1] = y & 255; }
            return { data };
          },
        }),
      };
      return canvas;
    },
  };
  return calls;
}

describe('a browser and MindSuite Desktop: createImageBitmap', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
    delete (globalThis as Record<string, unknown>).createImageBitmap;
    delete (globalThis as Record<string, unknown>).document;
  });
  const serve = (bytes: Uint8Array) => { globalThis.fetch = (async () => new Response(bytes as BlobPart)) as typeof fetch; };
  const webPrepare = async () => { vi.resetModules(); return (await import('../src/ocr/prepare.web')).preparePicture; };

  it('a picture at or below the target is never decoded by the browser', async () => {
    const small = jpegHeaders(2560, 1920);
    serve(small);
    const calls = fakeBrowser({ width: 2560, height: 1920 }, true, 1);
    expect(await (await webPrepare())('blob:x')).toEqual({ bytes: small });
    expect(calls).toEqual([]);
  });

  it("asks for the EXIF orientation explicitly ('from-image') and resizes to the upright target", async () => {
    serve(jpegHeaders(4032, 3024, 6));
    const calls = fakeBrowser({ width: 4032, height: 3024 }, true, 6);
    const picture = await (await webPrepare())('blob:x');
    expect(calls[0]!.options).toEqual({ imageOrientation: 'from-image' });
    expect(calls[1]!.options).toMatchObject({ resizeWidth: 1920, resizeHeight: 2560, resizeQuality: 'high' });
    expect(picture).toMatchObject({ pixels: { width: 1920, height: 2560 }, platformDecoded: false });
  });

  it('a browser that leaves a quarter-turned JPEG as stored: resized as stored, then turned upright with the shared orient()', async () => {
    serve(jpegHeaders(4032, 3024, 6));
    const calls = fakeBrowser({ width: 4032, height: 3024 }, false, 6);
    const picture = await (await webPrepare())('blob:x') as { pixels: Rgba };
    expect(calls[1]!.options).toMatchObject({ resizeWidth: 2560, resizeHeight: 1920 });
    expect([picture.pixels.width, picture.pixels.height]).toEqual([1920, 2560]);
    // The same pixels the shared decoder's own turn would give.
    const stored = { width: 2560, height: 1920, data: new Uint8Array(2560 * 1920 * 4) };
    for (let y = 0; y < 1920; y++) for (let x = 0; x < 2560; x++) { stored.data[(y * 2560 + x) * 4] = x & 255; stored.data[(y * 2560 + x) * 4 + 1] = y & 255; }
    expect(Buffer.from(picture.pixels.data).equals(Buffer.from(orient(stored, 6).data))).toBe(true);
  });

  it('a large picture the shared decoders cannot read (HEIC) is marked platformDecoded', async () => {
    serve(new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]));
    fakeBrowser({ width: 4032, height: 3024 }, true, 1);
    expect(await (await webPrepare())('blob:x')).toMatchObject({ pixels: { width: 2560, height: 1920 }, platformDecoded: true });
  });
});
