/**
 * The three PP-OCRv5 mobile models (assets/ocr, sha256 in OCR_CONFIG.models),
 * as Metro asset references. Requiring an asset bundles a REFERENCE, never the
 * bytes: the JS bundle stays its size, native builds carry the files beside it
 * (29.3 MB) and the web serves them as static files fetched on the first read.
 */
import type { ModelName } from '@calmind/core';

export const MODEL_ASSETS: Record<ModelName, number> = {
  det: require('../../assets/ocr/ch_PP-OCRv5_det_mobile.onnx'),
  rec: require('../../assets/ocr/en_PP-OCRv5_rec_mobile.onnx'),
  recMulti: require('../../assets/ocr/ch_PP-OCRv5_rec_mobile.onnx'),
};
