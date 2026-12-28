/**
 * The Add page, prod's shape: today's date line, the one big line of text,
 * three kind cards (Reminder / Event / Note), the three reveal pills
 * (+ Folder/Section, + Date/Time, + Repeat), a full-width accent Done that
 * adds and returns, and the typed-pattern help block underneath.
 */
import { RING, ringPad } from '../ring';
import React, { useState } from 'react';
import { StyleSheet, Pressable, View } from 'react-native';
import { Text } from '../Typography';
import {
  REPEAT_UNITS,
  type Repeat,
} from '@calmind/core';
import { useStore } from '../store';
import { changeDefault, useAddLine, useDefaultChosen, withDefault } from '../addline';
import { themed, T } from '../theme';
import { TopBar } from '../chrome';
import { CalendarIcon, PageIcon, TickCircleIcon } from '../components/KindIcons';
import { CircleBtn, DayPickBtn, Field, Pill, Scroll } from '../ui';
import { useToday } from '../today';
import { Dropdown } from '../components/Dropdown';
import { DayPick } from '../components/DayPick';

type Kind = 'reminder' | 'event' | 'note';

export function Add({
  done,
  onNoteCreated,
  date0 = null,
}: {
  done: () => void;
  onNoteCreated?: (id: string) => void;
  /** The day this screen was launched FROM — the calendar's selected day
   *  when the Add tab is pressed there (the owner, 2026-08-20: "the add app when
   *  launched from a particular day should default from that day"). An
   *  INCUMBENT, not a manual choice: the picker and an explicit typed date
   *  both outrank it, exactly as ItemModal ranks its own date. */
  date0?: string | null;
}) {
  const { sharedPartner, sharedPartnerLabel } = useStore();
  // EVENT first, on the owner's word (2026-08-12). The + used to open on Reminder
  // — the suite's order, kept because it was the suite's — and he asked for
  // the card that is actually reached for from this button.
  const [kind, setKind] = useState<Kind>('event');
  const [text, setText] = useState('');
  const [destId, setDestId] = useState<string | null>(null);
  useDefaultChosen((k) => { if (k === kind) setDestId(null); });
  // Folder/Section no longer reveals — the destination dropdown shows from
  // the start (the owner, 2026-09-15), defaulting to the app's default container.
  // Date/Time and Repeat stay reveals, but pressing the pill now REPLACES it
  // with the opened editor, and each panel carries its own × to fold away
  // (rather than the pill staying lit beside the panel).
  const [showDate, setShowDate] = useState(false);
  const [showTime, setShowTime] = useState(false);
  const [showRepeat, setShowRepeat] = useState(false);
  // The date is PICKED, not typed, since 2026-08-19 ("m/d should be a
  // calendar picker in the add page") — 'YYYY-MM-DD' straight from the grid,
  // no parse step to disagree with anything. Typing a date still works where
  // the typing hand already is: the line itself ("Dentist 8/3 2pm").
  const [datePicked, setDatePicked] = useState<string | null>(null);
  // The end DAY of a span (events only). null = ends the same day; a day at
  // or before the start collapses back to same-day in core (normalizeEndDate).
  const [endDatePicked, setEndDatePicked] = useState<string | null>(null);
  // Which day the picker is editing — start or end — so one DayPick serves
  // both rows of the open Date/Time editor.
  const [dayPick, setDayPick] = useState<'start' | 'end' | 'until' | null>(null);
  const [timeField, setTimeField] = useState('');
  const [endField, setEndField] = useState('');
  const [repeat, setRepeat] = useState<Repeat | null>(null);
  const [err, setErr] = useState('');

  const today = useToday();
  // The date line names the day this Add will file on — today, unless the
  // screen was launched from another day on the calendar.
  const baseDay = date0 ?? today;
  const todayLabel = new Date(`${baseDay}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });

  // Mine, then the partner's shared containers, and the filing itself, live
  // in addline.ts — the wide layout's quick-add field files through the same
  // function.
  const { sectionChoices, calendars, sharedIds, defaultId, file } = useAddLine(kind);

  const add = (): boolean => {
    const res = file({ kind, text, destId, datePicked, endDatePicked, timeField, endField, repeat, date0 });
    if (!res.ok) {
      if (res.err) setErr(res.err);
      return false;
    }
    setText('');
    if (res.noteId) {
      onNoteCreated?.(res.noteId);
      return false; // navigation already happened
    }
    return true;
  };

  const kindCard = (k: Kind, label: string, icon: React.ReactNode) => (
    // The three cards are a radio group and said so to nobody: bare
    // Pressables with an icon and a word, so which one is CHOSEN existed only
    // as a background colour. Same fault the account pill had, and the same
    // fix — it is also the only way a spec can read which card is selected.
    <Pressable
      key={k}
      testID={`add-kind-${k}`}
      accessibilityRole="radio"
      aria-checked={kind === k}
      accessibilityLabel={label}
      onPress={() => { setKind(k); setDestId(null); }}
      style={[s.card, kind === k && s.cardOn]}
    >
      {icon}
      <Text style={[s.cardLabel, kind === k && s.cardLabelOn]}>{label}</Text>
    </Pressable>
  );

  return (
    <View style={s.page}>
      <TopBar title="Add" />
      <Scroll contentContainerStyle={s.scroll}>
        <Text step="small" testID="add-date-line" style={s.dateLine}>{todayLabel}</Text>
        <Field testID="add-text" value={text} onChangeText={(t) => { setText(t); setErr(''); }} placeholder="e.g. Dentist 8/3 2pm…" autoFocus onSubmitEditing={() => add() && done()} />

        <View style={s.cards}>
          {kindCard('reminder', 'Reminder', <TickCircleIcon size={24} color={kind === 'reminder' ? T.accent : T.dim} />)}
          {kindCard('event', 'Event', <CalendarIcon size={24} color={kind === 'event' ? T.accent : T.dim} />)}
          {kindCard('note', 'Note', <PageIcon size={24} color={kind === 'note' ? T.accent : T.dim} />)}
        </View>

        {/* Folder/Section: always shown, full width (the owner, 2026-09-15),
            defaulting to the app's default container. Calendar for an event,
            folder→section for a reminder or note. */}
        <View style={s.panel}>
          {kind === 'event' ? (
            <Dropdown
              testID="add-dest"
              value={destId ?? defaultId ?? calendars[0]?.cal.id ?? null}
              options={calendars.map((c) => ({ id: c.cal.id, label: c.label, color: c.cal.payload.color })).map(withDefault(defaultId))}
              onPick={setDestId}
              label="Calendar" keyed footer={changeDefault(kind, 'add-dest')}
            />
          ) : (
            <Dropdown
              testID="add-dest"
              value={destId ?? defaultId ?? sectionChoices[0]?.sec.id ?? null}
              options={sectionChoices.map((c) => ({ id: c.sec.id, label: c.label, color: c.color })).map(withDefault(defaultId))}
              onPick={setDestId}
              label="List" keyed footer={changeDefault(kind, 'add-dest')}
            />
          )}
          {/* Said out loud once the choice is the partner's: this add is a
              write into THEIR store. */}
          {destId !== null && sharedIds.has(destId) && (
            <Text testID="add-shared-note" style={s.sharedNote}>Saves to @{sharedPartnerLabel ?? sharedPartner}'s list</Text>
          )}
        </View>

        {/* Date, Time and Repeat each reveal on their OWN line (the owner,
            2026-09-15): the stacked button is replaced by its start/end
            editor, which carries an × to fold back. The start still defaults
            from context (date0 ?? today, and the typed line); the end starts
            empty. */}
        {!showDate ? (
          <Pressable testID="add-show-date" style={s.revealBtn} onPress={() => setShowDate(true)}>
            <Text step="small" style={s.revealBtnText}>+ Date</Text>
          </Pressable>
        ) : (
          // Label, selectors and × on ONE line (the owner, 2026-09-15). A circle
          // wearing the calendar, never a box that looks typed-in (the owner,
          // 2026-08-20); the shared DayPick is told which day it edits by
          // `dayPick`, and events get an end day for a span.
          <View style={s.panelInline}>
            <View style={s.panelInlineMain}>
              <Text style={s.panelLabel}>Date</Text>
              <DayPickBtn testID="add-date" value={datePicked} onPress={() => setDayPick('start')} />
              {kind === 'event' && (
                <>
                  <Text style={s.panelLabel}>to</Text>
                  <DayPickBtn testID="add-end-date" value={endDatePicked} onPress={() => setDayPick('end')} />
                </>
              )}
            </View>
            <CircleBtn glyph="×" label="Remove date" size={22} onPress={() => { setShowDate(false); setDatePicked(null); setEndDatePicked(null); }} />
          </View>
        )}

        {!showTime ? (
          <Pressable testID="add-show-time" style={s.revealBtn} onPress={() => setShowTime(true)}>
            <Text step="small" style={s.revealBtnText}>+ Time</Text>
          </Pressable>
        ) : (
          <View style={s.panelInline}>
            <View style={s.panelInlineMain}>
              <Text style={s.panelLabel}>Time</Text>
              <Field value={timeField} onChangeText={setTimeField} placeholder="2:30pm" style={s.miniField} />
              {kind === 'event' && (
                <>
                  <Text style={s.panelLabel}>to</Text>
                  <Field value={endField} onChangeText={setEndField} placeholder="3:30pm" style={s.miniField} />
                </>
              )}
            </View>
            <CircleBtn glyph="×" label="Remove time" size={22} onPress={() => { setShowTime(false); setTimeField(''); setEndField(''); }} />
          </View>
        )}

        {kind !== 'note' && (!showRepeat ? (
          <Pressable
            testID="add-show-repeat"
            style={s.revealBtn}
            onPress={() => {
              // Opening FILES a weekly repeat (the owner, 2026-08-19: "repeat picker
              // should default to week"); the × clears it again.
              setRepeat({ n: 1, unit: 'week' });
              setShowRepeat(true);
            }}
          >
            <Text step="small" style={s.revealBtnText}>+ Repeat</Text>
          </Pressable>
        ) : (
          <View style={s.panelCol}>
            <View style={s.panelHead}>
              <Text style={s.panelLabel}>Repeat</Text>
              <CircleBtn glyph="×" label="Remove repeat" size={22} onPress={() => { setShowRepeat(false); setRepeat(null); }} />
            </View>
            <View style={s.panel}>
              <Text style={s.panelLabel}>every</Text>
              <CircleBtn glyph="−" label="Fewer" size={22} onPress={() => repeat && setRepeat({ ...repeat, n: Math.max(1, repeat.n - 1) })} />
              <Text style={s.repN}>{repeat?.n ?? 1}</Text>
              {/* Math.min matches ItemModal's stepper, which has always had a
                  ceiling this one lacked — the floor was clamped in both. */}
              <CircleBtn glyph="+" label="Add" size={22} onPress={() => setRepeat({ ...repeat, n: Math.min(999, (repeat?.n ?? 1) + 1), unit: repeat?.unit ?? 'week' })} />
              {/* core's list, in a dropdown — the owner's word, 2026-08-18. */}
              <Dropdown
                testID="repeat-unit"
                value={repeat?.unit ?? 'week'}
                options={REPEAT_UNITS.map((u) => ({ id: u, label: u }))}
                onPick={(u) => setRepeat({ ...repeat, n: repeat?.n ?? 1, unit: u as Repeat['unit'] })}
              />
            </View>
            {/* When the SERIES ends — not the Date panel's end day, which is
                how long one occurrence runs (the owner, 2026-12-10). */}
            <View style={s.panel}>
              <Text style={s.panelLabel}>ends</Text>
              <DayPickBtn testID="add-repeat-until" value={repeat?.until ?? null} onPress={() => setDayPick('until')} />
              <Pill testID="add-repeat-never" label="Never" primary={!repeat?.until} onPress={() => repeat && setRepeat({ ...repeat, until: null })} />
            </View>
          </View>
        ))}

        {err !== '' && <Text style={s.err}>{err}</Text>}
        <Pressable style={s.doneBtn} onPress={() => add() && done()}>
          <Text style={s.doneText}>Done</Text>
        </Pressable>

        <View style={s.help}>
          <Text style={s.helpHead}>You can also type the date and time into the line:</Text>
          <Text style={s.helpRow}>·  <Text style={s.helpBold}>2pm</Text> or <Text style={s.helpBold}>2:30pm</Text> — a time</Text>
          <Text style={s.helpRow}>·  <Text style={s.helpBold}>8/3</Text> — a date this year (the next one to come)</Text>
          <Text style={s.helpRow}>·  <Text style={s.helpBold}>8/3/26</Text> or <Text style={s.helpBold}>8/3/2026</Text> — a full date</Text>
          <Text style={s.helpRow}>·  <Text style={s.helpBold}>tomorrow</Text>, <Text style={s.helpBold}>today</Text> or <Text style={s.helpBold}>yesterday</Text></Text>
          <Text style={s.helpRow}>·  <Text style={s.helpBold}>friday</Text> or <Text style={s.helpBold}>fri</Text> — the next one to come</Text>
          <Text style={s.helpRow}>·  <Text style={s.helpBold}>mon-wed</Text> or <Text style={s.helpBold}>Monday to Wed</Text> — an all-day event across those days</Text>
          <Text style={s.helpRow}>·  <Text style={s.helpBold}>in 2 weeks</Text>, <Text style={s.helpBold}>3 days</Text>, <Text style={s.helpBold}>1 month</Text> — that far from today</Text>
          <Text style={s.helpRow}>·  <Text style={s.helpBold}>in an hour</Text> or <Text style={s.helpBold}>in 30mins</Text> — a time from now</Text>
          <Text style={s.helpRow}>·  e.g. <Text style={s.helpBold}>Vet 8/3 2pm</Text> → “Vet”, Aug 3, 2:00pm</Text>
          <Text style={s.helpNote}>A time on its own lands on today — or tomorrow, if it has already gone by.</Text>
        </View>
      </Scroll>
      {dayPick && (
        <DayPick
          value={dayPick === 'end' ? endDatePicked : dayPick === 'until' ? repeat?.until ?? null : datePicked}
          onPick={dayPick === 'end' ? setEndDatePicked : dayPick === 'until' ? (d) => setRepeat(repeat ? { ...repeat, until: d } : repeat) : setDatePicked}
          onClose={() => setDayPick(null)}
        />
      )}
    </View>
  );
}

const s = themed(() => StyleSheet.create({
  page: { flex: 1, backgroundColor: T.bg },
  // paddingTop 0: the gap below the divider is TopBar's, one value for
  // every tab (chrome.tsx's ruleWrap). It used to be set here at 16.
  scroll: { padding: 16, paddingTop: 0, gap: 14 },
  dateLine: { color: T.dim, fontSize: 15 },
  cards: { flexDirection: 'row', gap: 10 },
  card: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: ringPad(18),
    borderRadius: 14,
    borderWidth: RING,
    borderColor: T.line,
    backgroundColor: T.surface,
  },
  cardOn: { borderColor: T.accent, backgroundColor: T.accentSoft },
  helpNote: { color: T.muted, fontSize: 12, marginTop: 6, lineHeight: 17 },
  cardLabel: { color: T.dim, fontSize: 14, fontWeight: '600' },
  cardLabelOn: { color: T.accent },
  // Each reveal is its own full-width button on its own line (the owner,
  // 2026-09-15), pressed to swap in its editor.
  revealBtn: {
    borderWidth: RING,
    borderColor: T.line,
    borderRadius: 999,
    paddingVertical: ringPad(11),
    alignItems: 'center',
    backgroundColor: T.surface,
  },
  revealBtnText: { color: T.dim, fontSize: 15, fontWeight: '600' },
  panel: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  // A revealed section stacks its × header over its controls; the pill it
  // replaced is gone, so the × is the only way to fold it away.
  panelCol: { gap: 8 },
  panelHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  // Header label + selectors on one line, the × trailing at the right; the
  // inner group wraps when narrow while the × stays put.
  panelInline: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  panelInlineMain: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  panelLabel: { color: T.dim, fontSize: 13 },
  // A time is at most seven characters ("12:30pm"), so the field is sized to
  // that and no wider — the owner, 2026-09-15: "make the time fields smaller so
  // they fit on one line." Field's own flex made each one take the row, so
  // Time, its start, "to" and its end wrapped onto two lines at 480.
  miniField: { flex: 0, flexGrow: 0, flexBasis: 'auto', width: 92, minWidth: 0, paddingVertical: ringPad(8), paddingHorizontal: ringPad(10) },
  repN: { color: T.text, fontSize: 14, minWidth: 20, textAlign: 'center' },
  err: { color: T.danger, fontSize: 13 },
  sharedNote: { color: T.accent, fontSize: 12, fontWeight: '600', marginTop: 6 },
  doneBtn: {
    backgroundColor: T.accent,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
  },
  doneText: { color: T.accentInk, fontSize: 17, fontWeight: '600' },
  help: { gap: 6, marginTop: 6 },
  helpHead: { color: T.dim, fontSize: 14 },
  helpRow: { color: T.muted, fontSize: 13, lineHeight: 20 },
  helpBold: { color: T.text, fontWeight: '600' },
}));
