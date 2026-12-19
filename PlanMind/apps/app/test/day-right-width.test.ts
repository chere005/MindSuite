import { describe, expect, it } from 'vitest';
import { COL_MIN, defaultRight, parseStored, rightRange, rightWidth } from '../src/panels/day/day-right-width';

describe('the Day right column width', () => {
  it('is the equal split when nothing is chosen', () => {
    expect(rightWidth(1000, null)).toBe(defaultRight(1000));
    expect(defaultRight(1000)).toBe(488);
  });
  it('keeps each column at COL_MIN or more', () => {
    expect(rightRange(1000)).toEqual({ min: COL_MIN, max: 696 });
    expect(rightWidth(1000, 900)).toBe(696);
    expect(rightWidth(1000, 300)).toBe(300);
    expect(rightWidth(1000, 1000, 100)).toBe(COL_MIN);
  });
  it('lets a live width win over the chosen one', () => { expect(rightWidth(1000, 300, 400)).toBe(400); });
  it('does not resize a container too narrow for two columns', () => {
    expect(rightRange(570)).toBeNull();
    expect(rightWidth(570, 400)).toBe(defaultRight(570));
  });
  it('reads only usable stored values', () => {
    expect(parseStored(null)).toBeNull();
    expect(parseStored('abc')).toBeNull();
    expect(parseStored('100')).toBeNull();
    expect(parseStored('412.4')).toBe(412);
  });
});
