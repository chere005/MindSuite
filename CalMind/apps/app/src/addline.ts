/**
 * Filing a typed line — the ONE place a line like "Dentist 8/3 2pm" becomes an
 * event, a reminder or a note. The Add tab (phone) and the wide layout's
 * quick-add field both call it, so the parse order, the manual-beats-parsed
 * rule, the double-tap guard and the shared-store routing cannot drift apart.
 * (Moved out of screens/Add.tsx unchanged.)
 */
import { useEffect, useMemo, useRef } from 'react';
import {
  byRecOrd,
  defaultFor,
  newId,
  nowStr,
  normalizeEndDate,
  eventSeries,
  keepEnd,
  ordBetween,
  parseClockField,
  parseWhenFromText,
  showAgain,
  storedDefault,
  todayStr,
  whenWords,
  type Rec,
  type Repeat,
} from '@calmind/core';
import { useStore } from './store';
import { useClock24 } from './useClock24';
import { openManage, useDefaultPicks } from './components/managestore';

export type AddKind = 'reminder' | 'event' | 'note';

export type AddLineInput = {
  kind: AddKind;
  text: string;
  /** A chosen calendar or section id; null = the app's default. */
  destId?: string | null;
  datePicked?: string | null;
  endDatePicked?: string | null;
  timeField?: string;
  endField?: string;
  repeat?: Repeat | null;
  /** The day the add was launched FROM — an incumbent a typed date outranks. */
  date0?: string | null;
};

/** `err` is '' when the add was swallowed by the double-tap guard. */
export type AddLineResult = { ok: true; noteId: string | null } | { ok: false; err: string };

/**
 * Why a line cannot be filed when there is no calendar or list to put it in: still loading only before the first
 * sync has answered; after it the account really has none, and "loading" would be said forever.
 */
export function noDestinationMessage(kind: AddKind, hydrated: boolean): string {
  const what = kind === 'event' ? 'calendar' : kind === 'note' ? 'folder' : 'list';
  if (!hydrated) return `Your ${what}s are still loading. Try again in a moment.`;
  return `There is no ${what} to file this into. Add one first.`;
}

/** For a destination list: the default wears its gold word. */
export const withDefault = (defaultId: string | null) => <O extends { id: string }>(o: O): O & { tag?: string } =>
  (o.id === defaultId ? { ...o, tag: 'Default' } : o);

/** The list's current row: the one picked for this line while it is still there, else where the line would go. */
export const chosenIn = (options: { id: string }[], picked: string | null, defaultId: string | null): string | null =>
  (options.find((o) => o.id === picked) ?? options.find((o) => o.id === defaultId) ?? options[0])?.id ?? null;

/** And its last row: the manage window at this kind's column, or a note's folder manager. `from` is the list's test id. */
export const changeDefault = (kind: AddKind, from: string) => ({
  label: 'Change the default…',
  testID: `${from}-default`,
  onPress: () => openManage(kind === 'event' ? 'calendars' : kind === 'note' ? 'notes' : 'reminders', from),
});

/** A destination picked for one line is a one-off: `drop` lets it go when a default is chosen for that kind, here or on another device. */
export function useDefaultChosen(drop: (kind: AddKind) => void) {
  const { recs } = useStore();
  const event = `${storedDefault(recs, 'event')} ${useDefaultPicks('event')}`;
  const reminder = `${storedDefault(recs, 'reminder')} ${useDefaultPicks('reminder')}`;
  const note = storedDefault(recs, 'note');
  useEffect(() => drop('event'), [event]);
  useEffect(() => drop('reminder'), [reminder]);
  useEffect(() => drop('note'), [note]);
}

