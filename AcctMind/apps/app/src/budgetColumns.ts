/**
 * The budget's four money columns on a phone layout.
 *
 * Phone text is larger (Typography.tsx), so a fixed column no longer holds a large amount, and an amount cut short still
 * reads as a number. So the columns take all the width a line's indent leaves (the owner, 2026-12-23), one set of widths
 * for every line and its head: equal where the widest amount allows, otherwise as wide as each needs and the rest shared.
 * Where four will not fit at 15 they step down by a half, to 13 at the least, and failing that stand two by two. The
 * gap between columns and the slack in amountWidth keep two amounts at least 6 apart.
 */
export const AMOUNT_SIZES = [15, 14.5, 14, 13.5, 13] as const;
export type AmountSize = (typeof AMOUNT_SIZES)[number];

export type BudgetColumns =
  | { kind: 'four'; widths: readonly number[]; size: AmountSize }
  | { kind: 'two'; width: number };

/** The width of an amount, a little over: Source Sans's tabular figures are half an em, its punctuation a quarter. */
export function amountWidth(text: string, size: number): number {
  let em = 0;
  for (const c of text) em += c === ',' || c === '.' ? 0.26 : c === '-' ? 0.34 : 0.5;
  return Math.ceil(em * size) + 2;
}

/** How much wider semibold figures run. Available, the fourth column, is semibold, and so are the totals. */
export const BOLD = 1.04;

/**
 * `usable`: the width four columns have, their gaps taken off. `half`: the width of each of two columns there.
 * `amounts`: the text of every amount, by column.
 */
export function budgetColumns(
  amounts: readonly (readonly string[])[], usable: number, half: number, scale = 1,
): BudgetColumns {
  for (const size of AMOUNT_SIZES) {
    const need = amounts.map((column, i) => Math.ceil(
      Math.max(0, ...column.map((text) => amountWidth(text, size * scale))) * (i === 3 ? BOLD : 1),
    ));
    const sum = need.reduce((n, w) => n + w, 0);
    if (sum > usable) continue;
    const even = Math.floor(usable / need.length);
    const extra = (usable - sum) / need.length;
    return { kind: 'four', widths: need.map((w) => (Math.max(...need) <= even ? even : Math.floor(w + extra))), size };
  }
  return { kind: 'two', width: half };
}
