/**
 * The export file: the whole live store as one JSON document the user can
 * keep ("one button that hands you your whole store as a file" — the owner,
 * 2026-08-19).
 *
 * Tombstones stay OUT. A tombstone keeps its full payload forever (the
 * shared-write scope check needs it — see TODO §3), so a backup that
 * included them would carry every note the user ever deleted, silently, in
 * a file made to be mailed around and left in Downloads. The export is the
 * user's data; deleted things are not their data any more. `superseded`
 * conversions are tombstones and go with them.
 *
 * The output is DETERMINISTIC for a given store: records sort by type then
 * id, keys are written in a fixed order, and the timestamp is the only thing
 * two exports of the same store can differ by — so diffing yesterday's
 * backup against today's shows edits, not shuffle.
 *
 * The records keep their exact sync shape (id, type, updated, payload). No
 * import exists yet; if one ever does, this is already the wire shape the
 * server merges.
 */
import type { AnyRec, RecType } from './types';

export type ExportSpace = {
  counts: Partial<Record<RecType, number>>; // live records by type, for a human squint
  records: AnyRec[];
};

export type ExportFile = {
  app: 'calmind';
  format: 1;
  exported: string; // ISO instant of the export itself
  account: string; // whose store this is
  counts: Partial<Record<RecType, number>>; // live records by type, for a human squint
  records: AnyRec[];
  /**
   * MealMind's space under the same login, when the exporting app holds it
   * (#81). The account and its deletion cover both apps' data, so the copy a
   * person can take with them does too. Absent rather than empty when not
   * given, so an export without it is byte-for-byte what it always was.
   */
  chef?: ExportSpace;
  /**
   * The bytes behind notes' attachments (a note's `payload.document.attachments` names them by hash only), base64,
   * by note id, in record order. Absent when the store has none, so an export without attachments is byte-for-byte
   * what it always was.
   */
  attachments?: ExportAttachment[];
};

export type ExportAttachment = { note: string; name: string; mime: string; bytes: number; data: string };

/** Live records only, in a fixed order, in their sync shape. */
function exportSpace(recs: AnyRec[]): ExportSpace {
  const live = recs
    .filter((r) => !r.deleted)
    .slice()
    .sort((a, b) => (a.type < b.type ? -1 : a.type > b.type ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const counts: Partial<Record<RecType, number>> = {};
  for (const r of live) counts[r.type] = (counts[r.type] ?? 0) + 1;
  return { counts, records: live.map((r) => ({ id: r.id, type: r.type, updated: r.updated, payload: r.payload }) as AnyRec) };
}

export function exportStore(
  recs: AnyRec[],
  account: string,
  now: number = Date.now(),
  spaces: { chef?: AnyRec[]; attachments?: ExportAttachment[] } = {},
): ExportFile {
  const main = exportSpace(recs);
  const file: ExportFile = {
    app: 'calmind',
    format: 1,
    exported: new Date(now).toISOString(),
    account,
    counts: main.counts,
    records: main.records,
  };
  if (spaces.chef) file.chef = exportSpace(spaces.chef);
  if (spaces.attachments?.length) {
    const live = new Set(main.records.map((r) => r.id));
    const kept = spaces.attachments.filter((a) => live.has(a.note))
      .map((a) => ({ note: a.note, name: a.name, mime: a.mime, bytes: a.bytes, data: a.data }));
    if (kept.length) file.attachments = kept;
  }
  return file;
}

/** Pretty-printed on purpose: the file is insurance someone might READ. */
export function exportText(file: ExportFile): string {
  return JSON.stringify(file, null, 2) + '\n';
}

/** calmind-<account>-YYYY-MM-DD.json, both platforms agreeing on the name. */
export function exportFilename(account: string, exported: string): string {
  const day = exported.slice(0, 10);
  const safe = account.replace(/[^A-Za-z0-9_-]/g, '_');
  return `calmind-${safe}-${day}.json`;
}
