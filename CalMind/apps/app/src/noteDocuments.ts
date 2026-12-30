import {
  KNOWS, b64uToBytes, bytesToB64u, NOTE_ATTACHMENT_BYTES, NOTE_ATTACHMENT_LIMIT, NOTE_DOCUMENT_BYTES, NOTE_PART_BYTES,
  notePartHash, protocolFault, readNoteContent,
  type AnyRec, type NoteAttachment, type NoteContent, type RejectReason, type Snapshot, type SyncResponse,
} from '@calmind/core';
import { ApiError, apiPost, apiProbe, ownPushField, type Session } from './api';
import { collectUnnamedParts, isNotePartHash, notePartsWrittenSince, readNotePart, writeNotePart } from './notePartCache';

/**
 * A saved snapshot whose UNSENT note names a part this device cannot read. Its bytes are the only copy of that edit,
 * so the caller holds the key (never saves over it) instead of treating it as a damaged cache.
 */
export class NoteSnapshotHeld extends Error {
  constructor(public ids: string[]) { super('A saved note is missing part of its text on this device.'); }
}

/** A part the server does not have (or has damaged): a fact about the note, unlike a network failure. */
export class NotePartMissing extends Error {
  constructor() { super('A note document part is missing on the server.'); }
}

/** A manifest's hashes are checked before anything is built from them (a path, a request). */
function validContent(content: unknown): content is NoteContent {
  const c = content as NoteContent | null;
  return !!c && Number.isInteger(c.bytes) && Array.isArray(c.parts) && c.parts.every(isNotePartHash);
}

type ShareSource = { partner: string; note: string };
type SavedSnapshot = Snapshot & { noteDocuments?: 1 };
const uploadedParts = new Set<string>();
/**
 * Each note's text as last split into parts, by scope and note id (not by payload object: a title edit or a tick makes
 * a new payload, and must not split and hash a long body again). A note whose text the server lost is kept here with
 * body '' and its manifest, so saving it keeps the manifest instead of writing an empty text over it.
 */
const savedBodies = new Map<string, { body: string; content: NoteContent }>();
/** The UTF-8 of the last few notes edited, so a save re-hashes only the parts an edit changed. */
const recentBytes = new Map<string, Uint8Array>();
/**
 * Parts read or written outside a snapshot save (fetched, attached, copied, being uploaded), by `scope\n hash`, with
 * when: part GC keeps them for TOUCH_TTL whether or not the saved snapshot names them yet (an attachment cached just
 * before the note naming it is saved; a partner's note in the shared preview).
 */
const touched = new Map<string, number>();
const TOUCH_TTL = 10 * 60_000;
/** Another web tab's unnamed parts are collected only once this old: it may be about to save a snapshot naming them. */
export const OTHER_TAB_GRACE = 10 * 60_000;
/** Collect once this many new parts were written since the last collection (and once per scope per launch). */
const COLLECT_AFTER = 32;
const collectedOnce = new Set<string>();

function touch(scope: string, hashes: Iterable<string>) {
  const now = Date.now();
  for (const hash of hashes) touched.set(`${scope}\n${hash}`, now);
}

function utf8(text: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text);
  const bytes = new Uint8Array(text.length * 3);
  let position = 0;
  for (const character of text) {
    let point = character.codePointAt(0)!;
    if (point >= 0xd800 && point <= 0xdfff) point = 0xfffd;
    if (point < 0x80) bytes[position++] = point;
    else if (point < 0x800) {
      bytes[position++] = 0xc0 | (point >> 6);
      bytes[position++] = 0x80 | (point & 63);
    } else if (point < 0x10000) {
      bytes[position++] = 0xe0 | (point >> 12);
      bytes[position++] = 0x80 | ((point >> 6) & 63);
      bytes[position++] = 0x80 | (point & 63);
    } else {
      bytes[position++] = 0xf0 | (point >> 18);
      bytes[position++] = 0x80 | ((point >> 12) & 63);
      bytes[position++] = 0x80 | ((point >> 6) & 63);
      bytes[position++] = 0x80 | (point & 63);
    }
  }
  return bytes.subarray(0, position);
}

