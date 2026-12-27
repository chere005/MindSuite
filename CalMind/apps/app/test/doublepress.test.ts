/** A double-click acts only in the card it began in (components/doublepress.ts). */
import { describe, expect, test } from 'vitest';
import { DOUBLE_MS, DOUBLE_PX, strayPress, type Press } from '../src/components/doublepress';

const day = {};
const editor = {};
const first: Press = { at: 1000, x: 200, y: 300, where: day };
const then = (p: Partial<Press>): Press => ({ at: 1120, x: 201, y: 300, where: editor, ...p });

describe('strayPress', () => {
  test('the second half landing in a card that came under the pointer is stray', () => {
    expect(strayPress(first, then({}))).toBe(true);
    // Begun outside the pane: on the list a card slid over.
    expect(strayPress({ ...first, where: null }, then({}))).toBe(true);
  });
  test('a double-click inside one card is its own business', () => {
    expect(strayPress(first, then({ where: day }))).toBe(false);
  });
  test('a press later, or elsewhere, is a new one', () => {
    expect(strayPress(first, then({ at: first.at + DOUBLE_MS }))).toBe(false);
    expect(strayPress(first, then({ x: first.x + DOUBLE_PX + 1 }))).toBe(false);
    expect(strayPress(first, then({ y: first.y - DOUBLE_PX - 1 }))).toBe(false);
    expect(strayPress(null, then({}))).toBe(false);
  });
});
