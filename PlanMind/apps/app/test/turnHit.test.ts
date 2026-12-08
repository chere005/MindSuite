import { describe, it, expect } from 'vitest';
import { turnAt, type TurnSpot } from '../src/panels/day/turnHit';

// Where a held to-do turns the page: boxes in window coordinates (no DOM), as web and native measure them.
const tab: TurnSpot = { to: 'schedule', box: { left: 4, top: 760, width: 92, height: 48 }, open: true };
const am: TurnSpot = { to: 'am', box: { left: 600, top: 20, width: 30, height: 22 }, open: true };
const pm: TurnSpot = { to: 'pm', box: { left: 630, top: 20, width: 30, height: 22 }, open: false };

describe('turnAt', () => {
  it('is the open spot under the point, edges left and top in, right and bottom out', () => {
    expect(turnAt([tab, am, pm], { x: 50, y: 780 })).toBe('schedule');
    expect(turnAt([tab], { x: 4, y: 760 })).toBe('schedule');
    expect(turnAt([tab], { x: 96, y: 780 })).toBeNull();
    expect(turnAt([tab], { x: 50, y: 808 })).toBeNull();
    expect(turnAt([tab, am, pm], { x: 610, y: 30 })).toBe('am');
  });
  it('never turns to what is shown already, nor where nothing is', () => {
    expect(turnAt([tab, am, pm], { x: 640, y: 30 })).toBeNull();
    expect(turnAt([tab, am, pm], { x: 300, y: 400 })).toBeNull();
    expect(turnAt([], { x: 50, y: 780 })).toBeNull();
  });
  it('skips a spot not measured yet or measured empty (a hidden tab bar)', () => {
    expect(turnAt([{ ...tab, box: null }], { x: 50, y: 780 })).toBeNull();
    expect(turnAt([{ ...tab, box: { left: 0, top: 0, width: 0, height: 0 } }], { x: 0, y: 0 })).toBeNull();
  });
});