function fromUtf8(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  return decodeURIComponent(Array.from(bytes, (byte) => `%${byte.toString(16).padStart(2, '0')}`).join(''));
}

function base64(bytes: Uint8Array): string {
  const encoded = bytesToB64u(bytes).replace(/-/g, '+').replace(/_/g, '/');
  return encoded.padEnd(Math.ceil(encoded.length / 4) * 4, '=');
}

function fromBase64(data: string): Uint8Array {
  return b64uToBytes(data.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
}

/**
 * $bytes split into parts and cached. A part equal to the same position of $previous (the note's last saved text) keeps
 * its hash without hashing again: typing near the end of a long note re-hashes one part, not all of them.
 */
async function cacheContent(scope: string, bytes: Uint8Array, previous?: { bytes: Uint8Array; content: NoteContent }): Promise<NoteContent> {
  const parts: string[] = [];
  for (let offset = 0, index = 0; offset < bytes.length; offset += NOTE_PART_BYTES, index++) {
    const chunk = bytes.subarray(offset, offset + NOTE_PART_BYTES);
    const before = previous?.content.parts[index];
    const same = before !== undefined && sameBytes(previous!.bytes.subarray(offset, offset + NOTE_PART_BYTES), chunk);
    const hash = same ? before : notePartHash(chunk);
    // Written even when the hash is reused: a collection may have taken it since (writeNotePart skips a known part).
    await writeNotePart(scope, hash, chunk.slice(), true);
    parts.push(hash);
  }
  return { bytes: bytes.length, parts };
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** How many parts one note_part_get asks for (the server's NOTE_PARTS_PER_GET). */
const PARTS_PER_GET = 16;

/**
 * The bytes a manifest names: from this device's cache, else fetched from the server in batches (a first sync of a
 * long note is a few requests, not one per 48 KiB). NotePartMissing when the server does not have a part; a network
 * failure throws as itself.
 */
async function readContent(scope: string, content: NoteContent, session?: Session, source?: ShareSource): Promise<Uint8Array> {
  if (!validContent(content)) throw new Error('A note document names an invalid part.');
  const sizes = new Map<string, number>();
  content.parts.forEach((hash, index) => sizes.set(hash, Math.min(NOTE_PART_BYTES, content.bytes - index * NOTE_PART_BYTES)));
  const have = new Map<string, Uint8Array>();
  const missing: string[] = [];
  for (const [hash, size] of sizes) {
    const cached = await readNotePart(scope, hash);
    if (cached?.length === size) have.set(hash, cached);
    else missing.push(hash);
  }
  if (missing.length && !session) throw new Error('A note document part is unavailable offline.');
  for (let start = 0; start < missing.length; start += PARTS_PER_GET) {
    const wanted = missing.slice(start, start + PARTS_PER_GET);
    const { data } = await apiPost<{ data: (string | null)[] }>(session!.serverUrl,
      { action: 'note_part_get', parts: wanted.map((hash) => [hash, sizes.get(hash)!]), ...source }, session!.token);
    for (const [index, hash] of wanted.entries()) {
      const encoded = Array.isArray(data) ? data[index] : null;
      if (typeof encoded !== 'string') throw new NotePartMissing();
      const bytes = fromBase64(encoded);
      if (bytes.length !== sizes.get(hash) || notePartHash(bytes) !== hash) throw new NotePartMissing();
      await writeNotePart(scope, hash, bytes);
      if (!source) uploadedParts.add(`${scope}:${hash}`);
      have.set(hash, bytes);
    }
  }
  touch(scope, sizes.keys());
  return readNoteContent(content, async (hash) => have.get(hash)!);
}

type NoteRecord = Extract<AnyRec, { type: 'note' }>;

async function saveBody(scope: string, record: NoteRecord): Promise<NoteContent> {
  const id = `${scope}\n${record.id}`;
  const known = savedBodies.get(id);
  if (known?.body === record.payload.body) return known.content;
  const bytes = utf8(record.payload.body);
  const previous = recentBytes.get(id);
  const content = await cacheContent(scope, bytes, previous && known ? { bytes: previous, content: known.content } : undefined);
  remember(scope, record.id, record.payload.body, content, bytes);
  return content;
}

function remember(scope: string, id: string, body: string, content: NoteContent, bytes?: Uint8Array) {
  const key = `${scope}\n${id}`;
  savedBodies.set(key, { body, content });
  recentBytes.delete(key);
  if (!bytes) return;
  recentBytes.set(key, bytes);
  while (recentBytes.size > 4) recentBytes.delete(recentBytes.keys().next().value!);
}

const BASE_BODY_LIMIT = 64 * 1024;

/** Write the body parts before publishing a snapshot containing their references. */
export async function encodeNoteSnapshot(scope: string, snapshot: Snapshot): Promise<string> {
  const recs: AnyRec[] = [];
  for (const record of snapshot.recs) {
    if (record.type !== 'note' || record.payload.body.length > NOTE_DOCUMENT_BYTES) {
      recs.push(record);
      continue;
    }
    const text = await saveBody(scope, record);
    if (text.bytes > NOTE_DOCUMENT_BYTES) {
      // Preserve an existing oversized offline draft, even though sync refuses it.
      recs.push(record);
      continue;
    }
    const attachments = record.payload.document?.attachments ?? [];
    recs.push({ ...record, payload: { ...record.payload, body: '', document: { version: 1, text, attachments } } });
  }
  // The version an unsent edit began from is kept whole, unless it is long: this storage is small, and without it a
  // clash only keeps both versions where it might have merged them.
  const base = snapshot.base?.filter((record) => record.type !== 'note' || record.payload.body.length <= BASE_BODY_LIMIT);
  return JSON.stringify({ ...snapshot, recs, base, noteDocuments: 1 });
}

/**
 * Encode, write (the caller's storage), then collect the parts nothing names any more. A long note edited near its top
 * changes every part after the edit, and each save wrote them all: without this the cache grew by megabytes a minute
 * until storage refused every save. Collection runs only after THIS write succeeded (a held or refused snapshot may
 * name anything), keeps what the written snapshot and the one now stored name (another web tab's save), and anything
 * touched outside a save within TOUCH_TTL.
 */
export async function saveNoteSnapshot(scope: string, snapshot: Snapshot, storage: {
  write: (raw: string) => Promise<void>;
  read?: () => Promise<string | null>;
  /** Damaged copies of this snapshot, moved aside: a note in them may be the only thing naming a part. */
  kept?: () => Promise<string[]>;
}): Promise<void> {
  const raw = await encodeNoteSnapshot(scope, snapshot);
  await storage.write(raw);
  if (collectedOnce.has(scope) && notePartsWrittenSince(scope) < COLLECT_AFTER) return;
  let others: (string | null)[];
  try {
    others = [await storage.read?.() ?? null, ...await storage.kept?.() ?? []];
  } catch {
    return; // what they name cannot be told: nothing is collected this time
  }
  collectedOnce.add(scope);
  const keep = new Set<string>();
  // Read as text, not parsed: a damaged snapshot still names its parts. Anything else that looks like a hash only keeps more.
  for (const text of [raw, ...others]) for (const m of (text ?? '').matchAll(/"([0-9a-f]{64})"/g)) keep.add(m[1]!);
  const now = Date.now();
  for (const [key, at] of touched) {
    if (now - at > TOUCH_TTL) touched.delete(key);
    else if (key.startsWith(`${scope}\n`)) keep.add(key.slice(scope.length + 1));
  }
  await collectUnnamedParts(scope, keep, OTHER_TAB_GRACE, now).catch(() => {});
}

/**
 * A saved snapshot back into records with their bodies. Recovery, record by record, when a body part cannot be read
 * (not cached and no server, or damaged everywhere):
 *  - an UNSENT note: NoteSnapshotHeld. The snapshot is the only copy of that edit; the caller keeps the bytes;
 *  - a note the server already has: left out, and the cursor goes back to 0, so the next sync brings it back whole.
 * Never a record with an empty body standing in for text that exists somewhere: that would be saved, and synced.
 */
export async function decodeNoteSnapshot(scope: string, raw: string, session?: Session): Promise<Snapshot> {
  const snapshot = JSON.parse(raw) as SavedSnapshot;
  if (!Array.isArray(snapshot?.recs) || !Array.isArray(snapshot.dirty) || typeof snapshot.cursor !== 'number') {
    throw new Error('Invalid saved snapshot.');
  }
  if (!snapshot.noteDocuments) return session ? { ...snapshot, cursor: 0 } : snapshot;
  const recs: AnyRec[] = [];
  const dirty = new Set(snapshot.dirty);
  const held: string[] = [];
  let cursor = snapshot.cursor;
  for (const record of snapshot.recs) {
    const text = record.type === 'note' && !record.payload.body ? record.payload.document?.text : undefined;
    if (!text || record.type !== 'note') {
      recs.push(record);
      continue;
    }
    let body: string;
    try {
      // An unsent note's parts may be on the server too (uploaded before the snapshot was saved): asking is safe, since a
      // part is its hash, and spares a held snapshot.
      body = fromUtf8(await readContent(scope, text, session));
    } catch {
      // A tombstone's text is only what an undo would bring back, and its parts may be collected everywhere: it stays,
      // with no body, rather than hold the snapshot or refetch for ever.
      if (record.deleted) {
        recs.push({ ...record, payload: { ...record.payload, body: '' } });
        continue;
      }
      if (dirty.has(record.id)) held.push(record.id);
      else cursor = 0;
      continue;
    }
    remember(scope, record.id, body, text);
    recs.push({ ...record, payload: { ...record.payload, body } });
  }
  if (held.length) throw new NoteSnapshotHeld(held);
  return { cursor, recs, dirty: snapshot.dirty, base: snapshot.base, sent: snapshot.sent, knows: snapshot.knows, bare: snapshot.bare };
}

export function checkDocumentNote(record: AnyRec) {
  if (record.type !== 'note') return protocolFault(record);
  if (record.payload.body.length > NOTE_DOCUMENT_BYTES) return 'too_large';
  const assets = record.payload.document?.attachments ?? [];
  const total = utf8(record.payload.body).length + assets.reduce((bytes, asset) => bytes + asset.bytes, 0);
  if (total > NOTE_DOCUMENT_BYTES || assets.length > NOTE_ATTACHMENT_LIMIT) return 'too_large';
  return protocolFault({ ...record, payload: { ...record.payload, body: '' } });
}

export function checkInlineNote(record: AnyRec) {
  if (record.type === 'note' && record.payload.document?.attachments.length) return 'bad_document';
  return protocolFault(record);
}

/**
 * An attachment name the server accepts: no control or format characters (a bidi override would make a download
 * name display as something else; the server refuses them), never empty, at most 255 bytes of UTF-8.
 */
export function attachmentName(name: string): string {
  let clean = name.replace(/[\p{Cc}\p{Cf}]/gu, '').trim() || 'Attachment';
  while (utf8(clean).length > 255) clean = Array.from(clean).slice(0, -1).join('');
  return clean;
}

export async function cacheNoteAttachment(scope: string, name: string, mime: string, bytes: Uint8Array): Promise<NoteAttachment> {
  if (bytes.length === 0 || bytes.length > NOTE_ATTACHMENT_BYTES) throw new Error('Attachments must be between 1 byte and 16 MiB.');
  const content = await cacheContent(scope, bytes);
  touch(scope, content.parts);
  return { name: attachmentName(name), mime, ...content };
}

export function loadNoteAttachment(scope: string, attachment: NoteAttachment, session?: Session, source?: ShareSource) {
  return readContent(scope, attachment, session, source);
}

export async function copyNoteAttachments(from: string, to: string, records: AnyRec[]): Promise<void> {
  for (const record of records) {
    if (record.type !== 'note') continue;
    for (const asset of record.payload.document?.attachments ?? []) {
      for (const hash of asset.parts) {
        const bytes = await readNotePart(from, hash);
        if (!bytes) throw new Error('An attachment is unavailable on this device.');
        await writeNotePart(to, hash, bytes);
        touch(to, [hash]);
      }
    }
  }
}

export async function documentNoteForSync(scope: string, session: Session, record: AnyRec, force = false): Promise<AnyRec> {
  if (record.type !== 'note') return record;
  const attachments = record.payload.document?.attachments ?? [];
  let text = await saveBody(scope, record);
  // A text part this device no longer holds (collected, or another tab's) is split again from the body it came from.
  if (record.payload.body !== '' && !(await allCached(scope, text))) {
    savedBodies.delete(`${scope}\n${record.id}`);
    text = await saveBody(scope, record);
  }
  const hashes = new Set([text, ...attachments].flatMap((content) => content.parts));
  touch(scope, hashes);
  for (const hash of hashes) {
    const key = `${scope}:${hash}`;
    if (!force && uploadedParts.has(key)) continue;
    const bytes = await readNotePart(scope, hash);
    if (!bytes) continue; // An unchanged attachment may exist only on the server.
    await apiPost(session.serverUrl, { action: 'note_part_put', hash, size: bytes.length, data: base64(bytes) }, session.token);
    uploadedParts.add(key);
  }
  return { ...record, payload: { ...record.payload, body: '', document: { version: 1, text, attachments } } };
}

async function allCached(scope: string, content: NoteContent): Promise<boolean> {
  for (const hash of content.parts) {
    if (uploadedParts.has(`${scope}:${hash}`)) continue;
    if (!(await readNotePart(scope, hash))) return false;
  }
  return true;
}

/**
 * A note brought back by undo, made one the server will take: an attachment whose parts are neither on this device
 * nor on the server (collected with the deleted note) is dropped, rather than leave the note refused on every sync.
 * Null when nothing needs changing, or when that cannot be told (offline with a session: checked again next time).
 */
export async function repairRestoredNote(scope: string, record: AnyRec, session?: Session): Promise<AnyRec | null> {
  if (record.type !== 'note' || record.deleted || !record.payload.document?.attachments.length) return null;
  const kept: NoteAttachment[] = [];
  for (const asset of record.payload.document.attachments) {
    try {
      await readContent(scope, asset, session);
      kept.push(asset);
    } catch (e) {
      if (session && !(e instanceof NotePartMissing)) return null;
    }
  }
  if (kept.length === record.payload.document.attachments.length) return null;
  return { ...record, payload: { ...record.payload, document: { ...record.payload.document, attachments: kept } } };
}

/**
 * A record from the server with its body read from its parts. Recovery when a part cannot be had:
 *  - a network failure throws (the round is retried whole; nothing was taken);
 *  - a deleted note's parts may be collected everywhere: its tombstone keeps no body;
 *  - a live note whose part the server lost (NotePartMissing) is kept with its manifest and an empty body, remembered
 *    so saving it keeps the manifest; a reload asks again (decodeNoteSnapshot drops it and resyncs). Thrown, it
 *    wedged every later sync on every device without that part cached.
 */
export async function hydrateDocumentNote(scope: string, session: Session, record: AnyRec, partner?: string): Promise<AnyRec> {
  if (record.type !== 'note' || !record.payload.document) return record;
  const source = partner ? { partner, note: record.id } : undefined;
  const content = record.payload.document.text;
  let body: string;
  try {
    body = fromUtf8(await readContent(scope, content, session, source));
  } catch (e) {
    if (record.deleted) return { ...record, payload: { ...record.payload, body: '' } };
    if (!(e instanceof NotePartMissing) && validContent(content)) throw e;
    body = '';
  }
  remember(scope, record.id, body, content);
  return { ...record, payload: { ...record.payload, body } };
}

const capabilities = new Map<string, { available: boolean; at: number }>();
/** A server that said no is asked again after this long: one loaded before a deploy finds documents without a reload. */
const CAPABILITY_RETRY = 5 * 60_000;
export async function noteDocumentsAvailable(session: Session): Promise<boolean> {
  const known = capabilities.get(session.serverUrl);
  if (known && (known.available || Date.now() - known.at < CAPABILITY_RETRY)) return known.available;
  const reply = await apiProbe(session.serverUrl, { action: 'spaces' }).catch(() => null);
  const available = reply?.status === 200 && reply.data?.note_documents === 1;
  if (reply?.status === 200) capabilities.set(session.serverUrl, { available, at: Date.now() });
  return available;
}

/**
 * The part store is full (the account's cap of note parts, not this note's length). By `reason`; a server from before
 * `reason` is known by its message. Any other 413 stays too_large.
 */
export function storageFull(e: ApiError): boolean {
  return e.status === 413 && (e.reason === 'storage_full' || e.message === 'note document storage is full');
}

export function documentSyncTransport(scope: string, session: Session): (req: { cursor: number; changes: AnyRec[] }) => Promise<SyncResponse> {
  return async (req) => {
    // A note whose parts the server refuses (its part store is full: 413, storage_full; a part it calls invalid: 400) is refused
    // HERE, by id, and stays dirty; the rest of the batch still goes. Thrown, it wedged every sync behind it.
    const refused: Record<string, RejectReason> = {};
    const prepare = async (records: AnyRec[], force: boolean) => {
      const out: AnyRec[] = [];
      for (const record of records) {
        try {
          out.push(await documentNoteForSync(scope, session, record, force));
        } catch (e) {
          if (!(e instanceof ApiError) || (e.status !== 413 && e.status !== 400)) throw e;
          refused[record.id] = e.status === 413 ? (storageFull(e) ? 'storage_full' : 'too_large') : 'bad_document';
        }
      }
      return out;
    };
    const post = async (cursor: number, changes: AnyRec[]) => apiPost<SyncResponse>(session.serverUrl, {
      action: 'sync', note_documents: 1, ...ownPushField(), merges: 1, ...(changes.length ? { knows: KNOWS } : {}), cursor, changes,
    }, session.token);
    const sent = await prepare(req.changes, false);
    let response = await post(req.cursor, sent);
    // Refused for a missing part (one this device believed uploaded: collected after a failed round, or damaged on the
    // server): every part is offered again and the note re-sent in this same call, so it lands now instead of showing
    // an "app's bug" refusal until the next sync.
    const missing = new Set(sent.filter((record) => record.type === 'note' && record.payload.document
      && response.rejectedWhy?.[record.id] === 'bad_document').map((record) => record.id));
    if (missing.size) {
      const retry = await prepare(req.changes.filter((record) => missing.has(record.id)), true);
      const again = await post(response.cursor, retry);
      const ids = new Set(retry.map((record) => record.id));
      const why = { ...(response.rejectedWhy ?? {}) };
      for (const id of ids) delete why[id];
      response = {
        ...again,
        rejected: [...(response.rejected ?? []).filter((id) => !ids.has(id)), ...(again.rejected ?? [])],
        rejectedWhy: { ...why, ...(again.rejectedWhy ?? {}) },
        dropped: (response.dropped ?? 0) + (again.dropped ?? 0),
        unseen: [...(response.unseen ?? []), ...(again.unseen ?? [])],
        changes: [...response.changes.filter((r) => !again.changes.some((a) => a.id === r.id)), ...again.changes],
      };
    }
    const why = { ...(response.rejectedWhy ?? {}), ...refused };
    // Still refused for a missing part: what this device believed uploaded is offered again next time.
    for (const record of sent) {
      if (why[record.id] !== 'bad_document' || record.type !== 'note' || !record.payload.document) continue;
      const { text, attachments } = record.payload.document;
      for (const hash of [text, ...attachments].flatMap((content) => content.parts)) uploadedParts.delete(`${scope}:${hash}`);
    }
    const records: AnyRec[] = [];
    for (const record of response.changes) records.push(await hydrateDocumentNote(scope, session, record));
    return { ...response, rejected: [...(response.rejected ?? []), ...Object.keys(refused)], rejectedWhy: why, changes: records };
  };
}

export type ExportedAttachment = { note: string; name: string; mime: string; bytes: number; data: string };

/**
 * Every live note's attachments with their bytes, for the Settings export: from this device's cache, else the server.
 * A part neither has fails the export loudly rather than handing over a file that silently lacks a photo.
 */
export async function exportNoteAttachments(scope: string, records: AnyRec[], session?: Session): Promise<ExportedAttachment[]> {
  const out: ExportedAttachment[] = [];
  for (const record of records) {
    if (record.type !== 'note' || record.deleted) continue;
    for (const asset of record.payload.document?.attachments ?? []) {
      const bytes = await readContent(scope, asset, session);
      out.push({ note: record.id, name: asset.name, mime: asset.mime, bytes: bytes.length, data: base64(bytes) });
    }
  }
  return out;
}
