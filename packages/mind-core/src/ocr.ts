// @mind/core/ocr: the shared on-device OCR (PaddleOCR PP-OCRv5 mobile through
// ONNX Runtime) and the JS picture decoders in front of it. The bodies live in
// src/ocr/. ppocr-core.ts there is canonical; NoteMind (since 1.4.0, OCR_CONFIG
// v2) pins a byte copy at src/ocr/ppocr-core.ts, checked by the NoteMind external
// entry in tools/shared-files.json (node tools/check-shared.mjs --external).
// engine.ts adds what the apps share around it: PHOTO_MAX_SIDE / resizeTarget,
// the one size a platform resizes a photo to before the JS decoder reads it.
export { OCR_CONFIG, withConfig, readText, ctcAlphabet, readingOrder } from './ocr/ppocr-core';
export type { ModelName, OcrConfig, OcrLine, OcrResult, OcrWord, Rgba, RunModel, Alphabets } from './ocr/ppocr-core';
export { decodeJpeg, isJpeg, jpegLayout, MAX_JPEG_PIXELS, orient, UnsupportedJpeg } from './ocr/jpeg';
export { decodePng, isPng } from './ocr/png';
export { createOcrEngine, decodeImage, pictureLayout, resizeTarget, shrinkToFit, PHOTO_JPEG_QUALITY, PHOTO_MAX_SIDE, UnsupportedImage } from './ocr/engine';
export type { EngineOptions, OcrEngine, OcrRuntime, OcrSession, PageReading, ReadCall, ScoredLine, ScoredWord } from './ocr/engine';
