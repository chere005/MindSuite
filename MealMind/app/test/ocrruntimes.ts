/**
 * The ONNX runtimes the app's OCR is tested on in node: onnxruntime-node
 * (native CPU kernels, the stand-in for onnxruntime-react-native, which needs
 * a device) and onnxruntime-web (the wasm the browser and the desktop shell
 * run). All three packages are pinned to ONE ONNX Runtime release
 * (test/ocr-assets.test.ts checks it), so node runs the same release of the
 * CPU kernels the phones do; on this Apple Silicon Mac, the same arm64 build
 * of them. Running the fixtures through onnxruntime-react-native itself needs
 * an emulator or a device and is not part of this suite.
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
