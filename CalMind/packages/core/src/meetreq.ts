/**
 * Meeting requests (the owner's ask, 2026-08-19): a PUBLIC page at
 * <app>/request offers his open hours to anyone with the link — requestable
 * inside the day's window unless his calendar says otherwise, about an hour
 * each, only the start time is chosen.
 * A request arrives as a `meetreq` RECORD in his own
 * store, appended server-side by the anonymous endpoint, so it reaches every
 * device through ordinary sync with no new plumbing.
 *
 * The SLOT arithmetic (which hours are open) lives on the SERVER, not here —
 * a deliberate exception to "behavior lives in core": the public endpoint
 * must validate an anonymous create against the same rule, and a rule the
 * server cannot run is a rule the server cannot enforce. server/lib/app.php
 * carries it, server/tools/test.php pins it. What belongs to the CLIENT is
 * here: what accepting a request builds, and what the list shows.
 */
import type { AnyRec, Event, MeetAvail, Rec, RequestBusy } from './types';
import { pageView, prefsOf, prefsPut, type Shared } from './manage';
import { timePlus } from './parse';

// The requestable hours themselves live in app.php's meetreq_window() — per
// weekday, and only the server can enforce them against an anonymous create.
// Nothing client-side needs the numbers: the page draws whatever slot list
// the server answers with.

/**
 * Accepting a request puts a ONE-HOUR event on the calendar ("if i accept it
 * goes on my calendar as a 1 hour event") — named for the requester, on the
 * requested day and start time.
 */
export function meetreqEvent(
  req: { name: string; date: string; time: string },
  calendarId: string,
  ord: string,
): Event {
  return {
    text: `Meeting: ${req.name}`,
    date: req.date,
    time: req.time,
    end: timePlus(req.time, 60),
    repeat: null,
    calendarId,
    ord,
  };
}

/** The Requests page's list: every live request, soonest first. */
export function pendingRequests(recs: AnyRec[]): Rec<'meetreq'>[] {
  return recs
    .filter((r): r is Rec<'meetreq'> => r.type === 'meetreq' && !r.deleted)
    .sort((a, b) => {
      const ak = `${a.payload.date} ${a.payload.time}`;
      const bk = `${b.payload.date} ${b.payload.time}`;
      return ak < bk ? -1 : ak > bk ? 1 : 0;
    });
}

// ------------------------------------------------------------ availability
//
// The owner, 2026-08-21: a calendar under the Requests menu, tap a day and its
// hours appear below — blue by the request page's own rules, red once he
// taps one, and red already where his calendar has something, "they aren't
// omitted in my view so i can override". "These settings are the final say
// on the request screen."
//
// So the whole model is one function, `slotOpen`: the rules answer, and an
// override outranks the answer. Everything else here is a way of writing an
// override down.
//
// The arithmetic is HERE and the enforcement is in app.php's
// meetreq_slots_for — the same split the window itself has lived under since
// this feature was built, and for the same reason: an anonymous create must
// be checked by the server against the rule the page drew, and a rule the
// server cannot run is a rule it cannot enforce. server/tools/test.php pins
// that side; meetavail.test.ts pins this one, and they are written to agree
// slot for slot.

/**
 * One record per day, so two devices editing the same day converge under LWW
 * instead of each minting a row nothing reconciles.
 *
 * Underscore, not a colon, and it is not a style choice: the server's
 * REC_ID_RE is `[A-Za-z0-9_-]{1,64}`. On the first run of this a colon was
 * dropped by sync silently, with ok:true and an empty `rejected` list; today
 * core refuses such a record before sending (`protocolFault`) and the server
 * rejects it as `bad_id`, but either way it never leaves the device.
 * `prefs_suite` names itself the same way for the same reason.
 */
export function meetAvailId(date: string): string {
  return `meetavail_${date}`;
}

/** The day's overrides, or an empty set. Tolerates a payload missing either
 *  list — a half-written record should read as "no override", not throw. */
export function meetAvailOf(recs: AnyRec[], date: string): MeetAvail {
  const rec = recs.find((r) => r.id === meetAvailId(date) && !r.deleted);
  const p = rec && rec.type === 'meetavail' ? rec.payload : null;
  return { date, off: [...(p?.off ?? [])], on: [...(p?.on ?? [])] };
}

/** Is this hour requestable? `busy` is what the rules say without him — a
 *  clash on his own calendar. The override is the final say. */
export function slotOpen(av: MeetAvail, time: string, busy: boolean): boolean {
  if (av.on.includes(time)) return true;
  if (av.off.includes(time)) return false;
  return !busy;
}

/**
 * The day's overrides after forcing one slot to `want`.
 *
 * An override that agrees with the rules is DROPPED rather than recorded,
 * which is the whole reason this is a diff: re-opening a slot he closed
 * leaves nothing behind, so if a clash later appears in that hour the slot
 * closes itself, exactly as it would have if he had never touched it.
 */
