import type { MonthCell } from '@planmind/core';

/** Six Monday-first rows of seven days. */
export const WEEKS = 6;
/**
 * The first day column (1 to 7) of the sixth grid row that the Notes block takes on desktop: Thursday, as the approved
 * wireframe draws it, so Monday to Wednesday of that row stay muted next-month days and the Notes sit in the cells after them.
 * Only when the month itself reached past Wednesday of that row would they start later, after its last day. Core's
 * monthView always gives six rows, so the cells the block covers are never days of the month and nothing planned is hidden.
 */
export const NOTES_FROM = 4;
export const notesFrom = (grid: readonly MonthCell[]): number =>
  Math.max(NOTES_FROM, grid.slice((WEEKS - 1) * 7).map(cell => cell.inMonth).lastIndexOf(true) + 2);
