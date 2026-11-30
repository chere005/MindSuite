/**
 * The photo reader's flow, free of React Native so it is tested in node:
 * what the picker is asked for, and reading several pictures in turn.
 */
import type { PageReading, Rgba } from '@calmind/core';

/**
 * The picker's options. `quality: 1` hands back the photo's own JPEG bytes
 * for a library pick (anything lower re-encodes it, with Apple's encoder on
 * iOS and Skia's on Android, so one card would reach the shared decoder as
 * different files on each platform). HEIC is still turned into JPEG by the
 * system. The web picker passes the file through whatever this says.
 */
export function pickOptions(camera: boolean): { mediaTypes: ['images']; allowsMultipleSelection: boolean; quality: number } {
  return { mediaTypes: ['images'], allowsMultipleSelection: !camera, quality: 1 };
}

/**
 * A picture ready for the shared engine (src/ocr/prepare*.ts): a file's bytes
 * for the shared decoders (its own, or the phone's resized JPEG), or, in a
 * browser and MindSuite Desktop when the photo was resized there, the resized
 * pixels themselves. `platformDecoded` marks pixels the browser decoded from a
 * format the shared decoders do not take at all (a large HEIC or WebP). A
 * resized JPEG or PNG deliberately carries no mark: every platform's resize
 * reads within RESIZED_TOLERANCE (test/ocr-consistency.test.ts), and every
 * phone photo is resized, so a hint there would be on every reading.
 */
export type Picture =
  | { bytes: Uint8Array }
  | { pixels: Rgba; platformDecoded?: boolean };

/** One reading, and whether the platform's decoder made its pixels (web only: HEIC, WebP). */
export type Read = PageReading & { platformDecoded?: boolean };

export const isAbort = (err: unknown): boolean => (err as { name?: string } | null)?.name === 'AbortError';

/**
 * Reads each picture in turn, reporting as it goes. Per picture, because one
 * bad frame must not throw away the pages that DID read: a partial failure
 * throws with the good readings attached as `readings` (null where one
 * failed). A stop (AbortError) ends the whole read at once.
 */
export async function readAll(
  uris: string[],
  readOne: (uri: string, shouldStop?: () => boolean) => Promise<Read>,
  onProgress: (done: number, total: number) => void,
  shouldStop?: () => boolean,
): Promise<(Read | null)[]> {
  const readings: (Read | null)[] = [];
  let failed = 0;
  for (let i = 0; i < uris.length; i++) {
    if (shouldStop?.()) throw Object.assign(new Error('stopped'), { name: 'AbortError' });
    try {
      readings.push(await readOne(uris[i]!, shouldStop));
    } catch (err) {
      if (isAbort(err)) throw err;
      // Said in the console so a failure can be diagnosed; the screen says only that it failed.
      console.warn('photo reader:', err);
      readings.push(null);
      failed++;
    }
    onProgress(i + 1, uris.length);
  }
  if (failed === uris.length) {
    throw new Error(uris.length === 1 ? 'That photo could not be read.' : 'None of those photos could be read.');
  }
  if (failed > 0) {
    throw Object.assign(new Error(`${failed} of ${uris.length} photos could not be read.`), { readings });
  }
  return readings;
}
