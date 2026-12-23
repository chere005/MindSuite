/**
 * A phone's words are larger than the sizes the screens were written with (Typography.tsx). A control that keeps a fixed
 * height must still hold a whole line of them: iOS cuts what a box cannot hold, where a browser lets it spill and looks fine.
 */
import { readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' }, Text: 'Text', TextInput: 'TextInput', StyleSheet: { flatten: (s: unknown) => s, create: (styles: unknown) => styles },
}));

const { PHONE_STEPS, phoneSize } = await import('../src/Typography');

/** Source Sans 3's line box, in ems. */
const LINE = 1.26;

/** The height and padding a phone draws a named style with: its declarations, the later name's over the earlier's. */
function box(file: string, ...names: string[]) {
  const source = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
  const out = { height: undefined as number | undefined, least: 0, pad: 0, border: 0 };
  for (const name of names) {
    const found = new RegExp(`^  ${name}: \\{([\\s\\S]*?)\\}(?=,\\n|,? *$)`, 'm').exec(source)?.[1];
    expect(found, `${file} has a style ${name}`).toBeDefined();
    const height = /(?<![A-Za-z])height: ('auto'|[\d.]+)/.exec(found!)?.[1];
    if (height) out.height = height === "'auto'" ? undefined : Number(height);
    out.least = Number(/minHeight: ([\d.]+)/.exec(found!)?.[1] ?? out.least);
    out.pad = Number(/paddingVertical: (?:ringPad\()?([\d.]+)/.exec(found!)?.[1] ?? out.pad);
    if (/borderWidth/.test(found!)) out.border = 1;
  }
  return out;
}

const CONTROLS: [string, string[], number, number][] = [
  // file, its styles on a phone, the size drawn, the height it has at the default size
  ['components/SuiteTopBar.tsx', ['accountFace'], phoneSize(14), 32],
  ['shell/TopBar.tsx', ['pillFace'], phoneSize(13), 34],
  ['panels/day/TodoSection.tsx', ['go', 'goPhone'], phoneSize(12), 26],
  ['panels/week/PeriodTodos.tsx', ['go', 'goPhone'], phoneSize(12), 28],
  ['picker/RhythmEditor.tsx', ['input', 'inputPhone'], PHONE_STEPS.body, 32],
  ['components/DateSheet.tsx', ['month'], phoneSize(14), 44],
  ['panels/day/PrioritiesSection.tsx', ['move', 'movePhone'], phoneSize(13), 24],
];

test.each(CONTROLS)('%s %s holds a whole line of its phone text', (file, names, size, height) => {
  const b = box(file, ...names);
  // The text, its padding and outline fit the box's height; a box that grows is as tall as they are, and no taller than before.
  const needs = size * LINE + 2 * (b.pad + b.border);
  expect(needs, `${needs.toFixed(1)} in ${height}`).toBeLessThanOrEqual(height + 0.5);
  expect(b.height ?? b.least).toBe(height);
});
