/** How long a sign-out warning stands: pressed again within it, Sign out goes ahead. */
export const SIGN_OUT_WARNED_MS = 30_000;

/** What a sign-out would lose, as one comparable name: the unsent records and their stamps. */
export const owedName = (snap: { dirty: string[]; recs: { id: string; updated: number }[] }): string => {
  const owed = new Set(snap.dirty);
  return snap.recs.filter((r) => owed.has(r.id)).map((r) => `${r.id}@${r.updated}`).sort().join(' ');
};

/**
 * The warning: `own` changes nothing has saved, and `partner` writes to a partner's list with no answer yet, whose words
 * are kept on this device (keptedits.ts). Null when there is nothing to say.
 */
export const signOutLine = (own: number, partner: number): string | null => {
  if (own > 0) return `${own} change${own === 1 ? ' is' : 's are'} not saved or sent. Sign out again to lose ${own === 1 ? 'it' : 'them'}.`;
  if (partner > 0) return `${partner} change${partner === 1 ? '' : 's'} to your partner’s list ${partner === 1 ? 'has' : 'have'} no answer yet. What you wrote is kept on this device. Sign out again to go.`;
  return null;
};

/** Was exactly this told, and just now? An edit made since, or a warning nobody remembers, is told again. */
export const wasWarned = (last: { owed: string; at: number } | null, owed: string, now: number): boolean =>
  last !== null && last.owed === owed && now - last.at < SIGN_OUT_WARNED_MS;
