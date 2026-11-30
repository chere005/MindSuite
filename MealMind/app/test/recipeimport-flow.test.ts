/**
 * The photo import around the parser: reading several pictures (a partial
 * failure, a stop), the review's draft and the note it saves, when Save is
 * allowed, where the new recipe goes and that it is saved once.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createOcrEngine, recipeFromPages, type AnyRec, type Rec, type ScoredLine } from '@calmind/core';
import { draftFrom, draftHasText, importedRecord, line, noteFromDraft, saveOnce, type Draft } from '../src/importflow';
import { pickOptions, readAll, type Read } from '../src/ocr/readflow';
import { FIXTURES, nodeRuntime } from './ocrruntimes';

const reading = (text: string): Read => ({
  lines: text.split('\n').map((t, i): ScoredLine => ({
    text: t, confidence: 0.99, x: 0, y: i / 20, width: 1, height: 0.04,
    words: t.split(' ').map((w) => ({ text: w, confidence: 0.99, x: 0, y: i / 20, width: 0.1, height: 0.04 })),
  })),
  text, width: 100, height: 100, timing: { decode: 0, detect: 0, recognise: 0, boxes: 0, recCalls: 0 },
});

describe('the picker', () => {
  it('asks for the photo as it is (quality 1), so no platform re-encodes it', () => {
    expect(pickOptions(false)).toEqual({ mediaTypes: ['images'], allowsMultipleSelection: true, quality: 1 });
    expect(pickOptions(true)).toMatchObject({ allowsMultipleSelection: false, quality: 1 });
  });
});

describe('readAll', () => {
  const quiet = () => vi.spyOn(console, 'warn').mockImplementation(() => {});

  it('one picture failing keeps the others, as nulls in place', async () => {
    const warn = quiet();
    const progress: number[] = [];
    const err = await readAll(['a', 'b', 'c'], async (u) => { if (u === 'b') throw new Error('bad frame'); return reading(`Soup ${u}`); }, (d) => progress.push(d)).catch((e) => e);
    warn.mockRestore();
    expect(err.message).toBe('1 of 3 photos could not be read.');
    expect(err.readings.map((r: Read | null) => r?.text ?? null)).toEqual(['Soup a', null, 'Soup c']);
    expect(progress).toEqual([1, 2, 3]);
  });

  it('every picture failing is one error, with nothing carried', async () => {
    const warn = quiet();
    const err = await readAll(['a', 'b'], async () => { throw new Error('x'); }, () => {}).catch((e) => e);
    warn.mockRestore();
    expect(err.message).toBe('None of those photos could be read.');
    expect(err.readings).toBeUndefined();
  });

  it('Stop between pictures ends the read at once', async () => {
    let stop = false;
    const read = vi.fn(async (u: string) => { stop = true; return reading(u); });
    const err = await readAll(['a', 'b', 'c'], read, () => {}, () => stop).catch((e) => e);
    expect(err.name).toBe('AbortError');
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('a stop inside a picture is not counted as a failed picture', async () => {
    const err = await readAll(['a', 'b'], async () => { throw Object.assign(new Error('stopped'), { name: 'AbortError' }); }, () => {}).catch((e) => e);
    expect(err.name).toBe('AbortError');
  });
});

describe('the engine stops when asked', () => {
  it('shouldStop raises AbortError', async () => {
    const engine = createOcrEngine(nodeRuntime());
    const bytes = new Uint8Array(readFileSync(join(FIXTURES, 'recipe-hand-marker.png')));
    await expect(engine.read(bytes, { shouldStop: () => true })).rejects.toMatchObject({ name: 'AbortError' });
  }, 60_000);
});

describe('the review draft', () => {
  const card = 'Pancakes\nServes 4\n1 cup flour\n2 eggs\nMix it all.\nCook on a hot pan.\nNote: freezes well';

  it('a reading becomes a draft and the draft the recipe note, which reads back as itself', () => {
    const d = draftFrom([reading(card), null]);
    expect(d.title.text).toBe('Pancakes');
    expect(d.servings.text).toBe('4');
    expect(d.ingredients.map((r) => [r.qty, r.unit, r.name])).toEqual([['1', 'cup', 'flour'], ['2', '', 'eggs']]);
    const note = noteFromDraft(d);
    expect(note.title).toBe('Pancakes');
    const back = recipeFromPages([note.body]);
    expect(back.ingredients).toEqual(['1 cup flour', '2 eggs']);
    expect(back.steps).toEqual(['Mix it all.', 'Cook on a hot pan.']);
    expect(back.extra).toEqual(['Serves 4', 'Note: freezes well']);
  });

  it('a draft with only notes can be saved', () => {
    const d: Draft = { title: line(''), servings: line(''), ingredients: [], steps: [], notes: line('From the blue book') };
    expect(draftHasText(d)).toBe(true);
    expect(draftHasText({ ...d, notes: line('  ') })).toBe(false);
    expect(draftHasText({ ...d, notes: line(''), steps: [line(' ')] })).toBe(false);
  });
});

describe('saving the import', () => {
  const section = (id: string): Rec<'section'> => ({ id, type: 'section', updated: 1, payload: { name: id, folderId: 'f1', ord: 'a' } } as unknown as Rec<'section'>);
  const note = (id: string, ord: string): AnyRec => ({ id, type: 'note', updated: 1, payload: { title: id, body: '', date: null, folderId: 'f1', sectionId: 's1', ord } } as unknown as AnyRec);
  const got = { title: 'Pancakes', body: '**Ingredients**\n- 1 egg' };

  it('with no section there is nothing to save into: the caller keeps the review open', () => {
    expect(importedRecord([], undefined, got, 'n1')).toBeNull();
  });

  it('goes to the top of the section, above every recipe (filters aside)', () => {
    // 'b' sorts first; a "Can make now" filter could hide it, the record still goes above it.
    const recs = [section('s1'), note('later', 'm'), note('first', 'b')] as AnyRec[];
    const rec = importedRecord(recs, section('s1'), got, 'n1')!;
    expect(rec.payload).toMatchObject({ title: 'Pancakes', sectionId: 's1', folderId: 'f1', recipe: true, noteType: 'recipe' });
    expect(rec.payload.ord < 'b').toBe(true);
  });

  it('a fast double tap saves once; a refused save can be tried again', () => {
    const gate = { busy: false };
    const save = vi.fn(() => null);
    expect(saveOnce(gate, save)).toBeNull();
    expect(saveOnce(gate, save)).toBe('busy');
    expect(save).toHaveBeenCalledTimes(1);
    const open = { busy: false };
    expect(saveOnce(open, () => 'Make a recipe folder first.')).toBe('Make a recipe folder first.');
    expect(saveOnce(open, () => null)).toBeNull();
  });
});
