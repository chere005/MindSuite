/**
 * Resize on the device first (iOS and Android): a photo larger than the
 * shared target (PHOTO_MAX_SIDE, @mind/core/ocr engine.ts) is resized by the
 * platform's own image pipeline, expo-image-manipulator (UIKit on iOS, Glide +
 * Bitmap.createScaledBitmap on Android; both turn the photo upright from its
 * EXIF orientation as it loads: iOS adds FixOrientation in `manipulate`, Glide
 * applies EXIF), to exactly resizeTarget() and stored as a JPEG at
 * PHOTO_JPEG_QUALITY, so the shared JS decoder reads ~5 MP instead of 12 and
 * more.
 *
 * The size is read from the file's headers first (pictureLayout: JPEG SOF +
 * EXIF, PNG IHDR), so a picture at or below the target is never decoded
 * natively just to learn its size, and the photo is resized in ONE native
 * pass, straight to the upright target. Only a picture whose headers the
 * shared code cannot read (a HEIC the system did not convert) is rendered
 * upright first to learn its size.
 *
 * Native memory: every context and image the manipulator hands out is
 * released in `finally` (their full-size bitmaps are otherwise held until a
 * JS GC happens to run, and Hermes is not told they are large), and the saved
 * JPEG is deleted. A picture over MAX_JPEG_PIXELS (50 MP) is never handed to
 * the native decoder: its own bytes go to the shared decoder, which refuses it
 * with its own message. Any native failure (out of memory, a file Glide cannot
 * open) falls back to the photo's own bytes the same way, never a raw error.
 *
 * A build without the manipulator's native module (one made before it was
 * added) reads the photo's own bytes, which the engine shrinks by a whole
 * factor while decoding, as before.
 */
import { requireOptionalNativeModule } from 'expo';
import { File } from 'expo-file-system';
// Types only: the package's JS requires its native module the moment it loads.
import type { ImageManipulator, ImageManipulatorContext, ImageRef, SaveFormat } from 'expo-image-manipulator';
import { MAX_JPEG_PIXELS, PHOTO_JPEG_QUALITY, pictureLayout, resizeTarget } from '@calmind/core';
import type { Picture } from './readflow';

type Manipulator = Pick<typeof ImageManipulator, 'manipulate'>;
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

type Size = { width: number; height: number };

/**
 * The photo resized natively to `target` (or, with no target, to
 * resizeTarget() of its rendered upright size), as JPEG bytes; null when it
 * should be read from its own bytes instead (no resize needed, too large to
 * hand the native decoder, or the native side failed).
 */
async function resizeNatively(native: Manipulator, uri: string, target: Size | null): Promise<Uint8Array | null> {
  const owned: unknown[] = [];
  const own = <T,>(x: T): T => { owned.push(x); return x; };
  let saved: string | null = null;
  try {
    let source: string | ImageRef = uri;
    if (!target) {
      const upright = own(await own(native.manipulate(uri) as ImageManipulatorContext).renderAsync());
      if (upright.width * upright.height > MAX_JPEG_PIXELS) return null;
      target = resizeTarget(upright.width, upright.height);
      if (!target) return null;
      source = upright;
    }
    const small = own(await own(native.manipulate(source) as ImageManipulatorContext).resize(target).renderAsync());
    const file = await small.saveAsync({ format: 'jpeg' as SaveFormat, compress: PHOTO_JPEG_QUALITY });
    saved = file.uri;
    return await readFileBytes(file.uri);
  } catch (err) {
    console.warn('photo reader: the platform could not resize that photo, reading its own bytes:', err);
    return null;
  } finally {
    for (const x of owned.reverse()) release(x);
    if (saved) try { new File(saved).delete(); } catch { /* the cache folder is the system's to clear */ }
  }
}

export async function preparePicture(uri: string): Promise<Picture> {
  const bytes = await readFileBytes(uri);
  const native = theManipulator();
  if (!native) return { bytes };
  const layout = pictureLayout(bytes);
  if (layout) {
    // The shared decoder refuses this with its own message; the native decoder would hold it whole.
    if (layout.width * layout.height > MAX_JPEG_PIXELS) return { bytes };
    const target = resizeTarget(layout.width, layout.height);
    if (!target) return { bytes };
    return { bytes: (await resizeNatively(native, uri, target)) ?? bytes };
  }
  return { bytes: (await resizeNatively(native, uri, null)) ?? bytes };
}
