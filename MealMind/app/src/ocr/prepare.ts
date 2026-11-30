/**
 * Resize on the device first (iOS and Android): a photo larger than the
 * shared target (PHOTO_MAX_SIDE, @mind/core/ocr engine.ts) is resized by the
 * platform's own image pipeline, expo-image-manipulator (UIKit on iOS, Glide +
 * Bitmap.createScaledBitmap on Android; both turn the photo upright from its
 * EXIF orientation first), to exactly resizeTarget() and stored as a JPEG at
 * PHOTO_JPEG_QUALITY, so the shared JS decoder reads ~5 MP instead of 12 and
 * more. A picture at or below the target is read from its own bytes.
 *
 * A build without the manipulator's native module (one made before it was
 * added) reads the photo's own bytes, which the engine shrinks by a whole
 * factor while decoding, as before.
 */
import { requireOptionalNativeModule } from 'expo';
import { File } from 'expo-file-system';
// Types only: the package's JS requires its native module the moment it loads.
import type { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { PHOTO_JPEG_QUALITY, resizeTarget } from '@calmind/core';
import type { Picture } from './readflow';

type Manipulator = typeof ImageManipulator;
let manipulator: Manipulator | null | undefined;
function theManipulator(): Manipulator | null {
  if (manipulator === undefined) manipulator = requireOptionalNativeModule<Manipulator>('ExpoImageManipulator');
  return manipulator;
}

const release = (ref: unknown) => { try { (ref as { release?: () => void } | null)?.release?.(); } catch { /* already gone */ } };

/** A picked picture's bytes (a file:// or content:// uri from the picker). */
export async function readFileBytes(uri: string): Promise<Uint8Array> {
  return new File(uri).bytes();
}

export async function preparePicture(uri: string): Promise<Picture> {
  const native = theManipulator();
  if (!native) return { bytes: await readFileBytes(uri) };
  // Rendered once, upright: its width and height are the photo as it is seen.
  const upright = await native.manipulate(uri).renderAsync();
  let resized: Awaited<ReturnType<typeof upright.saveAsync>> | null = null;
  try {
    const from = { width: upright.width, height: upright.height };
    const target = resizeTarget(from.width, from.height);
    if (!target) return { bytes: await readFileBytes(uri) };
    const small = await native.manipulate(upright).resize(target).renderAsync();
    try {
      resized = await small.saveAsync({ format: 'jpeg' as SaveFormat, compress: PHOTO_JPEG_QUALITY });
    } finally {
      release(small);
    }
    return { bytes: await readFileBytes(resized.uri), resizedFrom: from };
  } finally {
    release(upright);
    if (resized) try { new File(resized.uri).delete(); } catch { /* the cache folder is the system's to clear */ }
  }
}
