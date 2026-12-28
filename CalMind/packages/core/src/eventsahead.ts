/**
 * The wide Calendar's sidebar navigator (the owner, 2026-12-27): the events
 * ahead, each once, by week and month or by calendar.
 *
 * It never decides which calendars show: that is the rainbow menu's choice,
 * and the caller passes the calendars it left on.
 *
 *   - One-off events that are not over before today. One already running
 *     stands with this week's, at its own dates.
 *   - A repeating event once, at the occurrence that is running or comes next.
 *     One whose series has ended is not ahead.
 *   - Events are read through eventSeries, as the grid reads them.
 */
import type { AnyRec, Rec } from './types';
import { addDays, eventSeries } from './day';
import { byRecOrd } from './order';
import { dateSpokenShort, dayDiff } from './parse';
import { repeatAdvances, repeatNext } from './repeats';
import { dayOfWeek } from './rrule';

export type AheadEvent = {
  /** Its record's id. */
  key: string;
  title: string;
  color: string;
  /** Its group by calendar: the calendar's key. */
  calendar: string;
  /** The first day of the occurrence listed, and its last when it runs for several. */
  date: string;
  endDate: string | null;
  repeats: boolean;
  /** The day to go to for it: its first, or today when it is already running. */
  day: string;
};
export type AheadCalendar = { key: string; name: string; color: string; from?: string };
export type AheadRow = AheadEvent & { when: string };
export type AheadGroup = {
  key: string;
  name: string;
  color?: string;
  from?: string;
  /** The first day it speaks of; null where it speaks of none. */
  day: string | null;
  rows: AheadRow[];
};

/** `calendars` are the ones shown, in the menu's order. `prefix` and `from` mark a store that is not mine (NavSource). */
export type AheadSource = { recs: readonly AnyRec[]; calendars: readonly Rec<'calendar'>[]; prefix?: string; from?: string | undefined };

export function eventsAhead(sources: readonly AheadSource[], today: string): { events: AheadEvent[]; calendars: AheadCalendar[] } {
  const found: { event: AheadEvent; time: string; rec: Rec<'event'> }[] = [];
  const calendars: AheadCalendar[] = [];
  for (const { recs, calendars: shown, prefix = '', from } of sources) {
    const byId = new Map<string, AheadCalendar>();
    for (const c of shown) byId.set(c.id, { key: prefix + c.id, name: c.payload.name, color: c.payload.color, ...(from ? { from } : {}) });
    calendars.push(...byId.values());
    for (const rec of recs) {
      if (rec.type !== 'event' || rec.deleted || !rec.payload.date) continue;
      const p = rec.payload;
      const calendar = byId.get(p.calendarId);
      if (!calendar) continue;
      const { endDate, repeat } = eventSeries(p);
      const more = endDate ? dayDiff(p.date, endDate) : 0;
      const repeats = repeatAdvances(p.date, repeat);
      // The earliest start that is not over: a day more back for each day it runs on.
      const since = addDays(today, -more);
      // repeatNext never answers with the first occurrence, and answers a series that has ended with its start.
      const date = p.date >= since || !repeats ? p.date : repeatNext(p.date, repeat!, addDays(since, -1));
      if (date < since) continue;
      found.push({
        rec, time: p.time ?? '',
        event: {
          key: rec.id, title: p.text.trim() || 'Untitled', color: calendar.color, calendar: calendar.key,
          date, endDate: more > 0 ? addDays(date, more) : null, repeats, day: date < today ? today : date,
        },
      });
    }
  }
  found.sort((a, b) => (a.event.date !== b.event.date ? (a.event.date < b.event.date ? -1 : 1) : a.time !== b.time ? (a.time < b.time ? -1 : 1) : byRecOrd(a.rec, b.rec)));
  return { events: found.map((f) => f.event), calendars };
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const months = (ymd: string) => Number(ymd.slice(0, 4)) * 12 + Number(ymd.slice(5, 7));
/** So far off that the month alone would be taken for this year's. */
const needsYear = (date: string, today: string) => months(date) - months(today) > 11;

/** "Today", "Tue" within a week, "Jan 6", "Jan 15–18", "Jan 30–Feb 2". `year`: for a list no month heads. */
export function aheadWhen(e: Pick<AheadEvent, 'date' | 'endDate'>, today: string, year = false): string {
  const tail = year && needsYear(e.date, today) ? `, ${e.date.slice(0, 4)}` : '';
  if (e.endDate) {
    const to = e.endDate.slice(0, 7) === e.date.slice(0, 7) ? String(Number(e.endDate.slice(8))) : dateSpokenShort(e.endDate);
    return `${dateSpokenShort(e.date)}–${to}${tail}`;
  }
  const off = dayDiff(today, e.date);
  return off === 0 ? 'Today' : off > 0 && off < 7 ? WEEKDAYS[dayOfWeek(e.date)]! : dateSpokenShort(e.date) + tail;
}

/** This week, next week, the rest of that month, a group a month after it, and last what repeats. Weeks start on Sunday, as the grid's do. */
export function aheadByWeek(events: readonly AheadEvent[], today: string): AheadGroup[] {
  const next = addDays(today, 7 - dayOfWeek(today));
  const later = addDays(next, 7);
  const groups = new Map<string, AheadGroup>();
  const repeating: AheadGroup = { key: 'repeating', name: 'Repeating', day: null, rows: [] };
  const place = (date: string): Omit<AheadGroup, 'rows'> => {
    if (date < next) return { key: 'week:this', name: 'This week', day: today };
    if (date < later) return { key: 'week:next', name: 'Next week', day: next };
    const ym = date.slice(0, 7);
    const month = MONTHS[Number(ym.slice(5)) - 1]!;
    // The month the two weeks end in is only what is left of it, unless they end with the month before.
    const rest = later.startsWith(ym) && !later.endsWith('-01');
    return {
      key: `month:${ym}`, day: rest ? later : `${ym}-01`,
      name: rest ? `Later in ${month}` : needsYear(date, today) ? `${month} ${ym.slice(0, 4)}` : month,
    };
  };
  for (const e of events) {
    if (e.repeats) { repeating.rows.push({ ...e, when: aheadWhen(e, today, true) }); continue; }
    const at = place(e.date);
    let group = groups.get(at.key);
    if (!group) groups.set(at.key, group = { ...at, rows: [] });
    group.rows.push({ ...e, when: aheadWhen(e, today) });
  }
  return [...groups.values(), ...(repeating.rows.length > 0 ? [repeating] : [])];
}

/** A group for each calendar that has something ahead, what repeats among the rest by its next day. */
export function aheadByCalendar(events: readonly AheadEvent[], calendars: readonly AheadCalendar[], today: string): AheadGroup[] {
  return calendars.flatMap((c) => {
    const rows = events.filter((e) => e.calendar === c.key).map((e) => ({ ...e, when: aheadWhen(e, today, true) }));
    return rows.length > 0 ? [{ ...c, key: `cal:${c.key}`, day: null, rows }] : [];
  });
}
