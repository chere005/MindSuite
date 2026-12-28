/** Which list and calendar a new item goes to, shown as "Default" (src/defaults.ts). */
import { describe, expect, it } from 'vitest';
import { defaultFor, storedDefault } from '../src/defaults';
import { prefsId, type AnyRec } from '../src/types';

const rec = (type: string, id: string, payload: object, extra: object = {}) => ({ id, type, updated: 1, payload, ...extra }) as unknown as AnyRec;
const cal = (id: string, ord: string, extra?: object) => rec('calendar', id, { name: id, color: '#fff', ord }, extra);
const folder = (id: string, ord: string, app?: string) => rec('folder', id, { name: id, color: '#fff', ord, ...(app ? { app } : {}) });
const section = (id: string, folderId: string, ord: string, extra?: object) => rec('section', id, { name: id, folderId, ord }, extra);
const pref = (app: 'calendar' | 'reminders' | 'notes', payload: object) => rec('pref', prefsId(app), payload);

const base = [
  cal('work', 'b'), cal('home', 'a'),
  folder('empty', 'a'), folder('errands', 'b'), folder('house', 'c', 'reminders'), folder('ideas', 'a', 'notes'),
  section('later', 'errands', 'b'), section('soon', 'errands', 'a'), section('roof', 'house', 'a'), section('loose', 'ideas', 'a'),
];

describe('defaultFor', () => {
  it('with nothing chosen is the first calendar, and the first section of the first folder that has one', () => {
    expect(defaultFor(base, 'event')).toBe('home');
    expect(defaultFor(base, 'reminder')).toBe('soon');
    expect(defaultFor(base, 'note')).toBe('loose');
    expect(storedDefault(base, 'event')).toBeUndefined();
  });
  it('is what was chosen, each kind by itself', () => {
    const recs = [...base, pref('calendar', { defaultCalendarId: 'work' }), pref('reminders', { defaultSectionId: 'roof' })];
    expect(defaultFor(recs, 'event')).toBe('work');
    expect(defaultFor(recs, 'reminder')).toBe('roof');
    expect(defaultFor(recs, 'note')).toBe('loose');
  });
  it('falls back when what was chosen is gone, is another kind\'s, or is not mine', () => {
    for (const [app, kind, key, id, want] of [
      ['calendar', 'event', 'defaultCalendarId', 'deleted', 'home'],
      ['calendar', 'event', 'defaultCalendarId', 'soon', 'home'],
      ['reminders', 'reminder', 'defaultSectionId', 'loose', 'soon'],
      ['notes', 'note', 'defaultSectionId', 'roof', 'loose'],
    ] as const) {
      const recs = [...base, cal('deleted', '0', { deleted: true }), pref(app, { [key]: id })];
      expect(storedDefault(recs, kind)).toBe(id);
      expect(defaultFor(recs, kind)).toBe(want);
    }
  });
  it('is null when there is nowhere at all', () => {
    for (const kind of ['event', 'reminder', 'note'] as const) expect(defaultFor([], kind)).toBeNull();
  });
});