export function slotSet(av: MeetAvail, time: string, busy: boolean, want: boolean): MeetAvail {
  const off = av.off.filter((t) => t !== time);
  const on = av.on.filter((t) => t !== time);
  if (want !== !busy) (want ? on : off).push(time);
  return { date: av.date, off: off.sort(), on: on.sort() };
}

export function slotToggle(av: MeetAvail, time: string, busy: boolean): MeetAvail {
  return slotSet(av, time, busy, !slotOpen(av, time, busy));
}

/**
 * Is the day requestable AT ALL? — what the All button reads, and what
 * colours it.
 *
 * ANY, not every, and the difference is the whole behaviour of the button:
 * a normal day is part open and part not, so "every" would make the first
 * press on almost any day turn everything ON, which is the opposite of what
 * a hand reaching for All is usually reaching for. Any-open means the press
 * always clears the day first, and a second press offers all of it.
 */
export function dayAnyOpen(av: MeetAvail, slots: { time: string; busy: boolean }[]): boolean {
  return slots.some((s) => slotOpen(av, s.time, s.busy));
}

/**
 * All: every slot to one state — closed if anything is open, open otherwise.
 *
 * Two states, because "disable/enable all requests for that day" names two.
 * Note what the second press does: enable-all means ALL, so an hour with a
 * clash comes back open rather than back to default. There is no third
 * press that means "forget I said anything" — that is per-slot work, and a
 * button that cycled through three states would be a button nobody could
 * predict from looking at it.
 */
export function dayToggleAll(av: MeetAvail, slots: { time: string; busy: boolean }[]): MeetAvail {
  const want = !dayAnyOpen(av, slots);
  return slots.reduce((acc, s) => slotSet(acc, s.time, s.busy, want), av);
}

// ------------------------------------------------- which calendars close hours
//
// The owner, 2026-12-30: only the calendars he names close hours, not every
// one he has. The ticks live in the calendar prefs
// (`requestBusy`); app.php's meetreq_choice reads them and must agree with
// `busyChoice` here on what an absent or a dead choice means.

export type BusyKind = keyof RequestBusy;
/** The calendars there are to tick, in the rainbow menu's order. */
export type BusyCalendars = { mine: Rec<'calendar'>[]; shared: Rec<'calendar'>[]; subs: Rec<'calsub'>[] };

export function busyCalendars(recs: AnyRec[], shared?: Shared): BusyCalendars {
  const { mine, theirs, subs } = pageView<Rec<'calendar'>>(recs, 'calendar', shared);
  return { mine, shared: theirs, subs };
}

/**
 * The ticks in force. Nothing chosen yet means every calendar of mine and no
 * other, as it was before there was a choice; so does a choice none of whose
 * calendars is left, or deleting the one calendar he ticked would offer
 * strangers every hour he has. None ticked, on purpose, is none.
 */
export function busyChoice(recs: AnyRec[], shared?: Shared): RequestBusy {
  const there = busyCalendars(recs, shared);
  const said = prefsOf(recs, 'calendar').requestBusy;
  const all: RequestBusy = { mine: there.mine.map((c) => c.id), shared: [], subs: [] };
  if (!said) return all;
  const live = (kind: BusyKind) => (said[kind] ?? []).filter((id) => there[kind].some((c) => c.id === id));
  // Until the partner's list has come, theirs is not known to be gone.
  const now: RequestBusy = { mine: live('mine'), shared: shared && !shared.pulled ? [...(said.shared ?? [])] : live('shared'), subs: live('subs') };
  const count = (c: Partial<RequestBusy>) => (c.mine?.length ?? 0) + (c.shared?.length ?? 0) + (c.subs?.length ?? 0);
  return count(now) === 0 && count(said) > 0 ? all : now;
}

/** One calendar ticked or unticked. */
export function busyToggle(recs: AnyRec[], kind: BusyKind, id: string, shared?: Shared): Rec<'pref'> {
  const now = busyChoice(recs, shared);
  const next = now[kind].includes(id) ? now[kind].filter((x) => x !== id) : [...now[kind], id];
  return prefsPut(recs, 'calendar', { requestBusy: { ...now, [kind]: next } });
}

/**
 * Where an accepted request lands: the default calendar, unless that one is
 * not ticked and another of mine is. An accepted meeting that closed no hour
 * would be offered to the next stranger.
 */
export function acceptCalendarId(recs: AnyRec[]): string | null {
  const { mine } = busyCalendars(recs);
  const usual = prefsOf(recs, 'calendar').defaultCalendarId ?? mine[0]?.id ?? null;
  const ticked = busyChoice(recs).mine;
  return ticked.length === 0 || (usual !== null && ticked.includes(usual)) ? usual : mine.find((c) => ticked.includes(c.id))!.id;
}

/**
 * The badge number: live requests nobody has answered yet ('new'; a 'proposed'
 * one is waiting on the requester, not on the owner). chrome.tsx wears it on the
 * account button and on the Requests row, on web and native alike, computed from
 * the records the sync already brought down (no extra request).
 */
export function meetreqBadgeCount(recs: AnyRec[]): number {
  return pendingRequests(recs).filter((r) => (r.payload.status ?? 'new') === 'new').length;
}
