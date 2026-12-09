import { describe, expect, it } from 'vitest';
import { FLING, isPull, settlesOpen } from '../src/shell/drawerSwipe';

// The phone drawer's finger rules (no DOM): what counts as a pull, and where a let-go drawer settles.
describe('a pull of the phone drawer', () => {
  it('is a mostly sideways move, outwards when shut and inwards when open', () => {
    expect(isPull(false, 30, 5)).toBe(true);
    expect(isPull(false, -30, 5)).toBe(false);
    expect(isPull(true, -30, 5)).toBe(true);
    expect(isPull(true, 30, 5)).toBe(false);
    expect(isPull(false, 20, 20)).toBe(false);   // a slanted move is a scroll
    expect(isPull(true, -5, 40)).toBe(false);    // scrolling the date list
  });
  it('settles by distance: a third out opens a shut drawer, and an open one closes once a third of it is back', () => {
    expect(settlesOpen(false, 90, 290, 0)).toBe(false);
    expect(settlesOpen(false, 100, 290, 0)).toBe(true);
    expect(settlesOpen(true, 200, 290, 0)).toBe(true);
    expect(settlesOpen(true, 180, 290, 0)).toBe(false);
  });
  it('a fling wins over the distance, either way', () => {
    expect(settlesOpen(false, 20, 290, FLING + 0.1)).toBe(true);
    expect(settlesOpen(true, 280, 290, -FLING - 0.1)).toBe(false);
  });
});
