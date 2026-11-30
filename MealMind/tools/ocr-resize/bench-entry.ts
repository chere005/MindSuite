// One timed read per run of one picture on onnxruntime-node, for
// bench-stages.mjs (bundled by it; run under `node --jitless`, the Hermes
// stand-in). Prints one JSON line per run: the engine's own stage timings.
// Usage (bundled): node [--jitless] bench-entry.mjs <models dir> <picture> <runs>
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { createOcrEngine, OCR_CONFIG, type ModelName } from '@calmind/core';

const [models, picture, runs] = process.argv.slice(2);
const req = createRequire(import.meta.url);
const ort = req(process.env.ORT_NODE ?? 'onnxruntime-node'); // bench-stages.mjs names it: the bundle runs from a temp folder
const bytes = (m: ModelName) => new Uint8Array(readFileSync(join(models!, OCR_CONFIG.models[m].file)));
const engine = createOcrEngine({
  modelBytes: async (m) => bytes(m),
  openSession: async (m) => {
    const s = await ort.InferenceSession.create(bytes(m), { executionProviders: ['cpu'], intraOpNumThreads: 2, interOpNumThreads: 1, executionMode: 'sequential', graphOptimizationLevel: 'all' });
    return { run: async (input, dims) => { const o = (await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', input, dims) }))[s.outputNames[0]]; return { data: o.data as Float32Array, dims: o.dims }; } };
  },
});
await engine.warm();
const file = new Uint8Array(readFileSync(picture!));
for (let i = 0; i < Number(runs); i++) {
  const t0 = performance.now();
  const r = await engine.read(file);
  console.log(JSON.stringify({ total: Math.round(performance.now() - t0), ...r.timing, size: [r.width, r.height] }));
}
