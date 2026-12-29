import { expect, it } from 'vitest';
import { owedName, SIGN_OUT_WARNED_MS, wasWarned } from '../src/signoutwarn';

const snap = (...stamps: number[]) => ({ dirty: stamps.map((_, i) => `r${i}`), recs: [...stamps.map((updated, i) => ({ id: `r${i}`, updated })), { id: 'sent', updated: 99 }] });

it('a sign-out warning stands for the edits it named, and not for long', () => {
  const told = { owed: owedName(snap(1, 2)), at: 1000 };
  expect(wasWarned(null, told.owed, 1000)).toBe(false);
  expect(wasWarned(told, owedName(snap(1, 2)), 2000)).toBe(true);
  expect(wasWarned(told, owedName(snap(1, 3)), 2000), 'one of them edited again').toBe(false);
  expect(wasWarned(told, owedName(snap(1, 2, 3)), 2000), 'one more').toBe(false);
  expect(wasWarned(told, told.owed, 1000 + SIGN_OUT_WARNED_MS), 'half a minute on').toBe(false);
});
