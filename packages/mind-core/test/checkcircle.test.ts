import { describe, expect, it } from 'vitest';
import look from '../src/checkcircle.json';
import { checkCircle } from '../src/checkcircle';

describe('the check circle', () => {
  it('is the size in checkcircle.json at the usual text setting', () => {
    expect(checkCircle()).toEqual({ size: look.size, ring: look.ring, tick: look.tick });
  });
  it('grows with the text, its tick with it, and stops at the room it has', () => {
    const large = checkCircle(1.5), stopped = checkCircle(3);
    expect(large.size).toBe(Math.round(look.size * 1.5));
    expect(large.tick / large.size).toBeCloseTo(look.tick / look.size, 1);
    expect(stopped.size).toBe(28);
    expect(checkCircle(3, 20).size).toBe(20);
    expect(stopped.ring).toBe(look.ring);
  });
});
