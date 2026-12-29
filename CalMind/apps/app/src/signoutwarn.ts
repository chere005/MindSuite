/** How long a sign-out warning stands: pressed again within it, Sign out goes ahead. */
export const SIGN_OUT_WARNED_MS = 30_000;

/** What a sign-out would lose, as one comparable name: the unsent records and their stamps. */
export const owedName = (snap: { dirty: string[]; recs: { id: string; updated: number }[] }): string => {
  const owed = new Set(snap.dirty);
  return snap.recs.filter((r) => owed.has(r.id)).map((r) => `${r.id}@${r.updated}`).sort().join(' ');
};

/** Was exactly this told, and just now? An edit made since, or a warning nobody remembers, is told again. */
export const wasWarned = (last: { owed: string; at: number } | null, owed: string, now: number): boolean =>
  last !== null && last.owed === owed && now - last.at < SIGN_OUT_WARNED_MS;
