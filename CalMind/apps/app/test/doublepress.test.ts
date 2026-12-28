/** A double-click acts, in the pane, only in the card it began in (components/doublepress.ts). */
import { describe, expect, test } from 'vitest';
import { DOUBLE_MS, DOUBLE_PX, WELL, strayPress, type Press } from '../src/components/doublepress';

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
  test('so is one landing on the bare well, wherever it began', () => {
    for (const where of [day, WELL, null]) expect(strayPress({ ...first, where }, then({ where: WELL }))).toBe(true);
    expect(strayPress({ ...first, where: WELL }, then({ where: day }))).toBe(true);
  });
  test('outside the pane is not the guard\'s business', () => {
    expect(strayPress(first, then({ where: null }))).toBe(false);
  });
  test('a double-click inside one card is its own business', () => {
    expect(strayPress(first, then({ where: day }))).toBe(false);
  });
  test('a click that opened a window does not press what is in it, nor one that closed it the page', () => {
    const page = 'page';
    const button = {};
    const backdrop = {};
    for (const where of [button, backdrop]) {
      expect(strayPress({ ...first, where: page }, then({ where }))).toBe(true);
      expect(strayPress({ ...first, where }, then({ where: page }))).toBe(true);
    }
    expect(strayPress({ ...first, where: page }, then({ where: page }))).toBe(false);
  });
  test('a press later, or elsewhere, is a new one', () => {
    expect(strayPress(first, then({ at: first.at + DOUBLE_MS }))).toBe(false);
    expect(strayPress(first, then({ x: first.x + DOUBLE_PX + 1 }))).toBe(false);
    expect(strayPress(first, then({ y: first.y - DOUBLE_PX - 1 }))).toBe(false);
    expect(strayPress(null, then({}))).toBe(false);
  });
});
