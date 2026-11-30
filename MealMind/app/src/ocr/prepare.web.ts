/**
 * Resize on the device first, in a browser and in MindSuite Desktop (its
 * Chromium runs this same web export): a photo larger than the shared target
 * (PHOTO_MAX_SIDE, @mind/core/ocr engine.ts) is decoded and turned upright by
 * the browser (createImageBitmap, EXIF orientation from the image) and resized
 * to exactly resizeTarget() with the high-quality resampler (createImageBitmap
 * resizeQuality 'high', else a canvas with imageSmoothingQuality 'high'). The
 * resized pixels go to the engine as they are, never re-encoded. A picture at
 * or below the target keeps its own bytes for the shared decoders, so it reads
 * exactly as before on every platform.
 */
import { resizeTarget, type Rgba } from '@calmind/core';
import type { Picture } from './readflow';

/** A picked picture's bytes (a blob: or data: url from the file input). */
export async function readFileBytes(uri: string): Promise<Uint8Array> {
  const res = await fetch(uri);
  if (!res.ok) throw new Error('that picture could not be opened');
  return new Uint8Array(await res.arrayBuffer());
}

/** The resized picture's pixels, exactly target.width x target.height. */
async function resample(bitmap: ImageBitmap, target: { width: number; height: number }): Promise<Rgba | null> {
  let scaled: ImageBitmap | null = null;
  try {
    scaled = await createImageBitmap(bitmap, { resizeWidth: target.width, resizeHeight: target.height, resizeQuality: 'high' });
  } catch {
    scaled = null;
  }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = target.width;
    canvas.height = target.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    if (scaled && scaled.width === target.width && scaled.height === target.height) ctx.drawImage(scaled, 0, 0);
    else {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, 0, 0, target.width, target.height);
    }
    const { data } = ctx.getImageData(0, 0, target.width, target.height);
    return { width: target.width, height: target.height, data };
  } finally {
    scaled?.close();
  }
}

export async function preparePicture(uri: string): Promise<Picture> {
  const bytes = await readFileBytes(uri);
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return { bytes };
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([bytes as BlobPart]));
  } catch {
    // Not a picture this browser opens: the shared decoders say why.
    return { bytes };
  }
  try {
    const from = { width: bitmap.width, height: bitmap.height };
    const target = resizeTarget(from.width, from.height);
    if (!target) return { bytes };
    const pixels = await resample(bitmap, target);
    return pixels ? { pixels, resizedFrom: from } : { bytes };
  } finally {
    bitmap.close();
  }
}
