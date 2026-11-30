/**
 * Which refusal the sync status talks about when several records were refused at once.
 *
 * One sentence can only say one thing, so the kinds are ranked:
 *   1. too_large: the user's to fix in THAT note (shorten or split it); the only kind that names notes to open/split.
 *   2. storage_full: the user's to fix, but account-wide (the note part store is full; remove attachments). Never
 *      offered a split, never called "too long": splitting a note adds parts, it does not free any.
 *   3. invalid: everything else is the app's bug; the server called the record malformed.
 * `shown` are the ids the sentence names (all refusals for invalid, as before); `tooLong` drive the open/split
 * offers; `storageFull` lets the editor say why the open note did not sync.
 */
import type { RejectReason } from './sync';

export type RefusalKind = 'too_large' | 'storage_full' | 'invalid';

export function refusalSummary(refusals: readonly { id: string; why: RejectReason }[]): {
  why: RefusalKind; shown: string[]; tooLong: string[]; storageFull: string[];
} {
  const tooLong = refusals.filter((r) => r.why === 'too_large').map((r) => r.id);
  const storageFull = refusals.filter((r) => r.why === 'storage_full').map((r) => r.id);
  if (tooLong.length > 0 || refusals.length === 0) return { why: 'too_large', shown: tooLong, tooLong, storageFull };
  if (storageFull.length > 0) return { why: 'storage_full', shown: storageFull, tooLong, storageFull };
  return { why: 'invalid', shown: refusals.map((r) => r.id), tooLong, storageFull };
}
