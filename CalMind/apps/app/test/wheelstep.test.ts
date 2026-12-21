/**
 * One wheel gesture, one calendar step (components/wheelstep.ts). The browser
 * half is e2e/calwheel.spec.ts; this pins the counting rules it relies on.
 */
import { describe, expect, it } from 'vitest';
import { wheelStepper } from '../src/components/wheelstep';

const ev = (dy: number, t: number, extra: Partial<{ dx: number; mode: number; ctrl: boolean }> = {}) =>
  ({ dx: 0, dy, mode: 0, t, ctrl: false, ...extra });

describe('wheelStepper', () => {
  it('one mouse notch is one step, forward on down and back on up', () => {
    const s = wheelStepper();
    expect(s(ev(100, 0))).toBe(1);
    expect(s(ev(-100, 1000))).toBe(-1);
  });

  it('a trackpad flick and its momentum tail move once', () => {
    const s = wheelStepper();
    const out: number[] = [];
    // 60 frames of decaying travel, 16 ms apart: about a second of momentum.
    for (let i = 0; i < 60; i++) out.push(s(ev(30 * 0.93 ** i, i * 16)));
    expect(out.filter((d) => d !== 0)).toEqual([1]);
  });

  it('small travel under the threshold does nothing', () => {
    const s = wheelStepper();
    expect(s(ev(5, 0))).toBe(0);
    expect(s(ev(5, 16))).toBe(0);
  });

  it('a fast-spun wheel is one step; a notch after a pause is the next', () => {
    const s = wheelStepper();
    const burst = [0, 40, 80, 120].map((t) => s(ev(100, t)));
    expect(burst).toEqual([1, 0, 0, 0]);
    expect(s(ev(100, 400))).toBe(1);
  });

  it('a sideways trackpad swipe pages: right forward, left back', () => {
    const s = wheelStepper();
    expect(s(ev(2, 0, { dx: 60 }))).toBe(1);
    expect(s(ev(-2, 1000, { dx: -60 }))).toBe(-1);
  });

  it('line and page delta modes count as real travel', () => {
    const s = wheelStepper();
    expect(s(ev(3, 0, { mode: 1 }))).toBe(1);
    expect(s(ev(-1, 1000, { mode: 2 }))).toBe(-1);
  });

  it('ctrl+wheel is zoom, never paging, and does not spend the gesture', () => {
    const s = wheelStepper();
    expect(s(ev(200, 0, { ctrl: true }))).toBe(0);
    expect(s(ev(100, 10))).toBe(1);
  });

  it('turning back mid-gesture counts afresh instead of cancelling', () => {
    const s = wheelStepper();
    expect(s(ev(30, 0))).toBe(0);
    expect(s(ev(-30, 16))).toBe(0);
    expect(s(ev(-30, 32))).toBe(-1);
  });
});
