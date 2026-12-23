/**
 * The budget's four money columns on a phone layout.
 *
 * Phone text is larger (Typography.tsx), so a fixed column no longer holds a large amount, and an amount cut short still
 * reads as a number. So the columns are as wide as the widest amount in each, one set of widths for every line and its
 * head. Where four will not fit beside the snooze box they take the smallest step, and failing that stand two by two.
 */
export type BudgetColumns =
  | { kind: 'four'; widths: readonly number[]; step: 'small' | 'min' }
  | { kind: 'two'; width: number };

/** The width of an amount, a little over: Source Sans's tabular figures are half an em, its punctuation a quarter. */
export function amountWidth(text: string, size: number): number {
  let em = 0;
  for (const c of text) em += c === ',' || c === '.' ? 0.26 : c === '-' ? 0.34 : 0.5;
  return Math.ceil(em * size) + 2;
}

/**
 * `usable`: the width four columns have between the snooze box and the edge, their gaps taken off.
 * `half`: the width of each of two columns there. `amounts`: the text of every amount, by column.
 * `usual`: the width a column has when nothing needs more.
 */
export function budgetColumns(
  amounts: readonly (readonly string[])[], usable: number, half: number, usual: number, scale = 1,
): BudgetColumns {
  for (const [step, size] of [['small', 15], ['min', 13]] as const) {
    const need = amounts.map((column) => Math.max(0, ...column.map((text) => amountWidth(text, size * scale))));
    const sum = need.reduce((n, w) => n + w, 0);
    if (sum > usable) continue;
    const extra = Math.max(0, Math.min(usable, usual * need.length) - sum) / need.length;
    return { kind: 'four', widths: need.map((w) => Math.floor(w + extra)), step };
  }
  return { kind: 'two', width: Math.floor(half) };
}
