import {
  b64uToBytes, bytesToB64u, NOTE_ATTACHMENT_BYTES, NOTE_ATTACHMENT_LIMIT, NOTE_DOCUMENT_BYTES,
  notePartHash, protocolFault, readNoteContent, splitNoteContent,
  type AnyRec, type NoteAttachment, type NoteContent, type Snapshot, type SyncResponse,
} from '@calmind/core';
import { apiPost, apiProbe, type Session } from './api';
import { readNotePart, writeNotePart } from './notePartCache';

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

export async function decodeNoteSnapshot(scope: string, raw: string, session?: Session): Promise<Snapshot> {
  const snapshot = JSON.parse(raw) as SavedSnapshot;
  if (!Array.isArray(snapshot?.recs) || !Array.isArray(snapshot.dirty) || typeof snapshot.cursor !== 'number') {
    throw new Error('Invalid saved snapshot.');
  }
  if (!snapshot.noteDocuments) return session ? { ...snapshot, cursor: 0 } : snapshot;
  const recs: AnyRec[] = [];
  const dirty = new Set(snapshot.dirty);
  for (const record of snapshot.recs) {
    const text = record.type === 'note' && !record.payload.body ? record.payload.document?.text : undefined;
    if (!text || record.type !== 'note') {
      recs.push(record);
      continue;
    }
    const body = fromUtf8(await readContent(scope, text, dirty.has(record.id) ? undefined : session));
    const payload = { ...record.payload, body };
    savedBodies.set(payload, { scope, body, content: text });
    recs.push({ ...record, payload });
  }
  return { cursor: snapshot.cursor, recs, dirty: snapshot.dirty };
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
  const body = fromUtf8(await readContent(scope, content, session, source));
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
    for (const record of req.changes) changes.push(await documentNoteForSync(scope, session, record));
    const { why, ...response } = await apiPost<SyncResponse & { why?: Record<string, string> }>(session.serverUrl, {
      action: 'sync', note_documents: 1, cursor: req.cursor, changes,
    }, session.token);
    const records: AnyRec[] = [];
    for (const record of response.changes) records.push(await hydrateDocumentNote(scope, session, record));
    return { ...response, rejectedWhy: why, changes: records };
  };
}
