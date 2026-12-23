/**
 * No outline may be written one pixel wide.
 *
 * The owner, 2026-12-22, after several UI passes: rounded pills still looked
 * pixelated on Windows at 125%. A border of 1 (or a hairline) is one device
 * pixel at any scale under 200%: solid on its straight edges, broken on its
 * curves. Every full border takes its width from src/ring.ts, which is two
 * device pixels below 2x. `npm run test:round` measures the result on the
 * exported app; this catches the literal before an export exists.
 *
 * One-sided rules (borderBottomWidth and friends) divide square rows and stay.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, test } from 'vitest';

const SRC = join(__dirname, '../src');
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []);

test('every full border takes its width from ring.ts', () => {
  const thin = /\b(?:borderWidth|outlineWidth)\s*:\s*(?:1(?:\.\d+)?\b|0?\.\d+|StyleSheet\.hairlineWidth)|\b(?:box-?[sS]hadow)\b[^\n]*\b0 0 0 1(?:\.5)?px/;
  const found: string[] = [];
  for (const file of files(SRC)) {
    if (file.endsWith('ring.ts')) continue;
    readFileSync(file, 'utf8').split('\n').forEach((line, i) => { if (thin.test(line)) found.push(`${relative(SRC, file)}:${i + 1}  ${line.trim().slice(0, 120)}`); });
  }
  expect(found.join('\n'), 'use RING from src/ring.ts for the width').toBe('');
});
