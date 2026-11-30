import { describe, expect, it } from 'vitest';
import { refusalSummary } from '../src';

describe('refusalSummary: one sentence, ranked too long > storage full > invalid', () => {
  it('nothing refused stays the old default', () => {
    expect(refusalSummary([])).toEqual({ why: 'too_large', shown: [], tooLong: [], storageFull: [] });
  });

  it('a full note store gets its own kind and no split offer', () => {
    expect(refusalSummary([{ id: 'photo', why: 'storage_full' }]))
      .toEqual({ why: 'storage_full', shown: ['photo'], tooLong: [], storageFull: ['photo'] });
  });

  it('too long outranks storage full, and only the too-long note is offered a split', () => {
    const s = refusalSummary([{ id: 'photo', why: 'storage_full' }, { id: 'big', why: 'too_large' }, { id: 'odd', why: 'bad_type' }]);
    expect(s).toEqual({ why: 'too_large', shown: ['big'], tooLong: ['big'], storageFull: ['photo'] });
  });

  it('storage full outranks a malformed record and names only its own notes', () => {
    const s = refusalSummary([{ id: 'odd', why: 'bad_id' }, { id: 'photo', why: 'storage_full' }]);
    expect(s).toEqual({ why: 'storage_full', shown: ['photo'], tooLong: [], storageFull: ['photo'] });
  });

  it('malformed alone is still invalid and names every refusal', () => {
    expect(refusalSummary([{ id: 'odd', why: 'bad_type' }, { id: 'doc', why: 'bad_document' }]))
      .toEqual({ why: 'invalid', shown: ['odd', 'doc'], tooLong: [], storageFull: [] });
  });
});
