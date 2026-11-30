/**
 * The OCR runtime on iOS and Android: onnxruntime-react-native, CPU provider,
 * two threads (docs: the OCR benchmark's per-platform table). Inference runs
 * on ONNX Runtime's own threads; only the shared pre- and post-processing
 * (@mind/core/ocr) runs in JS.
 *
 * The native module ships with a dev-client / prebuilt build. A build without
 * it (Expo Go, an older install) reports ocrRuntimeAvailable() false instead
 * of crashing at import: onnxruntime-react-native calls its native install()
 * the moment it is loaded, so it is required only after the check.
 */
import { NativeModules } from 'react-native';
import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import type { ModelName, OcrRuntime, OcrSession, Rgba } from '@calmind/core';
import { MODEL_ASSETS } from './models';

export function ocrRuntimeAvailable(): boolean {
  return !!NativeModules.Onnxruntime;
}

type Ort = typeof import('onnxruntime-react-native');
let ort: Ort | null = null;
function load(): Ort {
  if (!ort) ort = require('onnxruntime-react-native') as Ort;
  return ort;
}

/** The model as a local file: bundled assets are copied out of the app once. */
async function modelUri(model: ModelName): Promise<string> {
  const asset = Asset.fromModule(MODEL_ASSETS[model]);
  if (!asset.localUri) await asset.downloadAsync();
  if (!asset.localUri) throw new Error(`the ${model} model is missing from this build`);
  return asset.localUri;
}

export function ocrRuntime(): OcrRuntime {
  return {
    modelBytes: async (model) => new File(await modelUri(model)).bytes(),
    openSession: async (model): Promise<OcrSession> => {
      const { InferenceSession, Tensor } = load();
      const path = (await modelUri(model)).replace(/^file:\/\//, '');
      const session = await InferenceSession.create(path, {
        executionProviders: ['cpu'],
        intraOpNumThreads: 2,
        interOpNumThreads: 1,
        executionMode: 'sequential',
        graphOptimizationLevel: 'all',
      });
      return {
        run: async (input, dims) => {
          const out = await session.run({ [session.inputNames[0]!]: new Tensor('float32', input, dims) });
          const t = out[session.outputNames[0]!]!;
          return { data: t.data as Float32Array, dims: t.dims };
        },
      };
    },
  };
}

/** A picked picture's bytes (a file:// or content:// uri from the picker). */
export async function readFileBytes(uri: string): Promise<Uint8Array> {
  return new File(uri).bytes();
}

/** No platform decoder on native: the picker hands back JPEG, which the shared decoder reads. */
export async function decodeWithPlatform(_uri: string): Promise<Rgba | null> {
  return null;
}
