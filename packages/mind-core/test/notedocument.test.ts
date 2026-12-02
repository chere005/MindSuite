import { describe, expect, it } from 'vitest';
import { NOTE_PART_BYTES, readNoteContent, splitNoteContent } from '../src/notedocument';

describe('note documents: content-addressed parts', () => {
  const text = new TextEncoder().encode('ab ' + 'CalMind 📸 é'.repeat(11000));

  it('splits at fixed sizes and reads back byte for byte, across a character split mid-part', async () => {
    const { content, chunks } = splitNoteContent(text);
    expect(content.parts.length).toBe(Math.ceil(text.length / NOTE_PART_BYTES));
    expect(() => new TextDecoder('utf-8', { fatal: true }).decode(chunks.get(content.parts[0]!))).toThrow();
    const back = await readNoteContent(content, async (hash) => chunks.get(hash)!);
    expect(new TextDecoder().decode(back)).toBe(new TextDecoder().decode(text));
  });

  it('refuses a damaged part and a hash that is not one, before any read', async () => {
    const { content, chunks } = splitNoteContent(text);
    await expect(readNoteContent(content, async (hash) => chunks.get(hash)!.slice().fill(1))).rejects.toThrow(/damaged/);
    let reads = 0;
    const sneaky = { bytes: 3, parts: ['../../etc/passwd'] };
    await expect(readNoteContent(sneaky, async () => { reads++; return new Uint8Array(3); })).rejects.toThrow(/invalid part/);
    expect(reads).toBe(0);
  });
});
