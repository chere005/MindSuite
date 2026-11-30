// @mind/core/ocr: the shared on-device OCR (PaddleOCR PP-OCRv5 mobile through
// ONNX Runtime) and the JS picture decoders in front of it. The bodies live in
// src/ocr/; ppocr-core.ts there is the canonical copy NoteMind pins
// (tools/shared-files.json, external entry notemind-ocr-ppocr-core-ts).
export { OCR_CONFIG, withConfig, readText, ctcAlphabet, readingOrder } from './ocr/ppocr-core';
export type { ModelName, OcrConfig, OcrLine, OcrResult, OcrWord, Rgba, RunModel, Alphabets } from './ocr/ppocr-core';
export { decodeJpeg, isJpeg, orient, UnsupportedJpeg } from './ocr/jpeg';
export { decodePng, isPng } from './ocr/png';
export { createOcrEngine, decodeImage, shrinkToFit, UnsupportedImage } from './ocr/engine';
export type { EngineOptions, OcrEngine, OcrRuntime, OcrSession, PageReading, ReadCall, ScoredLine, ScoredWord } from './ocr/engine';
