/**
 * The wide Notes pane's Recently edited card: the notes written last, newest
 * first, among those the Notes list is showing (the owner, 2026-12-27).
 *
 * "Edited" is `Rec.updated`, the stamp every write of the record gets, so
 * filing a note elsewhere or dating it counts as well as typing in it, and an
 * edit made on another device counts from when it was made there. Opening a
 * note writes nothing and does not move it.
 */
import type { AnyRec, Rec } from './types';
import { addDays } from './day';
import { todayStr } from './parse';

/** How many the card holds. */
export const RECENT_NOTES = 5;

/** `folders`: the ones the list shows. A note is where its section is, as in the list. */
export function recentNotes(recs: readonly AnyRec[], folders: readonly string[], limit = RECENT_NOTES): Rec<'note'>[] {
  const shown = new Set(folders);
  const sections = new Set<string>();
  for (const r of recs) if (r.type === 'section' && !r.deleted && shown.has(r.payload.folderId)) sections.add(r.id);
  // Kept in order as it goes: an open note is written on every keystroke, and sorting every note for five rows is waste.
  const out: Rec<'note'>[] = [];
  for (const r of recs) {
    if (r.type !== 'note' || r.deleted || !sections.has(r.payload.sectionId)) continue;
    let at = out.length;
    while (at > 0 && newer(r, out[at - 1]!)) at--;
    if (at >= limit) continue;
    out.splice(at, 0, r);
    if (out.length > limit) out.pop();
  }
  return out;
}

const newer = (a: Rec<'note'>, b: Rec<'note'>) => a.updated > b.updated || (a.updated === b.updated && a.id < b.id);

/**
 * When a note was last written, as a row says it: "Today", "Yesterday", then
 * "Dec 24", with the year once it is not this one. A stamp ahead of this
 * device's clock is today's.
 */
export function writtenLabel(updated: number, today: string, locale?: string): string {
  const at = new Date(updated);
  const date = todayStr(at);
  if (date >= today) return 'Today';
  if (date === addDays(today, -1)) return 'Yesterday';
  const sameYear = date.slice(0, 4) === today.slice(0, 4);
  return at.toLocaleDateString(locale, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}
