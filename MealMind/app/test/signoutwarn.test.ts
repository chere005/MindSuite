import { expect, it } from 'vitest';
import { owedName, SIGN_OUT_WARNED_MS, signOutLine, wasWarned } from '../src/signoutwarn';

const snap = (...stamps: number[]) => ({ dirty: stamps.map((_, i) => `r${i}`), recs: [...stamps.map((updated, i) => ({ id: `r${i}`, updated })), { id: 'sent', updated: 99 }] });

it('a sign-out warning stands for the edits it named, and not for long', () => {
  const told = { owed: owedName(snap(1, 2)), at: 1000 };
  expect(wasWarned(null, told.owed, 1000)).toBe(false);
  expect(wasWarned(told, owedName(snap(1, 2)), 2000)).toBe(true);
  expect(wasWarned(told, owedName(snap(1, 3)), 2000), 'one of them edited again').toBe(false);
  expect(wasWarned(told, owedName(snap(1, 2, 3)), 2000), 'one more').toBe(false);
  expect(wasWarned(told, told.owed, 1000 + SIGN_OUT_WARNED_MS), 'half a minute on').toBe(false);
});

it('says what would be lost first, and what is only waiting for the partner\'s list', () => {
  expect(signOutLine(0, 0)).toBeNull();
  expect(signOutLine(1, 3)).toBe('1 change is not saved or sent. Sign out again to lose it.');
  expect(signOutLine(2, 0)).toBe('2 changes are not saved or sent. Sign out again to lose them.');
  expect(signOutLine(0, 1)).toBe('1 change to your partner’s list has no answer yet. What you wrote is kept on this device. Sign out again to go.');
});
