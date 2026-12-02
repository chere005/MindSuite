/**
 * What the app ships for the photo reader is what the shared engine expects:
 * the model files' sha256 and size (OCR_CONFIG.models), and one ONNX Runtime
 * release on every platform (react-native, web, and node in these tests).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OCR_CONFIG } from '@calmind/core';
import { ORT_WEB_DIR } from '../src/ocr/ortversion';
import { MODEL_DIR } from './ocrruntimes';

const req = createRequire(import.meta.url);

describe('the bundled models', () => {
  it.each(Object.entries(OCR_CONFIG.models))('%s: the bytes OCR_CONFIG names', (_m, model) => {
    const bytes = readFileSync(join(MODEL_DIR, model.file));
    expect(bytes.length).toBe(model.bytes);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(model.sha256);
  });
});

describe('one ONNX Runtime release everywhere', () => {
  const app = JSON.parse(readFileSync(join(MODEL_DIR, '../../package.json'), 'utf8'));
  const pinned = (name: string) => app.dependencies[name] ?? app.devDependencies[name];
  it('react-native, web and node are pinned to the same exact version, and installed as pinned', () => {
    const versions = ['onnxruntime-react-native', 'onnxruntime-web', 'onnxruntime-node'].map(pinned);
    expect(new Set(versions).size).toBe(1);
    expect(versions[0]).toMatch(/^\d+\.\d+\.\d+$/);
    expect(req('onnxruntime-node').env.versions.node).toBe(versions[0]);
    expect(req('onnxruntime-react-native/package.json').version).toBe(versions[0]);
    expect(req('onnxruntime-web').env.versions.web).toBe(versions[0]);
    expect(ORT_WEB_DIR).toBe(`ort-${versions[0]}`);
  });
});