export function useAddLine(kind: AddKind) {
  const { hydrated, recs, mutate, shared, sharedRecs, sharedPut, sharedPartner, sharedPartnerLabel } = useStore();
  const clock24 = useClock24();
  const lastFiled = useRef<{ text: string; at: number } | null>(null);

  /**
   * Mine, then the partner's shared containers, each of theirs labelled
   * @partner — the same menu ItemModal draws, for the same reason (the owner,
   * 2026-09-15: "allow users to… add events/reminders/notes to shared
   * events/reminders/notes"). Picking one of theirs sends the add through
   * sharedPut into THEIR store; `sharedIds` is how the save knows.
   */
  const { sectionChoices, calendars, sharedIds } = useMemo(() => {
    const app = kind === 'note' ? 'notes' : 'reminders';
    const choicesOf = (pool: typeof recs, prefix: string) => {
      const folders = pool.filter((r): r is Rec<'folder'> => r.type === 'folder').sort(byRecOrd);
      const sections = pool.filter((r): r is Rec<'section'> => r.type === 'section').sort(byRecOrd);
      return {
        sectionChoices: folders
          .filter((f) => (f.payload.app ?? 'reminders') === app)
          .flatMap((f) => sections.filter((x) => x.payload.folderId === f.id).map((x) => ({ sec: x, label: `${prefix}${f.payload.name} · ${x.payload.name}`, color: f.payload.color }))),
        calendars: pool.filter((r): r is Rec<'calendar'> => r.type === 'calendar').sort(byRecOrd)
          .map((c) => ({ cal: c, label: `${prefix}${c.payload.name}` })),
      };
    };
    const mine = choicesOf(recs, '');
    const theirs = sharedPartner ? choicesOf(sharedRecs, `@${sharedPartnerLabel ?? sharedPartner} · `) : { sectionChoices: [], calendars: [] };
    return {
      sectionChoices: [...mine.sectionChoices, ...theirs.sectionChoices],
      calendars: [...mine.calendars, ...theirs.calendars],
      sharedIds: new Set([...theirs.calendars.map((c) => c.cal.id), ...theirs.sectionChoices.map((c) => c.sec.id)]),
    };
  }, [recs, sharedRecs, sharedPartner, sharedPartnerLabel, kind]);

  // Where a line goes with nothing chosen, which is also what Quick Add and the manage window show as the default.
  const defaultId = useMemo(() => defaultFor(recs, kind), [recs, kind]);

  const file = (input: AddLineInput): AddLineResult => {
    const { kind, destId = null, datePicked = null, endDatePicked = null, timeField = '', endField = '', repeat = null, date0 = null } = input;
    const today = todayStr();
    const raw = input.text.trim();
    if (!raw) return { ok: false, err: 'type the line first' };
    // Nowhere to file it yet: the starter calendar and lists are made only once the first sync has answered (store.tsx,
    // hydratedRef). Filing before that threw on the missing container inside the Enter handler, so the line stayed and
    // nothing said why (2 Enters in 12 on a loaded PC); and it ran after the duplicate guard below, which then swallowed
    // the retry. Say so, before the guard, and keep the line.
    if (kind === 'event' ? calendars.length === 0 : sectionChoices.length === 0) {
      return { ok: false, err: noDestinationMessage(kind, hydrated) };
    }
    // A deliberate guard, because the accidental one is a race. Nothing here
    // stopped a second press except the screen navigating away and the field
    // clearing, and both of those happen a render later — so two taps inside
    // one frame filed the line twice. Adding the same words twice within a
    // second and a half is a thumb, not an intention; wait, or change a
    // character, and it files again.
    const now = Date.now();
    if (lastFiled.current && lastFiled.current.text === raw && now - lastFiled.current.at < 1500) {
      return { ok: false, err: '' };
    }
    lastFiled.current = { text: raw, at: now };
    const fd = datePicked;
    const ft = parseClockField(timeField);
    // Manual-beats-parsed (the owner, 2026-08-18): a category the fields settled
    // is not lifted from the line — the token stays, unused.
    const [clean, pd, pt, pe, pEndDate] = parseWhenFromText(raw, today, nowStr(), { date: fd === null, time: ft === null });
    // The launch day (date0) is an INCUMBENT, ranked as ItemModal ranks its
    // own: an explicit typed token beats it, but a bare "2pm" only IMPLIES a
    // day and that implication is a fallback, not an instruction — it must
    // not drag an add made from Aug 25 back to today. The time-less parse
    // cannot imply, so its date is the explicit token alone.
    const [, pdExplicit] = parseWhenFromText(raw, today, nowStr(), { date: fd === null, time: false });
    const date = fd ?? pdExplicit ?? date0 ?? pd;
    const time = ft ?? pt;
    // Only an event SHOWS an end, and only after a start (the owner, 2026-08-18); a
    // reminder keeps it unseen (core's keepEnd) and a note gets it in words. The
    // end-time field is always in view now (no +End reveal), so an empty field
    // means no end; a typed RANGE ("lunch 12-1pm") still fills it via pe, and
    // an end put in BY HAND wins, like every other manual-beats-parsed pair.
    const fe = parseClockField(endField);
    const end = time !== null ? fe ?? pe : null;
    // The end DAY, kept only when it is after the start day —
    // core drops an equal-or-earlier one back to same-day. A day picked by
    // hand outranks one written in the line ("conference mon-wed"), the same
    // order every other pair here follows.
    const endDate = normalizeEndDate(date ?? today, endDatePicked ?? pEndDate);
    const title = clean || raw;
    let createdNoteId: string | null = null;
    // The record is built once and handed to the store it belongs to — mine
    // through the engine, the partner's through sharedPut when the chosen
    // container is one of theirs. Un-hiding the destination is a preference
    // of MINE, so it happens only on my side.
    let out: Rec<'event'> | Rec<'reminder'> | Rec<'note'>;
    let toShared = false;
    if (kind === 'event') {
      const cal =
        calendars.find((c) => c.cal.id === destId)?.cal ??
        calendars.find((c) => c.cal.id === defaultId)?.cal ??
        calendars[0]!.cal;
      toShared = sharedIds.has(cal.id);
      // Never an event that overlaps its own next occurrence: core reads that
      // end day as the series' until, and so does the filing.
      const shape = eventSeries({ date: date ?? today, endDate, repeat });
      out = { id: newId(), type: 'event', updated: 0, payload: { text: title, date: date ?? today, time, end, endDate: shape.endDate, repeat: shape.repeat, calendarId: cal.id, ord: ordBetween(null, null) } };
      if (!toShared) {
        // Whatever you just added has to be visible afterwards.
        const widen = showAgain(recs, 'calendar', cal.id, shared);
        if (widen) mutate((e) => e.put(widen));
      }
    } else {
      const pick =
        sectionChoices.find((c) => c.sec.id === destId) ??
        sectionChoices.find((c) => c.sec.id === defaultId) ??
        sectionChoices[0]!;
      const { folderId } = pick.sec.payload;
      toShared = sharedIds.has(pick.sec.id);
      if (!toShared) {
        const widen = showAgain(recs, kind === 'reminder' ? 'reminders' : 'notes', folderId, shared);
        if (widen) mutate((e) => e.put(widen));
      }
      if (kind === 'reminder') {
        // `date ?? today`, matching what the event above has always done.
        // A reminder filed from here with no date landed undated, which puts
        // it in the all-view and on no day — the owner asked for today, which is
        // also the only day this button can mean.
        out = { id: newId(), type: 'reminder', updated: 0, payload: keepEnd({ text: title, due: date ?? today, time, done: false, repeat, folderId, sectionId: pick.sec.id, indent: 0, ord: ordBetween(null, null) }, end, endDate) };
      } else {
        const noteId = newId();
        out = { id: noteId, type: 'note', updated: 0, payload: { title, body: whenWords({ date, time, end, endDate, repeat }, clock24), date, folderId, sectionId: pick.sec.id, ord: ordBetween(null, null) } };
        // A note of MINE opens in the editor; one filed into the partner's
        // folder stays where it landed — the editor is for my store.
        if (!toShared) createdNoteId = noteId;
      }
    }
    if (toShared) void sharedPut(out);
    else mutate((e) => e.put(out));
    return { ok: true, noteId: createdNoteId };
  };

  return { calendars, sectionChoices, sharedIds, defaultId, file };
}
