/**
 * Phone text is never under 13 (the owner, 2026-12-23). The app's Typography maps every size that goes through it, so what
 * can still be small is text that goes round it: react-native's own Text, an SVG label with a size written as a number, or
 * step="keep" on a small size. These read the screens' sources for the three.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

const src = join(__dirname, '../../../apps/app/src');
const files = readdirSync(src, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.tsx') && !f.endsWith('Typography.tsx'))
  .map((f) => ({ name: f, text: readFileSync(join(src, f), 'utf8') }));

test('no screen takes Text or TextInput straight from react-native', () => {
  expect(files.length).toBeGreaterThan(10);
  const round = files.filter((f) => [...f.text.matchAll(/import\s*\{([^}]*)\}\s*from\s*'react-native'/g)]
    .some((m) => m[1]!.split(',').some((name) => /^\s*(Text|TextInput)(\s+as\s+\w+)?\s*$/.test(name))));
  expect(round.map((f) => f.name)).toEqual([]);
});

test('no SVG label has a size written as a number', () => {
  const fixed = files.filter((f) => /<SvgText\b[^>]*fontSize=\{\s*\d/.test(f.text));
  expect(fixed.map((f) => f.name)).toEqual([]);
});

test('nothing keeps a written size under 13 on a phone', () => {
  const small = files.flatMap((f) => [...f.text.matchAll(/step="keep"[^>]*fontSize:\s*(\d+(\.\d+)?)/g)]
    .filter((m) => Number(m[1]) < 13).map((m) => `${f.name}: ${m[1]}`));
  expect(small).toEqual([]);
});
