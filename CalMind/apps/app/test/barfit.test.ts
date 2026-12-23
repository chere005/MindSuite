/** The page title's size on a phone: one for all of an app's tabs, never cut (components/barfit.ts). */
import { expect, test } from 'vitest';
import { fitBarTitle, type BarFit } from '../src/components/barfit';

// Title widths at 28/800 and a long account name at 15/600, near what Source Sans 3 draws.
const acct: BarFit = { left: 0, tabs: [{ title: 'Budget', controls: 3 }, { title: 'Transactions', controls: 4 }, { title: 'Reports', controls: 0 }] };
const acctTitles = [92, 162, 100];
const cal: BarFit = { left: 1, name: 'somebody', tabs: [{ title: 'Reminders', controls: 1 }, { title: 'Add', controls: 0 }] };
const calTitles = [134, 48];

const room = (width: number, fit: BarFit, titles: number[], name: number | null = null) => fitBarTitle(width, fit, titles, name, width <= 420 ? 64 : 96);

test('the largest of 28, 24 and 20 at which every tab fits, the same for all of them', () => {
  expect(room(430, acct, acctTitles)).toMatchObject({ size: 28, gap: 2, stacked: false });
  expect(room(390, acct, acctTitles)).toMatchObject({ size: 20, gap: 2, stacked: false });
  expect(room(390, cal, calTitles, 70)).toMatchObject({ size: 28, gap: 8 });
  expect(room(375, cal, calTitles, 70)).toMatchObject({ size: 28, gap: 2 });
});

test('when 20 does not fit, the account name gives up the difference', () => {
  const at320 = room(320, cal, calTitles, 70);
  expect(at320).toMatchObject({ size: 20, stacked: false });
  expect(at320.nameWidth).toBeLessThan(64);
  expect(at320.nameWidth).toBeGreaterThanOrEqual(20);
});

test('when nothing fits beside five controls, the titles stand above them at full size', () => {
  expect(room(320, acct, acctTitles)).toMatchObject({ size: 28, stacked: true });
});
