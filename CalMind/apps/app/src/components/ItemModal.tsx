/**
 * The add/edit window — the suite's Calendar modal brought over: text, a kind
 * row (create only), a date row, +Time and +Repeat reveals with a × to fold
 * them away, a "Goes in" picker (calendar for an event, folder→section for a
 * reminder or note), and Delete (two-press) / Cancel / Save. An explicit date
 * or time field wins the VALUE, but a parsed token always leaves the title —
 * it was an instruction, not part of the name.
 */
import { RING, ringPad } from '../ring';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../Typography';
import {
  byRecOrd,
  REPEAT_UNITS,
  showAgain,
  convertEventToReminder,
  convertReminderToEvent,
  convertToNote,
  newId,
  ordBetween,
  parseClockField,
  nowStr,
  parseWhenFromText,
  prefsOf,
  normalizeEndDate,
  eventSeries,
  carryEnd,
  carrySpan,
  keepEnd,
  kindChangeNote,
  reminderEnd,
  sameRecord,
  sharedEdit,
  whenWords,
  timeLabel,
  timePlus,
  type AnyRec,
  type Rec,
  type Repeat,
} from '@calmind/core';
import { useStore } from '../store';
import { useClock24 } from '../useClock24';
import { themed, T } from '../theme';
import { CircleBtn, DayPickBtn, DeletePill, Field, Pill, Scroll } from '../ui';
import { useToday } from '../today';
import { DayPick } from './DayPick';
import { Dropdown } from './Dropdown';

/** The End field's hint: the set end, else an hour after the start, else an example. */
function endPlaceholder(end: string | null | undefined, start: string | null | undefined, clock24: boolean): string {
  if (end) return timeLabel(end, clock24);
  if (start) return timeLabel(timePlus(start, 60), clock24);
  return '3:30pm';
}

export type ItemKind = 'event' | 'reminder' | 'note';
type ItemRec = Rec<'event'> | Rec<'reminder'> | Rec<'note'>;

export type ItemEditorProps = {
  mode: 'create' | 'edit';
  kind: ItemKind;
  rec?: ItemRec;
  date?: string;
  /** Pre-filled line for create mode — a tapped recipe ingredient or step
   *  arriving as a reminder-to-be (the owner, 2026-08-18). */
  text0?: string;
  /**
   * Where a NEW item starts out filed — a section or calendar id, mine or
   * the partner's. The + on a partner's shared section passes that section,
   * so "add to what I am looking at" needs no picking. Ignored in edit mode.
   */
  dest0?: string | null;
  onClose: () => void;
  onSaved?: (id: string, kind: ItemKind) => void;
  /**
   * Unsaved form values, held by whoever owns the editor's window so they
   * survive the window changing shape (the phone's modal ⇄ the wide layout's
   * detail pane) when the browser is resized across 900 px.
   */
  draft?: DraftRef;
};

export type ItemDraft = {
  kind: ItemKind; text: string; date: string | null; time: string | null; timeField: string;
  dateTouched: boolean; timeTouched: boolean; showTime: boolean; end: string | null; endField: string;
  showEnd: boolean; endDate: string | null; repeat: Repeat | null; showRepeat: boolean; dest: string | null; shared: boolean;
};
export type DraftRef = { current: ItemDraft | null };

/** The phone's edit window: the form below, in a centred card over a dimmed page. */
export function ItemModal(props: ItemEditorProps) {
  return (
    <Modal transparent animationType="fade" onRequestClose={props.onClose}>
      <Pressable style={s.backdrop} onPress={props.onClose}>
        <Pressable style={s.card} onPress={() => {}}>
          <ItemEditor {...props} />
        </Pressable>
      </Pressable>
    </Modal>
  );
}

/**
 * The form itself — fields, reveals, Goes in / Calendar, Delete / Cancel /
 * Save — with no window around it. The phone's ItemModal wraps it in a Modal;
 * the wide layout's detail pane renders it inline (`inline`), so both screens
 * are the same fields with the same validation.
 */
