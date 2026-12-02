/**
 * Resize on the device first, in a browser and in MindSuite Desktop (its
 * Chromium runs this same web export): a photo larger than the shared target
 * (PHOTO_MAX_SIDE, @mind/core/ocr engine.ts) is decoded and turned upright by
 * the browser (createImageBitmap, imageOrientation 'from-image', checked
 * against the JPEG's own EXIF: see preparePicture) and resized
 * to exactly resizeTarget() with the high-quality resampler (createImageBitmap
 * resizeQuality 'high', else a canvas with imageSmoothingQuality 'high'). The
 * resized pixels go to the engine as they are, never re-encoded. A picture at
 * or below the target keeps its own bytes for the shared decoders, so it reads
 * exactly as before on every platform; a JPEG or PNG's size is read from its
 * headers (pictureLayout), so such a picture is never decoded by the browser
 * just to learn it.
 */
import { orient, pictureLayout, resizeTarget, type Rgba } from '@calmind/core';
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
  // A JPEG or PNG at or below the target is never decoded just to learn its size.
  const layout = pictureLayout(bytes);
  if (layout && !resizeTarget(layout.width, layout.height)) return { bytes };
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([bytes as BlobPart]), { imageOrientation: 'from-image' });
  } catch {
    // Not a picture this browser opens: the shared decoders say why.
    return { bytes };
  }
  try {
    // 'from-image' turns it upright from its EXIF in every current browser.
    // One that left a quarter-turned JPEG as stored (its size is the stored
    // size, not the upright one) is resized as stored and then turned with
    // the shared orient(), as the shared decoder would. (A square picture,
    // or a flip with no quarter turn, cannot be told apart this way.)
    const asStored = !!layout && layout.orientation >= 5 && layout.width !== layout.height
      && bitmap.width === layout.height && bitmap.height === layout.width;
    const upright = asStored ? { width: bitmap.height, height: bitmap.width } : { width: bitmap.width, height: bitmap.height };
    const target = resizeTarget(upright.width, upright.height);
    if (!target) return { bytes };
    const pixels = await resample(bitmap, asStored ? { width: target.height, height: target.width } : target);
    if (!pixels) return { bytes };
    // A picture the shared decoders cannot read at all (HEIC, WebP) was decoded by the browser.
    return { pixels: asStored ? orient(pixels, layout!.orientation) : pixels, platformDecoded: !layout };
  } finally {
    bitmap.close();
  }
}
