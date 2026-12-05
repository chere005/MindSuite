type WidthChoice<K extends string> = { key: K; min: number; preferred: number };

/** Preserve each column's minimum and apply saved widths in displayed order. */
export function fitColumnWidths<K extends string>(room: number, choices: readonly WidthChoice<K>[]) {
  let reserved = choices.reduce((sum, { min }) => sum + min, 0);
  let free = Math.max(room, reserved);
  const widths = {} as Record<K, number>;
  for (const { key, min, preferred } of choices) {
    reserved -= min;
    const width = Math.min(free - reserved, Math.max(min, preferred));
    widths[key] = width;
    free -= width;
  }
  return { widths, free };
}
