import {
  b64uToBytes, bytesToB64u, NOTE_ATTACHMENT_BYTES, NOTE_ATTACHMENT_LIMIT, NOTE_DOCUMENT_BYTES,
  notePartHash, protocolFault, readNoteContent, splitNoteContent,
  type AnyRec, type NoteAttachment, type NoteContent, type RejectReason, type Snapshot, type SyncResponse,
} from '@calmind/core';
import { ApiError, apiPost, apiProbe, type Session } from './api';
import { isNotePartHash, readNotePart, writeNotePart } from './notePartCache';

/**
 * A saved snapshot whose UNSENT note names a part this device cannot read. Its bytes are the only copy of that edit,
 * so the caller holds the key (never saves over it) instead of treating it as a damaged cache.
 */
export class NoteSnapshotHeld extends Error {
  constructor(public ids: string[]) { super('A saved note is missing part of its text on this device.'); }
}

/** A manifest's hashes are checked before anything is built from them (a path, a request). */
function validContent(content: unknown): content is NoteContent {
  const c = content as NoteContent | null;
  return !!c && Number.isInteger(c.bytes) && Array.isArray(c.parts) && c.parts.every(isNotePartHash);
}

type ShareSource = { partner: string; note: string };
type SavedSnapshot = Snapshot & { noteDocuments?: 1 };
const uploadedParts = new Set<string>();
const savedBodies = new WeakMap<object, { scope: string; body: string; content: NoteContent }>();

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

async function cacheContent(scope: string, bytes: Uint8Array): Promise<NoteContent> {
  const { content, chunks } = splitNoteContent(bytes);
  for (const [hash, chunk] of chunks) await writeNotePart(scope, hash, chunk);
  return content;
}

async function readContent(scope: string, content: NoteContent, session?: Session, source?: ShareSource): Promise<Uint8Array> {
  if (!validContent(content)) throw new Error('A note document names an invalid part.');
  return readNoteContent(content, async (hash, size) => {
    const cached = await readNotePart(scope, hash);
    if (cached?.length === size && notePartHash(cached) === hash) return cached;
    if (!session) throw new Error('A note document part is unavailable offline.');
    const { data } = await apiPost<{ data: string }>(session.serverUrl, { action: 'note_part_get', hash, size, ...source }, session.token);
    const bytes = fromBase64(data);
    if (bytes.length !== size || notePartHash(bytes) !== hash) throw new Error('A note document part is damaged.');
    await writeNotePart(scope, hash, bytes);
    if (!source) uploadedParts.add(`${scope}:${hash}`);
    return bytes;
  });
}

async function saveBody(scope: string, payload: Extract<AnyRec, { type: 'note' }>['payload']): Promise<NoteContent> {
  const known = savedBodies.get(payload);
  if (known?.scope === scope && known.body === payload.body) return known.content;
  const content = await cacheContent(scope, utf8(payload.body));
  savedBodies.set(payload, { scope, body: payload.body, content });
  return content;
}

/** Write the body parts before publishing a snapshot containing their references. */
export async function encodeNoteSnapshot(scope: string, snapshot: Snapshot): Promise<string> {
  const recs: AnyRec[] = [];
  for (const record of snapshot.recs) {
    if (record.type !== 'note' || record.payload.body.length > NOTE_DOCUMENT_BYTES) {
      recs.push(record);
      continue;
    }
    const text = await saveBody(scope, record.payload);
    if (text.bytes > NOTE_DOCUMENT_BYTES) {
      // Preserve an existing oversized offline draft, even though sync refuses it.
      recs.push(record);
      continue;
    }
    const attachments = record.payload.document?.attachments ?? [];
    recs.push({ ...record, payload: { ...record.payload, body: '', document: { version: 1, text, attachments } } });
  }
  return JSON.stringify({ ...snapshot, recs, noteDocuments: 1 });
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
      body = fromUtf8(await readContent(scope, text, dirty.has(record.id) ? undefined : session));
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
    const payload = { ...record.payload, body };
    savedBodies.set(payload, { scope, body, content: text });
    recs.push({ ...record, payload });
  }
  if (held.length) throw new NoteSnapshotHeld(held);
  return { cursor, recs, dirty: snapshot.dirty };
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

