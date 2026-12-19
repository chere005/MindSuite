import { describe, expect, it } from 'vitest';
import { COL_MIN, defaultRight, parseStored, rightRange, rightWidth } from '../src/panels/right-col-width';

describe('the right column width (Day, Week)', () => {
  it('is the equal split when nothing is chosen', () => {
    expect(rightWidth(1000, 24, null)).toBe(defaultRight(1000, 24));
    expect(defaultRight(1000, 24)).toBe(488);
    expect(defaultRight(1000, 12)).toBe(494);
  });
  it('keeps each column at COL_MIN or more', () => {
    expect(rightRange(1000, 24)).toEqual({ min: COL_MIN, max: 696 });
    expect(rightRange(1000, 12)).toEqual({ min: COL_MIN, max: 708 });
    expect(rightWidth(1000, 24, 900)).toBe(696);
    expect(rightWidth(1000, 24, 300)).toBe(300);
    expect(rightWidth(1000, 24, 1000, 100)).toBe(COL_MIN);
  });
  it('lets a live width win over the chosen one', () => { expect(rightWidth(1000, 24, 300, 400)).toBe(400); });
  it('does not resize a container too narrow for two columns', () => {
    expect(rightRange(570, 24)).toBeNull();
    expect(rightWidth(570, 24, 400)).toBe(defaultRight(570, 24));
    expect(rightRange(572, 12)).toEqual({ min: COL_MIN, max: COL_MIN });
  });
  it('reads only usable stored values', () => {
    expect(parseStored(null)).toBeNull();
    expect(parseStored('abc')).toBeNull();
    expect(parseStored('100')).toBeNull();
    expect(parseStored('5000')).toBeNull();
    expect(parseStored('412.4')).toBe(412);
  });
});
