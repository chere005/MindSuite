/**
 * OCR for the recipe importer — ONE engine on every platform.
 *
 * PaddleOCR PP-OCRv5 mobile through ONNX Runtime, the same models, settings
 * and shared pipeline NoteMind runs (@mind/core/ocr, OCR_CONFIG). Only the
 * ONNX session runner differs (src/ocr/runtime*.ts): onnxruntime-react-native
 * on iOS and Android, onnxruntime-web in a browser and the desktop shell.
 * Pictures are decoded by the shared JS decoders, never the platform's, so a
 * photo reads as the same text everywhere. Nothing leaves the device: no
 * cloud OCR, and no Apple Vision / tesseract any more.
 *
 * App-owned since 2026-11-29: CalMind's copy still runs Vision + tesseract.js
 * (see ARCHITECTURE.md, "App-owned").
 */
import { Platform } from 'react-native';
import { launchCameraAsync, launchImageLibraryAsync, requestCameraPermissionsAsync } from 'expo-image-picker';
import { createOcrEngine, UnsupportedImage, UnsupportedJpeg, type OcrEngine, type PageReading } from '@calmind/core';
import { APP_NAME } from '../brand';
import { decodeWithPlatform, ocrRuntime, ocrRuntimeAvailable, readFileBytes } from '../ocr/runtime';

/** Whether this build can read a photo at all — asked BEFORE the picker opens. */
export function ocrSupported(): boolean {
  return ocrRuntimeAvailable();
}

export const OCR_UNSUPPORTED = Platform.OS === 'web'
  ? 'This browser cannot run the photo reader (it needs WebAssembly).'
  : `This build of ${APP_NAME} has no photo reader — install the latest one.`;

export type PickedImage = { uri: string; width: number; height: number };

/** Opens the photo library (or the camera); [] when cancelled. */
export async function pickImages(options: { camera?: boolean } = {}): Promise<PickedImage[]> {
  // Open the picker before yielding so the browser still has the tap's user activation.
  const pick = { mediaTypes: ['images' as const], allowsMultipleSelection: !options.camera, quality: 0.9 };
  if (options.camera && Platform.OS !== 'web') {
    const perm = await requestCameraPermissionsAsync();
    if (!perm.granted) throw new Error('Camera access is off — turn it on in Settings to photograph a card.');
  }
  const picked = options.camera ? await launchCameraAsync(pick) : await launchImageLibraryAsync(pick);
  return picked.canceled ? [] : picked.assets.map((a) => ({ uri: a.uri, width: a.width, height: a.height }));
}

export async function pickPhotoUris(): Promise<string[]> {
  return (await pickImages()).map((p) => p.uri);
}

let engine: OcrEngine | null = null;
function theEngine(): OcrEngine {
  if (!engine) engine = createOcrEngine(ocrRuntime());
  return engine;
}

/** One picture read; a picture the shared decoders cannot take (HEIC, WebP, a
 *  progressive JPEG) falls back to the platform's decoder where there is one. */
async function readOne(uri: string, shouldStop?: () => boolean): Promise<PageReading> {
  const bytes = await readFileBytes(uri);
  try {
    return await theEngine().read(bytes, { shouldStop });
  } catch (err) {
    if (!(err instanceof UnsupportedImage || err instanceof UnsupportedJpeg)) throw err;
    const pixels = await decodeWithPlatform(uri);
    if (!pixels) throw new Error('That picture is in a format the reader cannot open — try a JPEG or PNG.');
    return theEngine().readPixels(pixels, { shouldStop });
  }
}

/**
 * Reads each picture in turn, reporting as it goes. Per picture, because one
 * bad frame must not throw away the pages that DID read: a partial failure
 * throws with the good readings attached as `readings` (null where one failed).
 */
export async function readImages(
  uris: string[],
  onProgress: (done: number, total: number) => void,
  shouldStop?: () => boolean,
): Promise<(PageReading | null)[]> {
  if (!ocrSupported()) throw new Error(OCR_UNSUPPORTED);
  const readings: (PageReading | null)[] = [];
  let failed = 0;
  for (let i = 0; i < uris.length; i++) {
    try {
      readings.push(await readOne(uris[i]!, shouldStop));
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') throw err;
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

/** The text of each picture, for callers that want only text (the link-free
 *  importers on the recipe page and the pantry scan). */
export async function ocrImages(
  uris: string[],
  onProgress: (done: number, total: number) => void,
): Promise<string[]> {
  try {
    return (await readImages(uris, onProgress)).map((r) => r?.text ?? '');
  } catch (err) {
    const readings = (err as { readings?: (PageReading | null)[] })?.readings;
    if (readings) throw Object.assign(new Error((err as Error).message), { pages: readings.filter((r): r is PageReading => !!r).map((r) => r.text) });
    throw err;
  }
}