export function ItemEditor({
  mode,
  kind: kind0,
  rec,
  date: date0,
  text0,
  dest0,
  onClose,
  onSaved,
  inline = false,
  onContent,
  draft,
}: ItemEditorProps & {
  /** In the wide layout's detail pane rather than the phone's window. */
  inline?: boolean;
  /** The form's own height, however short its pane cuts it. */
  onContent?: (h: number) => void;
}) {
  const { recs, mutate, shared, sharedRecs, sharedPut, sharedPartner, sharedPartnerLabel } = useStore();
  const clock24 = useClock24();
  const today = useToday();
  const d0 = draft?.current ?? null;
  const [kind, setKind] = useState<ItemKind>(d0?.kind ?? kind0);
  const lastFiled = useRef<{ text: string; at: number } | null>(null);

  const init = useMemo(() => {
    if (mode === 'edit' && rec) {
      const p = rec.payload as { text?: string; title?: string; due?: string | null; date?: string | null; time?: string | null; end?: string | null; endDate?: string | null; repeat?: Repeat | null };
      return {
        text: p.text ?? p.title ?? '',
        date: (rec.type === 'reminder' ? p.due : p.date) ?? null,
        time: p.time ?? null,
        // A reminder may be keeping an event's end (core's keepEnd). It is not shown on one, only carried by this form,
        // so it is there when the kind is switched back.
        // An event opens in the shape it is READ in (core's eventSeries): an
        // end day as far out as the repeat's step was meant as the day the
        // series ends, so it shows — and saves — as the repeat's "until".
        ...(rec.type === 'event'
          ? { end: p.end ?? null, ...eventSeries({ date: p.date ?? '', endDate: p.endDate ?? null, repeat: p.repeat ?? null }) }
          : { ...(rec.type === 'reminder' ? reminderEnd(rec.payload, rec.payload.due ?? today) : { end: null, endDate: null }), repeat: p.repeat ?? null }),
        dest: rec.type === 'event' ? (rec.payload as Rec<'event'>['payload']).calendarId : (rec.payload as Rec<'reminder'>['payload']).sectionId,
      };
    }
    return { text: text0 ?? '', date: date0 ?? null, time: null, end: null, endDate: null, repeat: null, dest: dest0 ?? null };
  }, [mode, rec, date0, text0, dest0, today]);

  /**
   * THE PARTNER'S, not mine — and every write below follows this one bit.
   *
   * The owner, 2026-09-15: "allow users to modify and add events/reminders/notes to
   * shared events/reminders/notes." A record that is in the partner's shared
   * pull and not in my store is theirs: it saves and deletes through
   * sharedPut (the server checks it stays inside what they share), its kind
   * cannot be converted (a conversion is a new record and a tombstone across
   * two stores), and it moves only among THEIR containers — moving it into
   * mine would be a copy and a delete, not a move.
   */
  // Settled when the form opens: a record deleted under it is in neither list, and still theirs.
  const [sharedRec] = useState(d0?.shared ?? (mode === 'edit' && !!rec && !recs.some((r) => r.id === rec.id) && sharedRecs.some((r) => r.id === rec.id)));

  const [text, setText] = useState(d0?.text ?? init.text);
  const [date, setDate] = useState<string | null>(d0 ? d0.date : init.date);
  // One picker, told which day it edits — the start date or an event's end
  // day (below) — so a multi-day span can be built here as on the Add screen.
  const [pick, setPick] = useState<'date' | 'endDate' | 'until' | null>(null);
  const [time, setTime] = useState<string | null>(d0 ? d0.time : init.time);
  const [timeField, setTimeField] = useState(d0?.timeField ?? '');
  // Manual-beats-parsed (the owner, 2026-08-18): what the hand chose IN THIS
  // SHEET outranks anything typed into the line, and a token that lost
  // stays in the text — it was not used. Defaults and incumbents rank
  // below both, so "typing a date overrides a default selected date".
  const [dateTouched, setDateTouched] = useState(d0?.dateTouched ?? false);
  const [timeTouched, setTimeTouched] = useState(d0?.timeTouched ?? false);
  const [showTime, setShowTime] = useState(d0 ? d0.showTime : init.time !== null);
  const [end, setEnd] = useState<string | null>(d0 ? d0.end : init.end);
  const [endField, setEndField] = useState(d0?.endField ?? '');
  const [showEnd, setShowEnd] = useState(d0 ? d0.showEnd : init.end !== null);
  // The end DAY of a span (events only) — null = ends the same day.
  const [endDate, setEndDate] = useState<string | null>(d0 ? d0.endDate : init.endDate);
  const [repeat, setRepeat] = useState<Repeat | null>(d0 ? d0.repeat : init.repeat);
  const [showRepeat, setShowRepeat] = useState(d0 ? d0.showRepeat : init.repeat !== null);
  const [dest, setDest] = useState<string | null>(d0 ? d0.dest : init.dest);
  if (draft) draft.current = { kind, text, date, time, timeField, dateTouched, timeTouched, showTime, end, endField, showEnd, endDate, repeat, showRepeat, dest, shared: sharedRec };
  const [err, setErr] = useState('');
  /** Does the form hold anything the record does not? A new item counts once it has words: without them it cannot be saved. */
  const changed = (mode === 'edit' || text.trim() !== '') && (
    kind !== (mode === 'edit' && rec ? rec.type : kind0) || text !== init.text || date !== init.date || endDate !== init.endDate
    || timeField.trim() !== '' || endField.trim() !== '' || showTime !== (init.time !== null) || showEnd !== (init.end !== null)
    || showRepeat !== (init.repeat !== null) || JSON.stringify(repeat) !== JSON.stringify(init.repeat) || (dest !== null && dest !== init.dest));
  // A reminder whose day has passed rides forward to today; the detail pane
  // says so, as the wireframe's header does.
  const carried = mode === 'edit' && rec?.type === 'reminder' && !rec.payload.done && rec.payload.due && rec.payload.due < today
    ? new Date(`${rec.payload.due}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    : null;

  /**
   * What each picker NAMES (the owner, 2026-09-19: "the start/end date should
   * always appear").
   *
   * An event always files on a day, so its start picker always names one —
   * today, when nothing else has been chosen. A reminder or a note can truly
   * have no date, and there the bare circle IS what None looks like.
   *
   * An event with no later end day ends on the day it starts, so that is the
   * day the end picker names; it is never blank. Collapsing a span back is
   * DayPick's own Clear (core's normalizeEndDate drops an equal-or-earlier day
   * anyway), which is why this row no longer carries an End-day None pill —
   * the pill that used to make the two halves different shapes.
   *
   * The end is read through normalizeEndDate — the SAME call the save makes —
   * so the row can never show a span the save is about to drop. Moving the
   * start past the end used to leave "Oct 20 to Oct 16" sitting there and then
   * quietly file a single day.
   */
  const startDay = kind === 'event' ? date ?? today : date;
  const endDay = (startDay ? normalizeEndDate(startDay, endDate) : null) ?? startDay;

  /**
   * The destinations: mine, then the partner's shared ones.
   *
   * The partner's are back in the menu. They were taken out on the owner's word
   * (2026-08-20: "adding events or reminders shouldn't show shared lists in
   * the dropdown") and are put back on his later word (2026-09-15: "allow
   * users to modify and add events/reminders/notes to shared
   * events/reminders/notes") — the menu is the one place an item's home is
   * chosen, so it is where adding to theirs has to be possible. They sit
   * AFTER mine and every label leads with @partner, so whose list a row is
   * about to land in is never a guess. For a record that is already theirs
   * only their containers are offered (see sharedRec).
   */
  const { calendars, sectionChoices, sharedIds } = useMemo(() => {
    const app = kind === 'note' ? 'notes' : 'reminders';
    const choicesOf = (pool: typeof recs, prefix: string) => {
      const folders = pool.filter((r): r is Rec<'folder'> => r.type === 'folder').sort(byRecOrd);
      const sections = pool.filter((r): r is Rec<'section'> => r.type === 'section').sort(byRecOrd);
      return {
        calendars: pool.filter((r): r is Rec<'calendar'> => r.type === 'calendar').sort(byRecOrd)
          .map((c) => ({ cal: c, label: `${prefix}${c.payload.name}` })),
        sectionChoices: folders
          .filter((f) => (f.payload.app ?? 'reminders') === app)
          .flatMap((f) => sections.filter((x) => x.payload.folderId === f.id).map((x) => ({ sec: x, label: `${prefix}${f.payload.name} · ${x.payload.name}`, color: f.payload.color }))),
      };
    };
    const mine = sharedRec ? { calendars: [], sectionChoices: [] } : choicesOf(recs, '');
    const theirs = sharedPartner ? choicesOf(sharedRecs, `@${sharedPartnerLabel ?? sharedPartner} · `) : { calendars: [], sectionChoices: [] };
    return {
      calendars: [...mine.calendars, ...theirs.calendars],
      sectionChoices: [...mine.sectionChoices, ...theirs.sectionChoices],
      sharedIds: new Set([...theirs.calendars.map((c) => c.cal.id), ...theirs.sectionChoices.map((c) => c.sec.id)]),
    };
  }, [recs, sharedRecs, sharedPartner, sharedPartnerLabel, sharedRec, kind]);

  // The record can go while this sheet is open — deleted on the phone while
  // the desktop still has it up, which the 30s pull brings in underneath.
  // `rec` is a SNAPSHOT taken when the sheet opened, so Save wrote it back
  // with a fresh `updated`, LWW beat the tombstone, and the deletion was
  // silently undone on every device. The note editor already answers this by
  // looking its record up on each render and falling back to the list; this
  // leaves the same way rather than resurrecting what someone deleted.
  // Unless something was changed in it: that is nowhere else, so it stays, says
  // the item is gone, and Save files it again.
  const gone =
    mode === 'edit' && !!rec && !recs.some((r) => r.id === rec.id) && !sharedRecs.some((r) => r.id === rec.id);
  useEffect(() => {
    if (gone && !changed) onClose();
  }, [gone, changed, onClose]);

  // MindSuite's window asks before it closes (Desktop/closing.cjs). Not beforeunload: a browser tab has its own rules.
  const changedRef = useRef(changed);
  changedRef.current = changed;
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    const ask = (ev: Event) => { if (changedRef.current) ev.preventDefault(); };
    window.addEventListener('mindunsaved', ask);
    return () => window.removeEventListener('mindunsaved', ask);
  }, []);

  /** The picked destination, falling back to the app default, then the first. */
  const resolvedDest = useMemo(() => {
    if (kind === 'event') {
      return (
        calendars.find((c) => c.cal.id === dest)?.cal ??
        calendars.find((c) => c.cal.id === prefsOf(recs, 'calendar').defaultCalendarId)?.cal ??
        calendars[0]?.cal
      );
    }
    const app = kind === 'note' ? ('notes' as const) : ('reminders' as const);
    return (
      sectionChoices.find((c) => c.sec.id === dest)?.sec ??
      sectionChoices.find((c) => c.sec.id === prefsOf(recs, app).defaultSectionId)?.sec ??
      sectionChoices[0]?.sec
    );
  }, [kind, dest, calendars, sectionChoices, recs]);
  /** Does the save land in the partner's store? Theirs to begin with, or filed into one of their containers. */
  const toShared = sharedRec || (!!resolvedDest && sharedIds.has(resolvedDest.id));

  /** What the form says right now, whatever the kind shows of it: the save files it, the line under the kinds reads it. */
  const read = () => {
    const raw = text.trim();
    // The date is PICKED now, never typed into a box (the owner, 2026-08-20) —
    // dateTouched is the whole story of "the hand chose in this sheet".
    // Typing a date still works where the typing hand already is: the line.
    const ft = parseClockField(timeField);
    const manualDate = dateTouched;
    const manualTime = timeTouched || ft !== null;
    // A category the hand settled is not lifted: the token stays in the
    // title, unused. A category left to the line is lifted and wins over
    // the incumbent — which is what makes editing parse like adding.
    // …but only a line the hand RETYPED. Re-reading a stored title on every
    // save lifted tokens the item had deliberately kept: "Flight 2pm" filed
    // with the Time field at 3pm moved to 2pm the next time anything else
    // (its calendar, its repeat) was edited, and an escaped "\2pm" — stored
    // as plain "2pm" — was lifted on the second edit.
    // A note that is already written has nowhere to put a time, so its title keeps one typed into it.
    const retyped = mode !== 'edit' || raw !== init.text.trim();
    const liftTime = retyped && !manualTime && !(mode === 'edit' && rec?.type === 'note');
    const [clean, pd, pt, pe, pEndDate] = parseWhenFromText(raw, today, nowStr(), { date: retyped && !manualDate, time: liftTime });
    // …but only an EXPLICIT date token outranks the sheet's own date. A bare
    // "2pm" IMPLIES a day (today, or tomorrow once 2pm has gone) and that
    // implication is a fallback, not an instruction — letting it beat the
    // selected day sent a day-panel event to tomorrow. The time-less parse
    // cannot imply, so its date is the explicit token alone.
    const [, pdExplicit] = parseWhenFromText(raw, today, nowStr(), { date: retyped && !manualDate, time: false });
    const finalDate = manualDate ? date : pdExplicit ?? date ?? pd;
    const finalTime = manualTime ? (showTime ? ft ?? time : null) : pt ?? (showTime ? time : null);
    // An end only means something after a start; an empty field keeps the
    // presumed one (+1 hour, set when the row was revealed).
    // A typed range carries its end, as on the Add screen; only an end typed
    // into its own field outranks it.
    // Moving the start carries an untouched end along (core's carryEnd), and
    // an End revealed before any start existed presumes the hour after it —
    // the placeholder it showed — rather than saving no end at all.
    const fe = showEnd ? parseClockField(endField) : null;
    const heldEnd = showEnd ? (end === init.end && init.time && finalTime !== null && finalTime !== init.time ? carryEnd(init.time, init.end, finalTime) : end) : null;
    const finalEnd = finalTime !== null ? fe ?? pe ?? heldEnd ?? (showEnd ? timePlus(finalTime, 60) : null) : null;
    // The end DAY, kept only when it is after the start day. A span the hand
    // set outranks one written in the line ("conference mon-wed"), as every
    // other pair in this sheet does.
    // A start day moved by the line (the picker carries it as it picks)
    // takes an untouched span along — core's carrySpan.
    const start = finalDate ?? (kind === 'event' ? today : init.date ?? today);
    const spanEnd = endDate !== init.endDate ? endDate
      : pEndDate ?? (mode === 'edit' && init.date && finalDate && finalDate !== init.date ? carrySpan(init.date, init.endDate, finalDate) : endDate);
    return {
      text: clean || raw, date: finalDate, time: finalTime, end: finalEnd, endDate: normalizeEndDate(start, spanEnd), start,
      repeat: showRepeat ? repeat : null,
      // Was an end set here, by hand or in the line? A reminder's kept end is left exactly as stored until one is.
      endSet: mode === 'create' || !!pe || !!pEndDate || endField.trim() !== '' || end !== init.end || showEnd !== (init.end !== null) || endDate !== init.endDate,
    };
  };

  /** What this kind has no place for, said while Cancel is still there: core's words. */
  const told = (() => {
    if (sharedRec || (mode === 'edit' && kind === rec?.type)) return null;
    const f = read();
    const done = rec?.type === 'reminder' && recs.some((r) => r.id === rec.id && r.type === 'reminder' && r.payload.done);
    return kindChangeNote(kind, { ...f, date: kind === 'note' ? f.date : f.start, done }, clock24);
  })();

  const save = () => {
    const raw = text.trim();
    if (!raw) {
      setErr('it needs a name');
      return;
    }
    // Creating mints a fresh id every call, so two taps inside one frame make
    // two items. The Add tab had exactly this shape and the race was seen for
    // real there; here the browser harness cannot force it, because the second
    // click finds the modal already gone. The evidence is the sibling path,
    // and the guard is the same: the same words twice inside a second and a
    // half is a thumb. EDIT is left alone — it writes the same id, so saving
    // twice is simply saving.
    if (mode === 'create') {
      const now = Date.now();
      if (lastFiled.current && lastFiled.current.text === raw && now - lastFiled.current.at < 1500) return;
      lastFiled.current = { text: raw, at: now };
    }
    const f = read();
    const { text: title, date: finalDate, time: finalTime } = f;
    // Never file a repeating event that overlaps its own next occurrence —
    // core reads that end day as the series' until, and so does the save.
    const { endDate: finalEndDate, repeat: finalRepeat } = kind === 'event' ? eventSeries({ date: f.start, endDate: f.endDate, repeat: f.repeat }) : f;
    if (!resolvedDest) {
      setErr('nowhere to put it');
      return;
    }
    // WHAT THE FORM CHANGED, onto what the record is NOW. `rec` is the copy
    // taken when this form opened; the list beside the wide layout's pane (or a
    // sync pull) may have ticked it, re-ordered it, indented it or rolled a
    // repeat's due date since. A field the hand left alone is therefore read
    // back from the live record, and done / indent / ord always are — saving
    // must never put an old copy over a newer edit.
    const live = mode === 'edit' && rec ? (sharedRec ? sharedRecs : recs).find((r) => r.id === rec.id && r.type === rec.type) : undefined;
    const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    const keep = <V,>(fin: V, ini: V, lv: V): V => (live && same(fin, ini) ? lv : fin);
    // The live record with what THIS form changes put back to how the form opened: where another device changed the same
    // field since, the save sees a clash and keeps the other version beside this one (SyncEngine.edit).
    const began = (made: AnyRec, from: AnyRec): AnyRec => {
      const [mine, now, was] = [made, from, rec!].map((r) => r.payload as unknown as Record<string, unknown>) as [Record<string, unknown>, Record<string, unknown>, Record<string, unknown>];
      return { ...from, payload: Object.fromEntries(Object.keys({ ...now, ...mine }).map((k) => [k, (same(mine[k], now[k]) ? now : was)[k]])) } as unknown as AnyRec;
    };
    // A changed kind on an existing item is a conversion — core's rules:
    // one-way into notes, reminder⇄event, subtasks keep the reminder home.
    // Never for a partner's record: the kind pills are not drawn for one.
    if (mode === 'edit' && rec && kind !== rec.type && !sharedRec) {
      const freshId = newId();
      // Core converts a record, so it is handed the live one with the form's
      // fields on it: words, day or time changed here before the kind was
      // would otherwise be lost, and core could not say or keep the end this
      // form shows. Only the new record sees them; the old one goes as it was.
      const base: AnyRec = live ?? rec; // deleted under the form: what it held then
      let from = base;
      if (base.type === 'event') {
        const lp = base.payload, was = eventSeries(lp);
        from = {
          ...base,
          payload: {
            ...lp, text: keep(title, init.text, lp.text), date: finalDate ? keep(finalDate, init.date ?? finalDate, lp.date) : lp.date,
            time: keep(finalTime, init.time, lp.time), end: keep(f.end, init.end, lp.end ?? null),
            endDate: kind === 'note' && !finalDate ? null : keep(f.endDate, init.endDate, was.endDate),
            repeat: keep(f.repeat, init.repeat, was.repeat),
          },
        };
      } else if (base.type === 'reminder') {
        const lp = base.payload;
        const p = {
          ...lp, text: keep(title, init.text, lp.text), due: keep(finalDate, init.date, lp.due) ?? (kind === 'event' ? today : null),
          time: keep(finalTime, init.time, lp.time), repeat: keep(f.repeat, init.repeat, lp.repeat),
        };
        from = { ...base, payload: f.endSet ? keepEnd(p, f.end, f.endDate) : p };
      }
      const held = [...recs.filter((r) => r.id !== rec.id), from];
      const res =
        kind === 'note'
          ? convertToNote(held, rec.id, (resolvedDest as Rec<'section'>).id, freshId)
          : kind === 'event'
            ? convertReminderToEvent(held, rec.id, (resolvedDest as Rec<'calendar'>).id, today, freshId)
            : convertEventToReminder(held, rec.id, (resolvedDest as Rec<'section'>).id, freshId);
      if ('error' in res) {
        setErr(res.error);
        return;
      }
      const put = res.put.map((r): AnyRec => {
        if (r.id === rec.id && live) return { ...r, payload: live.payload } as AnyRec;
        if (r.id !== freshId) return r;
        // No date, chosen here: an event always has one, so core could not know.
        if (!finalDate && r.type === 'note') return { ...r, payload: { ...r.payload, date: null } };
        if (!finalDate && r.type === 'reminder') return { ...r, payload: { ...r.payload, due: null } };
        // Never one that overlaps its own next occurrence, as below.
        if (r.type === 'event') return { ...r, payload: { ...r.payload, ...eventSeries(r.payload) } };
        return r;
      });
      mutate((e) => {
        if (live) {
          const seen = began(from, live);
          if (!sameRecord(seen, live)) e.edit(from, seen);
        }
        put.forEach((r) => e.put(r));
      });
      onSaved?.(freshId, kind);
      onClose();
      return;
    }
    const id = mode === 'edit' && rec ? rec.id : newId();
    // Un-hiding the destination is a preference of MINE; a partner's list
    // has no show/hide box of that kind here.
    if (mode === 'create' && resolvedDest && !toShared) {
      const app = kind === 'event' ? ('calendar' as const) : kind === 'note' ? ('notes' as const) : ('reminders' as const);
      const container = kind === 'event' ? resolvedDest.id : (resolvedDest as Rec<'section'>).payload.folderId;
      const widen = showAgain(recs, app, container, shared);
      if (widen) mutate((e) => e.put(widen));
    }
    // ONE record, built once, then handed to whichever store it belongs to:
    // mine through the engine, the partner's through sharedPut (which stamps
    // it and reconciles). Building it twice for two sinks is how the two
    // would drift.
    let out: ItemRec;
    if (kind === 'event') {
      const lp = live?.type === 'event' ? live.payload : null;
      const payload: Rec<'event'>['payload'] = {
        ...lp, // a field this form does not know stays
        text: lp ? keep(title, init.text, lp.text) : title,
        date: lp ? keep(finalDate ?? today, init.date ?? today, lp.date) : finalDate ?? today,
        time: lp ? keep(finalTime, init.time, lp.time ?? null) : finalTime,
        end: lp ? keep(f.end, init.end, lp.end ?? null) : f.end,
        // The live record read in its meant shape too, so saving an old
        // overlapping event untouched writes the repaired one.
        endDate: lp ? keep(finalEndDate, init.endDate, eventSeries(lp).endDate) : finalEndDate,
        repeat: lp ? keep(finalRepeat, init.repeat, eventSeries(lp).repeat) : finalRepeat,
        calendarId: lp ? keep<string>(resolvedDest.id, init.dest as string, lp.calendarId) : resolvedDest.id,
        ord: lp ? lp.ord : mode === 'edit' && rec ? (rec.payload as { ord: string }).ord : ordBetween(null, null),
      };
      out = { id, type: 'event', updated: 0, payload };
    } else {
      const sec = resolvedDest as Rec<'section'>;
      if (kind === 'reminder') {
        const lp = live?.type === 'reminder' ? live.payload : null;
        const prev = lp ?? (mode === 'edit' && rec?.type === 'reminder' ? rec.payload : null);
        const homeKept = !!lp && same(sec.id, init.dest);
        const payload: Rec<'reminder'>['payload'] = {
          ...prev, // a kept end, and any field this form does not know
          text: lp ? keep(title, init.text, lp.text) : title,
          due: lp ? keep(finalDate, init.date, lp.due) : finalDate,
          time: lp ? keep(finalTime, init.time, lp.time ?? null) : finalTime,
          done: prev?.done ?? false,
          repeat: lp ? keep(finalRepeat, init.repeat, lp.repeat ?? null) : finalRepeat,
          folderId: homeKept ? lp!.folderId : sec.payload.folderId,
          sectionId: homeKept ? lp!.sectionId : sec.id,
          indent: prev?.indent ?? 0, ord: prev?.ord ?? ordBetween(null, null),
        };
        out = { id, type: 'reminder', updated: 0, payload: f.endSet ? keepEnd(payload, f.end, f.endDate) : payload };
      } else {
        const lp = live?.type === 'note' ? live.payload : null;
        const prev = lp ?? (mode === 'edit' && rec?.type === 'note' ? rec.payload : null);
        const homeKept = !!lp && same(sec.id, init.dest);
        out = {
          id, type: 'note', updated: 0,
          payload: {
            ...prev, // its attachments, recipe, log days, variants: this form shows none of them
            title: lp ? keep(title, init.text, lp.title) : title,
            body: prev?.body ?? whenWords(f, clock24),
            date: lp ? keep(finalDate, init.date, lp.date ?? null) : finalDate,
            folderId: homeKept ? lp!.folderId : sec.payload.folderId,
            sectionId: homeKept ? lp!.sectionId : sec.id, ord: prev?.ord ?? ordBetween(null, null),
          },
        };
      }
    }
    if (toShared) {
      const seen = live ? began(out, live) : undefined;
      // The words are what this form says; a copy made of the partner's version is theirs still.
      sharedEdit(out, seen ?? out, sharedRec ? live : undefined).forEach((r) => void sharedPut(r, live, r.id === out.id ? { rec: out, from: sharedRec ? seen : undefined } : null));
    }
    else mutate((e) => { if (live) e.edit(out, began(out, live)); else e.put(out); });
    onSaved?.(id, kind);
    onClose();
  };


  return (
    <>
          <Scroll
            contentContainerStyle={inline ? s.scrollInline : s.scroll}
            onContentSizeChange={onContent ? (_w: number, h: number) => onContent(h) : undefined}
          >
            {inline ? (
              <View style={s.headRow}>
                <Text style={s.h2}>{mode === 'create' ? 'New' : `Edit ${kind}`}</Text>
                {carried && <Text style={s.carried}>Carried forward from {carried}</Text>}
              </View>
            ) : (
              <Text style={s.h2}>{mode === 'create' ? 'New' : 'Edit'}</Text>
            )}
            {(mode === 'create' || rec?.type !== 'note') && !sharedRec && (
              <View style={s.rowWrap}>
                {(['event', 'reminder', 'note'] as ItemKind[]).map((k) => (
                  <Pill key={k} testID={`kind-${k}`} label={k[0]!.toUpperCase() + k.slice(1)} primary={kind === k} onPress={() => { setKind(k); setDest(mode === 'edit' && rec && k === rec.type ? init.dest : null); }} />
                ))}
              </View>
            )}
            {told && <Text testID="item-kind-note" style={s.told}>{told}</Text>}
            {gone && <Text testID="item-gone" style={s.err}>Deleted on another device. Save keeps it.</Text>}
            <Field value={text} onChangeText={setText} placeholder="What? — “Vet 8/3 2pm”" autoFocus={mode === 'create'} onSubmitEditing={save} />

            {/* One line for the whole span, and a picker that always NAMES
                its day — the owner, 2026-09-19: "they should stay on the same line
                and the start/end date should always appear". Until now the end
                day was a second row with its own label and its own None pill,
                while the start circle went blank whenever the day was today,
                so the two halves of one span neither lined up nor read as
                days. The Add screen's Date panel is the same line, in the same
                words ("Date … to …"), which is the point.

                The circle-with-a-calendar, never an m/d box (the owner,
                2026-08-20); it names the day itself, so no chip.

                The span comes FIRST and the None/Today shortcuts trail it, so
                that a row too narrow to hold everything (a 375pt phone, once
                both days are named) wraps a shortcut down instead of breaking
                the start away from the end — the one thing this row is not
                allowed to do. */}
            <View style={s.rowWrap}>
              <Text style={s.label}>Date</Text>
              <DayPickBtn testID="item-date" value={startDay} onPress={() => setPick('date')} />
              {kind === 'event' && (
                <>
                  <Text style={s.label}>to</Text>
                  <DayPickBtn testID="item-end-date" value={endDay} onPress={() => setPick('endDate')} />
                </>
              )}
              {kind !== 'event' && <Pill label="None" primary={!date} onPress={() => { setDate(null); setDateTouched(true); }} />}
              <Pill label="Today" primary={date === today} onPress={() => { setDate(today); setDateTouched(true); }} />
            </View>

            {/* A note has a day and no time; one set before the kind was switched goes into its text (told, above). */}
            {kind === 'note' ? null : !showTime ? (
              <Reveal inline={inline}><Pill label="+ Time" onPress={() => setShowTime(true)} /></Reveal>
            ) : (
              <View style={s.rowWrap}>
                <Text style={s.label}>Time</Text>
                <Field value={timeField} onChangeText={(v) => { setTimeField(v); if (v.trim() !== '') setTimeTouched(true); }} placeholder={time ? timeLabel(time, clock24) : '2:30pm'} style={s.miniField} />
                <CircleBtn glyph="×" label="Remove" size={22} onPress={() => { setShowTime(false); setTime(null); setTimeField(''); if (kind === 'event') { setShowEnd(false); setEnd(null); setEndField(''); } }} />
              </View>
            )}
            {/* An end is an event's thing — reminders have none (the owner,
                2026-08-18) — and only means something once a start exists.
                Revealing it PRESUMES an hour past the start; the presumption
                sits as the placeholder and saves unless overtyped. */}
            {kind === 'event' && showTime &&
              (!showEnd ? (
                <Reveal inline={inline}><Pill
                  label="+ End"
                  onPress={() => {
                    const ft = parseClockField(timeField);
                    const start = ft ?? time;
                    setEnd(start ? timePlus(start, 60) : null);
                    setShowEnd(true);
                  }}
                /></Reveal>
              ) : (
                <View style={s.rowWrap}>
                  <Text style={s.label}>End</Text>
                  <Field value={endField} onChangeText={setEndField} placeholder={endPlaceholder(end, parseClockField(timeField) ?? time, clock24)} style={s.miniField} />
                  <CircleBtn glyph="×" label="Remove end" size={22} onPress={() => { setShowEnd(false); setEnd(null); setEndField(''); }} />
                </View>
              ))}

            {kind !== 'note' &&
              (!showRepeat ? (
                <Reveal inline={inline}><Pill label="+ Repeat" onPress={() => { setShowRepeat(true); setRepeat(repeat ?? { n: 1, unit: 'week' }); }} /></Reveal>
              ) : (
                <View style={s.rowWrap}>
                  <Text style={s.label}>every</Text>
                  <CircleBtn glyph="−" label="Fewer" size={22} onPress={() => repeat && setRepeat({ ...repeat, n: Math.max(1, repeat.n - 1) })} />
                  <Text style={s.repN}>{repeat?.n ?? 1}</Text>
                  <CircleBtn glyph="+" label="Add" size={22} onPress={() => repeat && setRepeat({ ...repeat, n: Math.min(999, repeat.n + 1) })} />
                  {/* core's list, not a copy of it — a unit added to the type
                      reaches the menu by construction. A dropdown, not four
                      pills: the owner's word, 2026-08-18. */}
                  <Dropdown
                    testID="repeat-unit"
                    value={repeat?.unit ?? 'week'}
                    options={REPEAT_UNITS.map((u) => ({ id: u, label: u }))}
                    onPick={(u) => setRepeat({ ...repeat, n: repeat?.n ?? 1, unit: u as Repeat['unit'] })}
                  />
                  <CircleBtn glyph="×" label="Remove repeat" size={22} onPress={() => { setShowRepeat(false); setRepeat(null); }} />
                </View>
              ))}
            {/* When the SERIES ends (the owner, 2026-12-10) — its own row, so it
                is never mistaken for the Date row's end day, which is how
                long ONE occurrence runs. */}
            {kind !== 'note' && showRepeat && (
              <View style={s.rowWrap}>
                <Text style={s.label}>ends</Text>
                <DayPickBtn testID="repeat-until" value={repeat?.until ?? null} onPress={() => setPick('until')} />
                <Pill testID="repeat-never" label="Never" primary={!repeat?.until} onPress={() => repeat && setRepeat({ ...repeat, until: null })} />
              </View>
            )}

            <Text style={s.label}>{kind === 'event' ? 'Calendar' : 'Goes in'}</Text>
            <View style={s.rowWrap}>
              {kind === 'event' ? (
                <Dropdown
                  testID="item-dest"
                  value={resolvedDest?.id ?? null}
                  options={calendars.map((c) => ({ id: c.cal.id, label: c.label, color: c.cal.payload.color }))}
                  onPick={setDest}
                />
              ) : (
                <Dropdown
                  testID="item-dest"
                  value={resolvedDest?.id ?? null}
                  options={sectionChoices.map((c) => ({ id: c.sec.id, label: c.label, color: c.color }))}
                  onPick={setDest}
                />
              )}
            </View>
            {/* Said out loud, once the choice points at the partner's list:
                the save is a write into THEIR store. */}
            {toShared && <Text testID="item-shared-note" style={s.sharedNote}>Saves to @{sharedPartnerLabel ?? sharedPartner}'s list</Text>}

            {err !== '' && <Text style={s.err}>{err}</Text>}
            <View style={s.actions}>
              {/* The note editor's Delete, exactly — a word in a pill, armed
                  red — on the owner's word (2026-08-20): "make the delete button
                  on that edit screen match the delete button from the notes
                  screen." One component now, ui's DeletePill. */}
              {/* A partner's record is deleted where it lives: a tombstone
                  through sharedPut, which the server accepts inside the
                  shared scope exactly as it accepts an edit. */}
              {mode === 'edit' && rec ? (
                <DeletePill onDelete={() => {
                  if (sharedRec) void sharedPut({ ...rec, deleted: true }, rec);
                  else mutate((e) => e.del(rec.id));
                  onClose();
                }} />
              ) : <View />}
              <View style={s.actRight}>
                <Pill label="Cancel" onPress={onClose} />
                <Pill label="Save" primary onPress={save} />
              </View>
            </View>
          </Scroll>
      {pick && (
        <DayPick
          value={pick === 'endDate' ? endDay : pick === 'until' ? repeat?.until ?? null : startDay}
          onPick={(d) => {
            if (pick === 'endDate') setEndDate(d);
            else if (pick === 'until') setRepeat(repeat ? { ...repeat, until: d } : repeat);
            else {
              // The span comes with its start (core's carrySpan): moving a
              // Mon–Wed event a week keeps it Mon–Wed.
              if (d && startDay) setEndDate(carrySpan(startDay, endDate, d));
              setDate(d); setDateTouched(true);
            }
          }}
          onClose={() => setPick(null)}
        />
      )}
    </>
  );
}

/** In the detail pane a reveal pill keeps its own width instead of stretching across the column. */
function Reveal({ inline, children }: { inline: boolean; children: React.ReactNode }) {
  return inline ? <View style={{ alignSelf: 'flex-start' }}>{children}</View> : <>{children}</>;
}

const s = themed(() => StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: '#000a', alignItems: 'center', justifyContent: 'center', padding: 16 },
  card: { width: '100%', maxWidth: 440, maxHeight: '90%', backgroundColor: T.surface, borderWidth: RING, borderColor: T.line, borderRadius: 16 },
  scroll: { padding: 18, gap: 12 },
  scrollInline: { padding: 16, gap: 12 },
  headRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  carried: { color: T.dim, fontSize: 13 },
  h2: { color: T.text, fontSize: 18, fontWeight: '600' },
  label: { color: T.dim, fontSize: 13 },
  rowWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  // Sized to a time ("12:30pm") and no wider, as the Add screen's is — one line
  // for Time, start, "to", end and the ×.
  miniField: { flex: 0, flexGrow: 0, flexBasis: 'auto', width: 92, minWidth: 0, paddingVertical: ringPad(6), paddingHorizontal: ringPad(10) },
  repN: { color: T.text, fontSize: 14, minWidth: 20, textAlign: 'center' },
  err: { color: T.danger, fontSize: 13 },
  told: { color: T.dim, fontSize: 13 },
  sharedNote: { color: T.accent, fontSize: 12, fontWeight: '600' },
  actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 6 },
  actRight: { flexDirection: 'row', gap: 8 },
}));
