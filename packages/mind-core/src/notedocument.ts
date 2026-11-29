import { sha256 } from './pkce';

export const NOTE_PART_BYTES = 48 * 1024;
export const NOTE_DOCUMENT_BYTES = 32 * 1024 * 1024;
export const NOTE_ATTACHMENT_BYTES = 16 * 1024 * 1024;
export const NOTE_ATTACHMENT_LIMIT = 24;

export type NoteContent = { bytes: number; parts: string[] };
export type NoteAttachment = NoteContent & { name: string; mime: string };
export type NoteDocument = { version: 1; text: NoteContent; attachments: NoteAttachment[] };

export function notePartHash(bytes: Uint8Array): string {
  return Array.from(sha256(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function splitNoteContent(bytes: Uint8Array): { content: NoteContent; chunks: Map<string, Uint8Array> } {
  const chunks = new Map<string, Uint8Array>();
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += NOTE_PART_BYTES) {
    const chunk = bytes.slice(offset, offset + NOTE_PART_BYTES);
    const hash = notePartHash(chunk);
    parts.push(hash);
    chunks.set(hash, chunk);
  }
  return { content: { bytes: bytes.length, parts }, chunks };
}

export async function readNoteContent(content: NoteContent, read: (hash: string, size: number) => Promise<Uint8Array>): Promise<Uint8Array> {
  if (!Number.isInteger(content.bytes) || content.bytes < 0 || content.bytes > NOTE_DOCUMENT_BYTES
      || !Array.isArray(content.parts) || content.parts.length !== Math.ceil(content.bytes / NOTE_PART_BYTES)) {
    throw new Error('Invalid note document size.');
  }
  // Checked before `read` sees one: a hash becomes a cache path and a request field.
  if (!content.parts.every((hash) => typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash))) {
    throw new Error('A note document names an invalid part.');
  }
  const result = new Uint8Array(content.bytes);
  let offset = 0;
  for (const hash of content.parts) {
    const size = Math.min(NOTE_PART_BYTES, content.bytes - offset);
    const bytes = await read(hash, size);
    if (bytes.length !== size || notePartHash(bytes) !== hash) {
      throw new Error('A note document part is damaged.');
    }
    result.set(bytes, offset);
    offset += bytes.length;
  }
  return result;
}
