/**
 * What a wheel gesture moves the calendar by (components/wheelstep.ts): Week
 * view one week, Month view a week per row of travel. The browser half is
 * e2e/calwheel.spec.ts; this pins the counting rules it relies on.
 */
import { describe, expect, it } from 'vitest';
import { wheelRoller, wheelStepper } from '../src/components/wheelstep';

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

describe('wheelRoller', () => {
  const ROW = 130;
  /** Feed the events and say what moved: w for a week, m for a month, capitals back. */
  const run = (events: ReturnType<typeof ev>[], row = ROW, r = wheelRoller()) =>
    events.map((e) => r(e, row)).map((m) => (!m ? '' : m.by === 'week' ? (m.dir > 0 ? 'w' : 'W') : m.dir > 0 ? 'm' : 'M')).join('');
  const held = (n: number, dy: number, from = 0) => Array.from({ length: n }, (_, i) => ev(dy, from + i * 16));

  it('one notch is one week, on down and back up, however tall the rows or long the notch', () => {
    for (const row of [40, 130, 400]) for (const dy of [100, 120, 900]) expect(run([ev(dy, 0), ev(-dy, 1000)], row)).toBe('wW');
  });

  it('every quick notch is a week, in line mode too', () => {
    const quick = [0, 40, 80, 120, 160];
    expect(run(quick.map((t) => ev(100, t)), 260)).toBe('wwwww');
    expect(run(quick.map((t) => ev(3, t, { mode: 1 })), 260)).toBe('wwwww');
    expect(run(quick.map((t) => ev(-100, t)))).toBe('WWWWW');
  });

  it('the first week comes as early as in Week view, the next only a row further on', () => {
    for (let dy = 1; dy < 40; dy++) {
      const s = wheelStepper();
      const first = held(60, dy).findIndex((e) => s(e) !== 0);
      const r = wheelRoller();
      expect(held(60, dy).findIndex((e) => r(e, ROW) !== null), `events of ${dy}`).toBe(first);
    }
    // 40 for the first, then 130 more: events of 10 step at the 4th and the 17th.
    const r = wheelRoller();
    expect(held(20, 10).flatMap((e, i) => (r(e, ROW) ? [i + 1] : []))).toEqual([4, 17]);
  });

  it('a held scroll keeps rolling, a row of travel for each week', () => {
    // 200 events of 13 px: 2600 px, less the 52 of the first step, over rows of 130.
    expect(run(held(200, 13))).toBe('w'.repeat(1 + Math.floor((2600 - 52) / 130)));
    expect(run(held(200, 13), 260)).toBe('w'.repeat(1 + Math.floor((2600 - 52) / 260)));
  });

  it('a flick and its momentum tail go no further than they would scroll a list', () => {
    // A hard one: 90 frames from 90 px, about 1200 px in all.
    const flick = Array.from({ length: 90 }, (_, i) => ev(90 * 0.925 ** i, i * 16));
    const travel = flick.reduce((n, e) => n + e.dy, 0);
    const weeks = run(flick).length;
    expect(weeks).toBeGreaterThan(1);
    expect(weeks).toBeLessThanOrEqual(1 + travel / ROW);
  });

  it('a pause ends the gesture: small travel before it does not count after it', () => {
    expect(run([ev(30, 0), ev(30, 1000)])).toBe('');
    expect(run([ev(100, 0), ev(39, 1000), ev(1, 1016)])).toBe('ww');
  });

  it('turning back starts the count again, and comes as early as a first step', () => {
    // 120 px on towards the second week are dropped by the turn.
    expect(run([...held(4, 40), ev(-20, 64), ev(-20, 80)])).toBe('wW');
    expect(run([ev(30, 0), ev(-30, 16), ev(-30, 32)])).toBe('W');
  });

  it('a tremble the other way does not buy an early step', () => {
    expect(run([ev(40, 0), ev(-1, 16), ev(40, 32), ev(40, 48), ev(40, 64)])).toBe('w');
  });

  it('a sideways gesture pages a month, once', () => {
    expect(run([ev(2, 0, { dx: 60 }), ev(0, 16, { dx: 400 }), ev(200, 32)])).toBe('m');
    expect(run([ev(-2, 0, { dx: -60 })])).toBe('M');
  });

  it('a sideways drift in a rolling gesture is ignored', () => {
    expect(run([ev(50, 0), ev(1, 16, { dx: 300 }), ev(1, 32, { dx: -300 })])).toBe('w');
    // Before the first step the whole of the travel decides the axis.
    expect(run([ev(30, 0, { dx: 5 }), ev(8, 16, { dx: 12 })])).toBe('w');
  });

  it('ctrl+wheel is zoom, and does not spend the gesture', () => {
    expect(run([ev(200, 0, { ctrl: true }), ev(100, 10)])).toBe('w');
  });

  it('an unmeasured grid still needs real travel for each week', () => {
    expect(run(held(8, 10), 0)).toBe('ww');
  });
});