export async function cacheNoteAttachment(scope: string, name: string, mime: string, bytes: Uint8Array): Promise<NoteAttachment> {
  if (bytes.length === 0 || bytes.length > NOTE_ATTACHMENT_BYTES) throw new Error('Attachments must be between 1 byte and 16 MiB.');
  return { name, mime, ...(await cacheContent(scope, bytes)) };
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
      }
    }
  }
}

export async function documentNoteForSync(scope: string, session: Session, record: AnyRec): Promise<AnyRec> {
  if (record.type !== 'note') return record;
  const attachments = record.payload.document?.attachments ?? [];
  const text = await saveBody(scope, record.payload);
  for (const hash of new Set([text, ...attachments].flatMap((content) => content.parts))) {
    const key = `${scope}:${hash}`;
    if (uploadedParts.has(key)) continue;
    const bytes = await readNotePart(scope, hash);
    if (!bytes) continue; // An unchanged attachment may exist only on the server.
    await apiPost(session.serverUrl, { action: 'note_part_put', hash, size: bytes.length, data: base64(bytes) }, session.token);
    uploadedParts.add(key);
  }
  return { ...record, payload: { ...record.payload, body: '', document: { version: 1, text, attachments } } };
}

export async function hydrateDocumentNote(scope: string, session: Session, record: AnyRec, partner?: string): Promise<AnyRec> {
  if (record.type !== 'note' || !record.payload.document) return record;
  const source = partner ? { partner, note: record.id } : undefined;
  const content = record.payload.document.text;
  let body: string;
  try {
    body = fromUtf8(await readContent(scope, content, session, source));
  } catch (e) {
    // The server collects a deleted note's parts (note_parts_gc): its tombstone must not stop every sync behind it.
    if (!record.deleted) throw e;
    return { ...record, payload: { ...record.payload, body: '' } };
  }
  const payload = { ...record.payload, body };
  savedBodies.set(payload, { scope, body, content });
  return { ...record, payload };
}

const capabilities = new Map<string, boolean>();
export async function noteDocumentsAvailable(session: Session): Promise<boolean> {
  const known = capabilities.get(session.serverUrl);
  if (known !== undefined) return known;
  const reply = await apiProbe(session.serverUrl, { action: 'spaces' }).catch(() => null);
  const available = reply?.status === 200 && reply.data?.note_documents === 1;
  if (reply?.status === 200) capabilities.set(session.serverUrl, available);
  return available;
}

export function documentSyncTransport(scope: string, session: Session): (req: { cursor: number; changes: AnyRec[] }) => Promise<SyncResponse> {
  return async (req) => {
    const changes = [];
    // A note whose parts the server refuses (its part store is full: 413; a part it calls invalid: 400) is refused
    // HERE, by id, and stays dirty; the rest of the batch still goes. Thrown, it wedged every sync behind it.
    const refused: Record<string, RejectReason> = {};
    for (const record of req.changes) {
      try {
        changes.push(await documentNoteForSync(scope, session, record));
      } catch (e) {
        if (!(e instanceof ApiError) || (e.status !== 413 && e.status !== 400)) throw e;
        refused[record.id] = e.status === 413 ? 'too_large' : 'bad_document';
      }
    }
    const response = await apiPost<SyncResponse>(session.serverUrl, {
      action: 'sync', note_documents: 1, cursor: req.cursor, changes,
    }, session.token);
    const why = { ...(response.rejectedWhy ?? {}), ...refused };
    // Refused for a missing part: what this device believed uploaded is offered again next time.
    for (const record of changes) {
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
