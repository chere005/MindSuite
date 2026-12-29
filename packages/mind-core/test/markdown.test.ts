import { describe, it, expect } from 'vitest';
import { eventDetail, habitDetail, noteMarkdown, reminderDetail, remindersMarkdown, viewMarkdown } from '../src/markdown';
import type { Note } from '../src/types';

/**
 * These pin what the ⧉ button ALREADY produced before the logic moved into
 * core — not what the suite produces. The two differ, and the difference is
 * The owner's to settle; the tests exist so the move itself changed nothing.
 */
describe('remindersMarkdown', () => {
  const folders = [{
    name: 'Reminders',
    sections: [
      { name: 'General', rows: [
        { text: 'call the vet', due: '2026-08-10', time: '3:30pm' },
        { text: 'buy milk' },
        { text: 'pick up parcel', indent: 1 },
        { text: 'already done', done: true },
      ] },
      { name: 'Empty', rows: [] },
    ],
  }];

  it('folders are ## and sections are ###', () => {
    const out = remindersMarkdown(folders, false).split('\n');
    expect(out[0]).toBe('## Reminders');
    expect(out[1]).toBe('### General');
  });

  it('the chip joins due, time and repeat with a middle dot', () => {
    expect(remindersMarkdown(folders, false)).toContain('- [ ] call the vet (2026-08-10 · 3:30pm)');
    expect(remindersMarkdown([{ name: 'F', sections: [{ name: 'S', rows: [
      { text: 'water ferns', repeat: 'every week' },
    ] }] }], false)).toContain('- [ ] water ferns (every week)');
  });

  it('a subtask is indented by two spaces', () => {
    expect(remindersMarkdown(folders, false)).toContain('  - [ ] pick up parcel');
  });

  it('done rows follow the Completed toggle, and are ticked when shown', () => {
    expect(remindersMarkdown(folders, false)).not.toContain('already done');
    expect(remindersMarkdown(folders, true)).toContain('- [x] already done');
  });

  it('an empty section still gets its heading — unlike the suite, which drops it', () => {
    // Pinned because it is a real divergence, not because it is obviously
    // right: someone comparing the two later should find it written down.
    expect(remindersMarkdown(folders, false)).toContain('### Empty');
  });
});

describe('viewMarkdown — a tab as markdown', () => {
  it('heads the view, groups what is in it, and drops empty groups', () => {
    const md = viewMarkdown('Wednesday, August 12', [
      { name: 'Events', lines: [{ text: 'standup', chip: '9am' }, { text: 'all day thing' }] },
      { name: 'Nothing here', lines: [] },
      { name: 'Reminders', lines: [{ text: 'ring the vet', chip: 'today' }] },
    ]);
    expect(md).toBe([
      '## Wednesday, August 12',
      '',
      '### Events',
      '- standup (9am)',
      '- all day thing',
      '',
      '### Reminders',
      '- ring the vet (today)',
    ].join('\n'));
  });

  it('an empty view is its heading, not an empty clipboard', () => {
    expect(viewMarkdown('Today', [{ name: 'Events', lines: [] }])).toBe('## Today');
  });
});

describe('noteMarkdown — one note, and what a clipboard cannot hold', () => {
  const note = (p: Partial<Note> = {}): Note => ({ title: 'Trip', body: 'Pack light.', date: null, folderId: 'f', sectionId: 's', ord: 'a', ...p });
  const file = (name: string) => ({ name, mime: 'image/png', bytes: 1, parts: ['0'.repeat(64)] });
  const doc = (...names: string[]) => ({ version: 1 as const, text: { bytes: 0, parts: [] }, attachments: names.map(file) });
  const card = { id: 'c1', date: '2026-03-02', food: 'Soup', exercise: '', mood: '', graffirmations: '' };

  it('a plain note is its title and text, with nothing left behind', () => {
    expect(noteMarkdown(note())).toEqual({ text: '# Trip\n\nPack light.', stays: null });
  });
  it('carries the date', () => {
    expect(noteMarkdown(note({ date: '2026-03-02' })).text).toBe('# Trip\n\nDate: 2026-03-02\n\nPack light.');
  });
  it('names every attachment and says they stay', () => {
    const two = noteMarkdown(note({ document: doc('map.png', 'ticket.pdf') }));
    expect(two.text).toBe('# Trip\n\nPack light.\n\nAttachments (not in this copy):\n- map.png\n- ticket.pdf');
    expect(two.stays).toBe('2 attachments stay in the note.');
    expect(noteMarkdown(note({ document: doc('map.png') })).stays).toBe('1 attachment stays in the note.');
    expect(noteMarkdown(note({ document: doc() })).stays).toBeNull();
  });
  it('carries a daily log\u2019s days, and names the days a changed type hides', () => {
    const log = noteMarkdown(note({ noteType: 'daily-log', logCards: [card] }));
    expect(log.text).toContain('### Food\nSoup');
    expect(log.stays).toBeNull();
    const hidden = noteMarkdown(note({ noteType: 'note', logCards: [card, { ...card, id: 'c2', food: ' ' }], document: doc('a.png') }));
    expect(hidden.text).not.toContain('Soup');
    expect(hidden.stays).toBe('1 attachment and 1 log day stay in the note.');
  });
  it('carries a recipe\u2019s variants', () => {
    const v = [{ id: '1', name: 'Ricotta', sections: ['For the filling:', 'For the top:'] }, { id: '2', name: 'Plain', sections: [] }];
    expect(noteMarkdown(note({ recipe: true, variants: v })).text).toContain('Variants:\n- Ricotta: For the filling, For the top\n- Plain');
  });
});

it('a habit\u2019s line says how often and which days it was ticked', () => {
  expect(habitDetail('always', [])).toBe('');
  expect(habitDetail('weekdays', ['2026-12-28', '2027-01-02'])).toBe('weekdays \u00b7 ticked 12/28, 1/2');
});

describe('what the calendar\u2019s copy says beside a line', () => {
  it('an event: its times and its repeat', () => {
    const e = { text: 'x', date: '2026-03-02', time: '14:00', end: '15:00', repeat: { n: 1, unit: 'week' as const }, calendarId: 'c', ord: 'a' };
    expect(eventDetail(e, '2026-03-09')).toBe('2pm\u20133pm \u00b7 Every week');
  });
  it('a reminder: time, repeat, a due day gone by, done', () => {
    const r = { text: 'x', due: '2026-03-02', time: '09:00', done: false, repeat: { n: 1, unit: 'day' as const }, folderId: 'f', sectionId: 's', indent: 0 as const, ord: 'a' };
    expect(reminderDetail(r)).toBe('9am \u00b7 Every day');
    expect(reminderDetail({ ...r, repeat: null }, true)).toBe('9am \u00b7 due 2026-03-02');
    expect(reminderDetail({ ...r, repeat: null, time: null, done: true }, false, true)).toBe('done');
    expect(reminderDetail({ ...r, repeat: null, time: null })).toBe('');
  });
});
