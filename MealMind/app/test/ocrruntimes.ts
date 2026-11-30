/**
 * The two ONNX runtimes the app's OCR runs on, for tests in node:
 * onnxruntime-node (the CPU kernels onnxruntime-react-native ships on iOS and
 * Android) and onnxruntime-web (the wasm the browser and the desktop shell
 * run). Both open the same bundled model files; nothing else differs, which is
 * the point of the shared engine.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { OCR_CONFIG, type ModelName, type OcrRuntime } from '@calmind/core';

const here = dirname(fileURLToPath(import.meta.url));
export const MODEL_DIR = resolve(here, '../assets/ocr');
export const FIXTURES = resolve(here, 'fixtures/ocr');
const req = createRequire(import.meta.url);

const bytes = (m: ModelName) => new Uint8Array(readFileSync(join(MODEL_DIR, OCR_CONFIG.models[m].file)));

export function nodeRuntime(): OcrRuntime {
  const ort = req('onnxruntime-node');
  return {
    modelBytes: async (m) => bytes(m),
    openSession: async (m) => {
      const s = await ort.InferenceSession.create(bytes(m), { executionProviders: ['cpu'], intraOpNumThreads: 2, interOpNumThreads: 1, executionMode: 'sequential', graphOptimizationLevel: 'all' });
      return { run: async (input, dims) => { const o = (await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', input, dims) }))[s.outputNames[0]]; return { data: o.data as Float32Array, dims: o.dims }; } };
    },
  };
}

export function webRuntime(): OcrRuntime {
  // The package's exports map has a node entry that is the same wasm build.
  const ort = req('onnxruntime-web');
  const dist = dirname(req.resolve('onnxruntime-web'));
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = { mjs: pathToFileURL(join(dist, 'ort-wasm-simd-threaded.mjs')).href, wasm: pathToFileURL(join(dist, 'ort-wasm-simd-threaded.wasm')).href };
  return {
    modelBytes: async (m) => bytes(m),
    openSession: async (m) => {
      const s = await ort.InferenceSession.create(bytes(m), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
      return { run: async (input, dims) => { const o = (await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', input, dims) }))[s.outputNames[0]]; return { data: o.data as Float32Array, dims: o.dims }; } };
    },
  };
}
