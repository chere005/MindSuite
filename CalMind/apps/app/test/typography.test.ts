/**
 * The phone text sizes (the owner, 2026-12-23). src/Typography.tsx is the one place for them, in every React Native app of the
 * suite; these pin the map, and that a wide layout changes nothing.
 */
import { expect, test, vi } from 'vitest';

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' }, Text: 'Text', TextInput: 'TextInput', StyleSheet: { flatten: (s: unknown) => s, create: (styles: unknown) => styles },
}));

const { PHONE_STEPS, phoneSize, phoneInputSize, phoneTextStyle, fittedSize } = await import('../src/Typography');

test('every written size lands on its step', () => {
  const table: [number[], number][] = [
    [[8, 9, 10, 11, 11.5], 13],
    [[12, 12.5, 13, 14], 15],
    [[15, 16, 17], 18],
    [[18, 19, 20, 22], 20],
    [[24, 26], 28],
  ];
  for (const [written, drawn] of table) for (const size of written) expect(phoneSize(size), `${size}`).toBe(drawn);
  expect(phoneSize(34)).toBe(34);
});

test('a larger written size is never drawn smaller than a smaller one, and nothing under 13', () => {
  let last = 0;
  for (let size = 6; size <= 48; size += 0.5) {
    const drawn = phoneSize(size);
    expect(drawn, `${size}`).toBeGreaterThanOrEqual(Math.max(last, PHONE_STEPS.min));
    last = drawn;
  }
});

test('an input reads as body text', () => {
  expect(phoneInputSize()).toBe(18);
  for (const size of [14, 15, 16, 17]) expect(phoneInputSize(size)).toBe(18);
  expect(phoneInputSize(12)).toBe(15);
  expect(phoneInputSize(22)).toBe(20);
  expect(phoneTextStyle(undefined, undefined, true)).toEqual({ fontSize: 18 });
});

test('the line height grows with its size', () => {
  expect(phoneTextStyle({ fontSize: 14, lineHeight: 21 })).toEqual({ fontSize: 15, lineHeight: 23 });
  expect(phoneTextStyle({ fontSize: 15, lineHeight: 21 }, 'body')).toEqual({ fontSize: 18, lineHeight: 25 });
});

test('a step names the role; keep leaves the size; an unsized text inherits', () => {
  expect(phoneTextStyle({ fontSize: 14 }, 'body')).toEqual({ fontSize: 18 });
  expect(phoneTextStyle(undefined, 'heading')).toEqual({ fontSize: 20 });
  expect(phoneTextStyle({ fontSize: 9 }, 'keep')).toBeNull();
  expect(phoneTextStyle({ color: 'red' })).toBeNull();
  expect(phoneTextStyle(undefined)).toBeNull();
});

test('small all-capital headings lose their capitals and spacing on a phone', () => {
  expect(phoneTextStyle({ fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5 }))
    .toEqual({ fontSize: 13, textTransform: 'none', letterSpacing: 0 });
});

test('the same input gives the same registered style, never a fresh object', () => {
  expect(phoneTextStyle({ fontSize: 14, lineHeight: 21 })).toBe(phoneTextStyle({ fontSize: 14, lineHeight: 21, color: 'red' }));
  expect(phoneTextStyle(undefined, 'body')).toBe(phoneTextStyle({ fontSize: 14 }, 'body'));
  expect(phoneTextStyle({ fontSize: 11, textTransform: 'uppercase' })).toBe(phoneTextStyle({ fontSize: 11, textTransform: 'uppercase' }));
  expect(phoneTextStyle({ fontSize: 14 })).not.toBe(phoneTextStyle({ fontSize: 14, lineHeight: 21 }));
});

test('past 1.2 the text setting takes back the phone\'s larger size, and text is never smaller than the wide one', () => {
  const scales = [1, 1.2, 1.235, 1.35, 1.8, 2.2];
  for (const written of [9, 11, 12, 13, 14, 15, 16, 17, 18, 20, 24, 28]) {
    const mapped = phoneSize(written);
    let before = 0;
    for (const scale of scales) {
      const drawn = fittedSize(mapped, written, scale) * scale;
      expect(drawn, `${written} at ${scale}`).toBeGreaterThanOrEqual(written * scale - 0.01);
      expect(drawn).toBeLessThanOrEqual(Math.max(mapped * 1.2, written * scale) + 0.01);
      expect(drawn).toBeGreaterThanOrEqual(before - 0.01);
      if (scale <= 1.2) expect(fittedSize(mapped, written, scale)).toBe(mapped);
      before = drawn;
    }
  }
  // An element that stops following the setting stops here too.
  expect(fittedSize(15, 13, 2.2, 1.2)).toBe(15);
  expect(fittedSize(18, 14, 2, 1.35)).toBeCloseTo(Math.max(18 * 1.2, 14 * 1.35) / 1.35, 2);
  // The line shrinks with the size and keeps room for the letters.
  const style = phoneTextStyle({ fontSize: 14, lineHeight: 16 }, undefined, false, 2)!;
  expect(style.lineHeight!).toBeGreaterThanOrEqual(style.fontSize! * 1.26);
  expect(phoneTextStyle({ fontSize: 14, lineHeight: 21 }, undefined, false, 1)).toEqual({ fontSize: 15, lineHeight: 23 });
});
