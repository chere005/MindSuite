/**
 * OCR for the recipe importer — ONE engine on every platform.
 *
 * PaddleOCR PP-OCRv5 mobile through ONNX Runtime: the models and the shared
 * pipeline of NoteMind's `ocr/quality` branch (@mind/core/ocr, OCR_CONFIG v2).
 * NoteMind's released app still runs OCR_CONFIG v1 until that branch merges.
 * Only the ONNX session runner differs (src/ocr/runtime*.ts):
 * onnxruntime-react-native on iOS and Android, onnxruntime-web in a browser
 * and the desktop shell, all one ONNX Runtime release (1.24.3; the tests read
 * the fixtures on onnxruntime-node and -web of that release).
 *
 * Resize on the device first (the owner, 2026-11-29): a photo larger than
 * PHOTO_MAX_SIDE (2560 px) is resized by the platform's own image pipeline to
 * one shared size before anything else (src/ocr/prepare*.ts:
 * expo-image-manipulator on iOS and Android, createImageBitmap/canvas in a
 * browser and MindSuite Desktop), so the JS decoder never reads 12 MP. Only
 * that resampler differs per platform: a resized photo reads as text equal
 * within a tolerance everywhere (test/ocr-consistency.test.ts), no longer bit
 * for bit. A picture at or below the target is decoded from its own bytes by
 * the shared JS decoders (the picker hands back the photo's own bytes,
 * readflow.ts pickOptions), identically everywhere. A small picture in a
 * format the shared decoders do not take (HEIC or WebP in a browser) is
 * decoded by the browser and marked `platformDecoded`, and so is a large one the
 * browser resized; a resized JPEG or PNG carries no mark (within tolerance
 * everywhere, readflow.ts Picture). A JPEG the shared
 * decoder refuses (CMYK, 12-bit, arithmetic, over 50 MP) is refused on every
 * platform unless the platform resized it first. Nothing leaves the device: no cloud
 * OCR, and no Apple Vision / tesseract any more.
 *
 * App-owned since 2026-11-29: CalMind's copy still runs Vision + tesseract.js
 * (see ARCHITECTURE.md, "App-owned").
 */
import { Platform } from 'react-native';
import { launchCameraAsync, launchImageLibraryAsync, requestCameraPermissionsAsync } from 'expo-image-picker';
import { createOcrEngine, UnsupportedImage, UnsupportedJpeg, type OcrEngine, type PageReading } from '@calmind/core';
import { APP_NAME } from '../brand';
import { decodeWithPlatform, ocrRuntime, ocrRuntimeAvailable } from '../ocr/runtime';
import { preparePicture } from '../ocr/prepare';
import { pickOptions, readAll, type Read } from '../ocr/readflow';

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
  const pick = pickOptions(!!options.camera);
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

/** One picture read: resized on the device when it is larger than the shared
 *  target, then read. Only a format the shared decoders do not take at all
 *  (HEIC, WebP) goes to the platform's decoder, where there is one; a JPEG
 *  the shared decoder refuses is refused here as everywhere. */
async function readOne(uri: string, shouldStop?: () => boolean): Promise<Read> {
  const picture = await preparePicture(uri);
  if ('pixels' in picture) {
    const read = await theEngine().readPixels(picture.pixels, { shouldStop });
    return picture.platformDecoded ? { ...read, platformDecoded: true } : read;
  }
  const { bytes } = picture;
  try {
    return await theEngine().read(bytes, { shouldStop });
  } catch (err) {
    if (err instanceof UnsupportedJpeg) throw new Error(`That photo cannot be read: ${err.message}. Save it as an ordinary JPEG or PNG.`);
    if (!(err instanceof UnsupportedImage)) throw err;
    const pixels = await decodeWithPlatform(uri);
    if (!pixels) throw new Error('That picture is in a format the reader cannot open — try a JPEG or PNG.');
    return { ...(await theEngine().readPixels(pixels, { shouldStop })), platformDecoded: true };
  }
}

/**
 * Reads each picture in turn (readflow.ts readAll): a partial failure throws
 * with the good readings attached as `readings` (null where one failed).
 */
export async function readImages(
  uris: string[],
  onProgress: (done: number, total: number) => void,
  shouldStop?: () => boolean,
): Promise<(Read | null)[]> {
  if (!ocrSupported()) throw new Error(OCR_UNSUPPORTED);
  return readAll(uris, readOne, onProgress, shouldStop);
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
