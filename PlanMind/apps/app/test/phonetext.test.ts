/**
 * Phone text is never under 13 (the owner, 2026-12-23). src/Typography.tsx maps every size that goes through it, so what can
 * still be small is text that goes round it: react-native's own Text or TextInput, or a raw web element made without giving
 * its style the phone size.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

const src = join(__dirname, '../src');
const files = readdirSync(src, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.tsx') && !f.endsWith('Typography.tsx'))
  .map((f) => ({ name: f.replaceAll('\\', '/'), text: readFileSync(join(src, f), 'utf8') }));

test('no screen takes Text or TextInput straight from react-native', () => {
  expect(files.length).toBeGreaterThan(10);
  const round = files.filter((f) => [...f.text.matchAll(/import\s*\{([^}]*)\}\s*from\s*'react-native'/g)]
    .some((m) => m[1]!.split(',').some((name) => /^\s*(Text|TextInput)(\s+as\s+\w+)?\s*$/.test(name))));
  expect(round.map((f) => f.name)).toEqual([]);
});

test('a raw web element with words gets the phone size', () => {
  // WeekChores builds a table's frame only: its words are Txt inside the cells.
  const frameOnly = ['panels/chores/WeekChores.tsx'];
  const raw = files.filter((f) => f.text.includes('unstable_createElement') && !f.text.includes('phoneTextStyle'));
  expect(raw.map((f) => f.name).filter((name) => !frameOnly.includes(name))).toEqual([]);
});
