/**
 * Changing an item's kind loses nothing without a word (spec/convert.json).
 * An event made a reminder used to drop its end and then tombstone the event;
 * a note kept only the title. Generated data throughout.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as core from '../src/index';
import {
  convertEventToReminder, convertReminderToEvent, convertToNote, dayItems, duplicateItem, editReminderLine, normalize,
  reminderToggle, remoteTick, SyncEngine, watchFeed, type AnyRec, type Event, type Rec, type Reminder,
} from '../src/index';

type EndCase = { name: string; event: Partial<Event> & { date: string }; then: Partial<Reminder>; back: Pick<Event, 'date' | 'time' | 'end' | 'endDate'> };
type When = Parameters<typeof core.whenWords>[0];
const spec = JSON.parse(readFileSync(fileURLToPath(new URL('../spec/convert.json', import.meta.url)), 'utf8')) as {
  end: EndCase[]; today: string;
  words: { name: string; when: When; clock24: boolean; expect: string }[];
  note: { name: string; to: 'reminder' | 'event' | 'note'; when: When; expect: string | null }[];
};

const world = (): AnyRec[] => [
  { id: 'rf', type: 'folder', updated: 1, payload: { name: 'R', color: '#fff', ord: 'a', app: 'reminders', rideAlong: true } },
  { id: 'rs', type: 'section', updated: 1, payload: { name: 'S', folderId: 'rf', ord: 'a' } },
  { id: 'nf', type: 'folder', updated: 1, payload: { name: 'N', color: '#fff', ord: 'b', app: 'notes' } },
  { id: 'ns', type: 'section', updated: 1, payload: { name: 'S', folderId: 'nf', ord: 'a' } },
  { id: 'c1', type: 'calendar', updated: 1, payload: { name: 'C', color: '#fff', ord: 'a' } },
];
const event = (p: Partial<Event>): Rec<'event'> => ({
  id: 'e1', type: 'event', updated: 1, payload: { text: 'review', date: '2026-03-02', time: null, repeat: null, calendarId: 'c1', ord: 'a', ...p },
});
const made = <T extends AnyRec['type']>(res: ReturnType<typeof convertToNote>, id: string) => {
  if ('error' in res) throw new Error(res.error);
  return res.put.find((r) => r.id === id) as Rec<T>;
};
const asReminder = (p: Partial<Event>) => made<'reminder'>(convertEventToReminder([...world(), event(p)], 'e1', 'rs', 'r1'), 'r1');
const asEvent = (r: Rec<'reminder'>) => made<'event'>(convertReminderToEvent([...world(), r], 'r1', 'c1', spec.today, 'e2'), 'e2').payload;

describe('an event made a reminder keeps its end for when it is an event again', () => {
  for (const c of spec.end) {
    it(c.name, () => {
      const r = asReminder(c.event);
      const { date, time, end = null, endDate = null } = asEvent({ ...r, payload: { ...r.payload, ...c.then } });
      expect({ date, time, end, endDate }).toEqual(c.back);
    });
  }

  it('a reminder that never had an end carries no new field, and neither does its event', () => {
    expect(Object.keys(asReminder({ time: '14:00' }).payload).sort())
      .toEqual(['done', 'due', 'folderId', 'indent', 'ord', 'repeat', 'sectionId', 'text', 'time']);
    expect(Object.keys(asEvent(asReminder({ time: '14:00' }))).sort()).toEqual(['calendarId', 'date', 'ord', 'repeat', 'text', 'time']);
  });

  it('ticks, rolls, retypes, copies, normalize and a sync leave the end alone', async () => {
    const r = asReminder({ time: '14:00', end: '15:00', endDate: '2026-03-03', repeat: { n: 1, unit: 'week' } });
    const kept = { end: '15:00', endDate: '2026-03-03', endFrom: { date: '2026-03-02', time: '14:00' } };
    expect(r.payload).toMatchObject(kept);
    const rolled = reminderToggle(r.payload, '2026-03-02');
    expect(rolled).toMatchObject({ due: '2026-03-09', done: false, ...kept });
    expect(remoteTick(r.payload, '2026-03-02')).toMatchObject(kept);
    expect(editReminderLine(r.payload, 'review again 3/5', '2026-03-02', '08:00')).toMatchObject({ text: 'review again', due: '2026-03-05', ...kept });
    expect(asEvent({ ...r, payload: rolled })).toMatchObject({ date: '2026-03-09', time: '14:00', end: '15:00', endDate: '2026-03-10' });
    const dup = duplicateItem([...world(), r], 'r1', () => 'r2');
    expect('put' in dup && dup.put[0]!.payload).toMatchObject(kept);
    // A stray's home changes, nothing else.
    const { edited } = normalize([...world(), { ...r, payload: { ...r.payload, sectionId: 'gone' } }]);
    expect(edited.find((x) => x.id === 'r1')?.payload).toMatchObject({ sectionId: 'rs', ...kept });
    const a = new SyncEngine();
    a.put(r);
    let sent: AnyRec[] = [];
    await a.sync(async (req) => { sent = JSON.parse(JSON.stringify(req.changes)); return { cursor: 1, changes: [], accepted: 1 } as never; });
    expect(sent[0]!.payload).toMatchObject(kept);
  });

  it('the day and the watch draw it as the reminder it is', () => {
    const r = asReminder({ time: '14:00', end: '15:00', endDate: '2026-03-04' });
    const { end: _e, endDate: _d, endFrom: _f, ...plain } = r.payload;
    const bare: Rec<'reminder'> = { ...r, payload: plain };
    for (const day of ['2026-03-01', '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05']) {
      for (const today of ['2026-03-02', '2026-03-04']) {
        const ids = (x: AnyRec) => dayItems([...world(), x], day, today).reminders.map(({ rec, ...flags }) => [rec.id, flags]);
        expect(ids(r), `${day} seen on ${today}`).toEqual(ids(bare));
      }
    }
    expect(watchFeed([...world(), r], '2026-03-02')).toEqual(watchFeed([...world(), bare], '2026-03-02'));
  });

  it('a long-spanned repeat keeps the last day it is read with', () => {
    // eventSeries reads an end day past the step as the day the series ends.
    expect(asReminder({ endDate: '2026-04-20', repeat: { n: 1, unit: 'week' } }).payload.repeat).toEqual({ n: 1, unit: 'week', until: '2026-04-20' });
  });

  it('a range typed over a reminder keeps its end too', () => {
    const p = editReminderLine(asReminder({ time: '09:00' }).payload, 'review 2-3pm', '2026-03-02', '08:00');
    expect(p).toMatchObject({ text: 'review', time: '14:00', end: '15:00' });
    expect(asEvent({ ...asReminder({}), payload: p })).toMatchObject({ time: '14:00', end: '15:00' });
  });
});

describe('a note gets in words what it has no field for', () => {
  for (const c of spec.words) it(c.name, () => expect(core.whenWords(c.when, c.clock24)).toBe(c.expect));

  it('from an event', () => {
    const e = event({ time: '14:00', end: '15:00', repeat: { n: 1, unit: 'week' } });
    expect(made<'note'>(convertToNote([...world(), e], 'e1', 'ns', 'n1'), 'n1').payload)
      .toMatchObject({ title: 'review', date: '2026-03-02', body: '2pm to 3pm, every week' });
  });
  it('from a reminder that kept an end, on the clock the person reads', () => {
    const r = asReminder({ time: '14:00', end: '15:00' });
    const clock: AnyRec = { id: 'prefs_suite', type: 'pref', updated: 1, payload: { clock24: true } };
    const src = { ...r, payload: { ...r.payload, time: '16:00', done: true } };
    expect(made<'note'>(convertToNote([...world(), clock, src], 'r1', 'ns', 'n1'), 'n1').payload)
      .toMatchObject({ date: '2026-03-02', body: '16:00 to 17:00, done' });
  });
  it('nothing to say, nothing said', () => {
    expect(made<'note'>(convertToNote([...world(), event({})], 'e1', 'ns', 'n1'), 'n1').payload).toMatchObject({ date: '2026-03-02', body: '' });
  });
});

describe('the line before saving', () => {
  for (const c of spec.note) it(c.name, () => expect(core.kindChangeNote(c.to, c.when)).toBe(c.expect));
});
