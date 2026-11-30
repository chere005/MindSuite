/**
 * The OCR runtime in a browser and in the desktop shell (a webview over the
 * same export): onnxruntime-web, wasm, CPU. Two threads when the page is
 * cross-origin isolated, one otherwise; inference runs in ORT's proxy worker,
 * off the page's main thread.
 *
 * ORT is not bundled by Metro. tools/stage-ort-web.mjs copies the runtime from
 * node_modules into app/public/ort-<version>/ (served as static files beside
 * the app, never from a CDN), and the script is added to the page on the first
 * read, so nobody downloads it who never imports a photo.
 */
import { Asset } from 'expo-asset';
import type { ModelName, OcrRuntime, OcrSession, Rgba } from '@calmind/core';
import { MODEL_ASSETS } from './models';
import { ORT_WEB_DIR } from './ortversion';

type OrtWeb = {
  env: { wasm: { numThreads: number; proxy: boolean; wasmPaths: unknown } };
  InferenceSession: { create(bytes: Uint8Array, options: object): Promise<{ inputNames: string[]; outputNames: string[]; run(feeds: object): Promise<Record<string, { data: unknown; dims: readonly number[] }>> }> };
  Tensor: new (type: 'float32', data: Float32Array, dims: number[]) => object;
};

export function ocrRuntimeAvailable(): boolean {
  return typeof WebAssembly === 'object' && typeof document !== 'undefined';
}

/** Where the app is served from: the directory of this page (…/MealMind/). */
function appBase(): string {
  const here = new URL('.', document.baseURI).href;
  return here.endsWith('/') ? here : here + '/';
}

let ortLoad: Promise<OrtWeb> | null = null;
function loadOrt(): Promise<OrtWeb> {
  if (ortLoad) return ortLoad;
  ortLoad = new Promise<OrtWeb>((resolve, reject) => {
    const base = `${appBase()}${ORT_WEB_DIR}/`;
    const tag = document.createElement('script');
    tag.src = `${base}ort.wasm.min.js`;
    tag.async = true;
    tag.onload = () => {
      const ort = (globalThis as { ort?: OrtWeb }).ort;
      if (!ort) { reject(new Error('the OCR runtime did not load')); return; }
      const isolated = (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated === true;
      ort.env.wasm.numThreads = isolated ? 2 : 1;
      ort.env.wasm.proxy = true;
      ort.env.wasm.wasmPaths = { mjs: `${base}ort-wasm-simd-threaded.mjs`, wasm: `${base}ort-wasm-simd-threaded.wasm` };
      resolve(ort);
    };
    tag.onerror = () => reject(new Error('the OCR runtime could not be fetched'));
    document.head.appendChild(tag);
  });
  ortLoad.catch(() => { ortLoad = null; });
  return ortLoad;
}

const bytesCache = new Map<ModelName, Promise<Uint8Array>>();
function modelBytes(model: ModelName): Promise<Uint8Array> {
  let got = bytesCache.get(model);
  if (!got) {
    got = (async () => {
      const uri = Asset.fromModule(MODEL_ASSETS[model]).uri;
      const res = await fetch(uri);
      if (!res.ok) throw new Error(`the ${model} model could not be fetched (${res.status})`);
      return new Uint8Array(await res.arrayBuffer());
    })();
    got.catch(() => bytesCache.delete(model));
    bytesCache.set(model, got);
  }
  return got;
}

export function ocrRuntime(): OcrRuntime {
  return {
    modelBytes,
    openSession: async (model): Promise<OcrSession> => {
      const ort = await loadOrt();
      // A copy: the proxy worker takes the buffer it is handed, and the
      // alphabet reader still needs these bytes.
      const session = await ort.InferenceSession.create((await modelBytes(model)).slice(), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
      return {
        run: async (input, dims) => {
          // A copy again: the proxy worker detaches what it is given, and the
          // pipeline hands the same strip to both recognisers.
          const out = await session.run({ [session.inputNames[0]!]: new ort.Tensor('float32', input.slice(), dims) });
          const t = out[session.outputNames[0]!]!;
          return { data: t.data as Float32Array, dims: t.dims };
        },
      };
    },
  };
}

/** A picked picture's bytes (a blob: or data: url from the file input). */
export async function readFileBytes(uri: string): Promise<Uint8Array> {
  const res = await fetch(uri);
  if (!res.ok) throw new Error('that picture could not be opened');
  return new Uint8Array(await res.arrayBuffer());
}

/**
 * The browser's own decoder, for formats the shared ones do not take at all
 * (HEIC in Safari, WebP). Its pixels differ by browser, so only those formats
 * go this way and the reading is marked platformDecoded; every JPEG and PNG
 * is decoded by the shared decoders.
 */
export async function decodeWithPlatform(uri: string): Promise<Rgba | null> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return null;
  try {
    const blob = await (await fetch(uri)).blob();
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0);
    const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    return { width: bitmap.width, height: bitmap.height, data };
  } catch {
    return null;
  }
}
