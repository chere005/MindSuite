// Per-stage read time of the 12 MP fixture at each longest side, ONE
// resampler for every size (the Android stand-in's bilinear, JPEG 0.95, from
// resample.swift), so size is the only thing that changes; plus the old path
// (the 12 MP JPEG itself, shrunk by a whole factor to 2016 inside the shared
// decoder). Each size runs in its own `node --jitless` (the Hermes stand-in;
// pass --jit for V8's JIT) after a warm-up that loads the models; reports
// mean and min..max over the runs. macOS only (swiftc).
// Usage: node tools/ocr-resize/bench-stages.mjs [--runs 3] [--jit] [--sides 1280,2016,2560]
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; };
const runs = Number(arg('--runs', '3'));
const sides = arg('--sides', '1280,2016,2560').split(',').map(Number);
const jit = process.argv.includes('--jit');
const photo = join(root, 'app/test/fixtures/ocr/photo-recipe-hand-noteworthy-12mp.jpg'); // 4032 x 3024
const tmp = mkdtempSync(join(tmpdir(), 'ocr-bench-'));
const bin = join(tmp, 'resample');
execFileSync('swiftc', ['-O', '-o', bin, join(here, 'resample.swift')], { stdio: 'inherit' });
const entry = join(tmp, 'bench-entry.mjs');
await build({ entryPoints: [join(here, 'bench-entry.ts')], bundle: true, format: 'esm', platform: 'node', external: ['onnxruntime-node'], outfile: entry, logLevel: 'warning',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" } });
const ortNode = createRequire(join(root, 'app/package.json')).resolve('onnxruntime-node');
const cases = [['12 MP JPEG, shared decoder shrinks to 2016 (old path)', photo], ...sides.map((s) => {
  const out = join(tmp, `side-${s}.jpg`);
  execFileSync(bin, ['android', photo, out, String(s), String(Math.round((3024 * s) / 4032)), '0.95']);
  return [`${s} x ${Math.round((3024 * s) / 4032)} JPEG 0.95`, out];
})];
const stat = (xs) => `${Math.round(xs.reduce((a, b) => a + b, 0) / xs.length)} (${Math.min(...xs)}..${Math.max(...xs)})`;
console.log(`node ${jit ? '(JIT)' : '--jitless'}, ${runs} runs each, ms: mean (min..max)`);
console.log('| input | read size | total | decode | detect | recognise |\n|---|---|---|---|---|---|');
for (const [name, file] of cases) {
  const out = execFileSync(process.execPath, [...(jit ? [] : ['--jitless']), entry, join(root, 'app/assets/ocr'), file, String(runs)], { env: { ...process.env, ORT_NODE: ortNode }, encoding: 'utf8' });
  const rows = out.trim().split('\n').map((l) => JSON.parse(l));
  console.log(`| ${name} | ${rows[0].size.join(' x ')} | ${stat(rows.map((r) => r.total))} | ${stat(rows.map((r) => r.decode))} | ${stat(rows.map((r) => r.detect))} | ${stat(rows.map((r) => r.recognise))} |`);
}
