/**
 * Habits, prod's page: the Week|Month segmented toggle at the left with the
 * labelled ‹ › pager at the right; a collapse-all above the grid; each
 * section a colour-wash pill with its +; habit names in tinted boxes; big
 * tinted tick circles, today's column ringed. MONTH draws one pie per day —
 * the day's ticks as CONTIGUOUS arcs per section, sliced out of the whole
 * counted set — with the key underneath. The section dropdown (the pie by
 * the username) filters sections and opens Manage sections.
 */
import { RING, ringPad } from '../ring';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PanResponder, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text, usePhoneText } from '../Typography';
import Svg, { Circle, Path } from 'react-native-svg';
import {
  byRecOrd,
  dayShares,
  frequencyOf,
  habitDetail,
  habitOnScheduleOn,
  monthGrid,
  moveHabit,
  moveHabitSection,
  newId,
  ordBetween,
  prefsOf,
  prefsPut,
  tickId,
  type Frequency,
  type Rec,
  viewMarkdown,
} from '@calmind/core';
import { useStore } from '../store';
import { themed, T } from '../theme';
import { TopBar } from '../chrome';
import { SectionPick, useHabitSections } from '../components/SectionPick';
import { EditExit } from '../components/EditExit';
import { DropLine, flatKey, useRowDrag } from '../components/rowdrag';
import { dropTarget, slotEntries } from '../components/rowslots';
import { useSectionDrag } from '../components/sectiondrag';
import { CircleBtn, ConfirmDelete, FoldCaret, Scroll, WebHitSlop } from '../ui';
import { useListText } from '../listlayout';
import { useToday } from '../today';
import { useFolds } from '../folds';
import { useWide } from '../components/WideFrame';
import { HabitEditor } from '../components/HabitEditor';

// Habit sections sit in one flat list with no folder above them, so the
// section drag — which is built around folders — is handed a single
// synthetic one. Every slot it offers then belongs to the same list.
const HFOLDER = 'habits';

const pad = (n: number) => String(n).padStart(2, '0');
const FOLD_KEY = 'calmind.folded.habits';

// Seven columns need room the narrow screens haven't got, so a phone shows
// five. It's the WIDTH that decides, not the platform: a tablet or a native
// app on a big screen gets all seven, a narrow desktop window gets five.
const WIDE_AT = 700;

// The wide week grid is exactly its columns: the name column plus seven day
// columns, so the row lines and the pager end at the last day and the whole
// block centres with no empty band at its right. The bar adds its 16 a side.
const NAME_COL_WIDE = 260;
const DAY_COL_WIDE = 48;
const WEEK_WIDE = NAME_COL_WIDE + 7 * DAY_COL_WIDE;
const MONTH_WIDE = 560;

function weekDates(offset: number, count: number): string[] {
  // The suite's rolling window ENDS on tomorrow, so today is always in view
  // with a day of headroom in front of it. Paging steps by exactly the number
  // of columns SHOWN — stepping a fixed seven while showing five would leave
  // two days unreachable between one page and the previous one.
  const now = new Date();
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset * count + 1 - i);
    out.push(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
  }
  return out;
}

/**
 * One day's pie: contiguous arcs packed from 12 o'clock, an outline behind.
 *
 * Each section contributes TWO adjacent arcs in its own colour — what it got
 * done, solid, and what the day still owed it, very transparent (the owner,
 * 2026-08-12: "very transparent fill for items required-but-unchecked that
 * day"). So a section is one wedge the size of everything it asked for, and how
 * much of that wedge is solid is how much of it happened.
 *
 * The pair sums to the whole circle on any day that counted anything, which is
 * the point: an empty ring used to mean either "nothing done" or "nothing
 * asked", and those are opposite readings of the same picture. A ring that is
 * all ghost owes you the day; a ring that is bare asked nothing.
 *
 * A FUTURE day draws neither — nothing is owed by a day that has not arrived,
 * and a month of ghost circles ahead of today would read as a month of failure.
 */
const OWED_OPACITY = 0.15;

function DayPie({ shares, future, size = 30 }: { shares: { color: string; frac: number; open: number }[]; future: boolean; size?: number }) {
  const r = size / 2 - 1.5;
  const c = size / 2;
  let a0 = -Math.PI / 2;
  const arcs: { d: string; color: string; owed: boolean }[] = [];
  const arc = (frac: number, color: string, owed: boolean) => {
    if (frac <= 0) return;
    const a1 = a0 + frac * 2 * Math.PI;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const full = frac >= 0.9999;
    arcs.push({
      color,
      owed,
      d: full
        ? `M ${c} ${c - r} A ${r} ${r} 0 1 1 ${c - 0.01} ${c - r} Z`
        : `M ${c} ${c} L ${c + r * Math.cos(a0)} ${c + r * Math.sin(a0)} A ${r} ${r} 0 ${large} 1 ${c + r * Math.cos(a1)} ${c + r * Math.sin(a1)} Z`,
    });
    a0 = a1;
  };
  // Every DONE arc first, then every owed one — the owner (2026-08-18): the pie
  // should read contiguously, the ticked share as one solid wedge growing
  // from 12 o'clock with the faint remainder after it. It used to interleave
  // solid and faint per section, which broke the day's progress into pieces.
  // Sections keep the key's order within each half.
  for (const sh of shares) arc(sh.frac, sh.color, false);
  for (const sh of shares) arc(sh.open, sh.color, true);
  return (
    <Svg width={size} height={size}>
      <Circle cx={c} cy={c} r={r} fill="none" stroke={future ? T.lineSoft : T.line} strokeWidth={1.5} />
      {!future && arcs.map((a, i) => (
        <Path key={i} d={a.d} fill={a.color} fillOpacity={a.owed ? OWED_OPACITY : 1} />
      ))}
    </Svg>
  );
}

/** section colour helpers: wash pill bg, tinted borders and fills. */
const tint = (hex: string, alpha: string) => hex + alpha;

export function Habits() {
  const list = useListText();
  const { recs, mutate } = useStore();
  const { visible: sections } = useHabitSections();
  const today = useToday();
  const { width: winWidth } = useWindowDimensions();
  const { wide } = useWide();
  const [w, setW] = useState(0);
  const [ym, setYm] = useState(today.slice(0, 7));
  /** One level here — see folds.ts, and core's foldLevel for the hold's rule. */
  const sectionFolds = useFolds(FOLD_KEY);
  const folded = sectionFolds.shut;
  const toggleFold = sectionFolds.toggle;
  const foldAllSections = (wasOpen: boolean) =>
    sectionFolds.foldAll(sections.map((x) => x.id), wasOpen);
  /** Double-click detection — the desktop's way into edit mode. */
  const lastTap = React.useRef<{ id: string; at: number }>({ id: '', at: 0 });

  const view = prefsOf(recs, 'habits').view ?? 'week';
  const setView = (v: 'week' | 'month') => mutate((e) => e.put(prefsPut(recs, 'habits', { view: v })));

  // The owner's rule: five day columns on a phone, seven where there's room.
  const phone = usePhoneText();
  const cols = winWidth >= WIDE_AT ? 7 : 5;
  // Under 360 the name gets its room from the margins and the columns: they close up, and the name takes the small step.
  const tight = phone && winWidth < 360;
  // A 375-wide phone: the name's column is too narrow for "Journaling" at the list's size.
  const narrow = phone && !tight && winWidth < 390;
  const days = useMemo(() => weekDates(w, cols), [w, cols]);
  const [year, month] = ym.split('-').map(Number) as [number, number];
  const cells = useMemo(() => monthGrid(year, month), [year, month]);

  const { habitsOf, allHabits, ticked } = useMemo(() => {
    const habits = recs.filter((r): r is Rec<'habit'> => r.type === 'habit').sort(byRecOrd);
    const visIds = new Set(sections.map((s) => s.id));
    const secOrd = new Map(sections.map((s, i) => [s.id, i]));
    const counted = habits.filter((h) => visIds.has(h.payload.sectionId));
    const allHabits = [...counted].sort(
      (a, b) => (secOrd.get(a.payload.sectionId) ?? 99) - (secOrd.get(b.payload.sectionId) ?? 99) || byRecOrd(a, b),
    );
    const ticks = new Set(recs.filter((r) => r.type === 'tick').map((r) => r.id));
    return {
      allHabits,
      habitsOf: (sid: string) => counted.filter((h) => h.payload.sectionId === sid),
      ticked: (habitId: string, date: string) => ticks.has(tickId(habitId, date)),
    };
  }, [recs, sections]);

  // The suite's edit mode (body.editing): the grips and the row delete exist
  // only inside it, revealed by the top bar's pencil, left by Escape. Nothing
  // else on the grid moves when it turns on.
  const [edit, setEdit] = useState(false);
  useEffect(() => {
    if (!edit || typeof document === 'undefined') return;
    const onKey = (ev: KeyboardEvent) => { if (ev.key === 'Escape') setEdit(false); };
    document.addEventListener('keydown', onKey, true);
    // The suite's rule, as on the other three screens: a tap leaves edit mode
    // unless it lands on the thing you are editing or an edit control. And
    // the same exact guard — this listener is attached MID-PRESS, so the
    // opening gesture's trailing click is the one click with no pointerdown
    // of its own, and it must not close what it just opened.
    // CONTROLS, named one by one — not the screen's whole testID prefix.
    //
    // This was '[data-testid^="habit-"]', which is every testID on the page:
    // it kept edit mode alive when you tapped the day-column HEADINGS
    // (habit-daycol) or a blank weekend cell (habit-cell-off), neither of
    // which is a control. The owner, 2026-08-11: "tap to exit editing on habits
    // doesn't work" — and on a wide window the headings are most of the row
    // you would naturally tap in.
    //
    // Reminders' own copy of this list already carries the lesson, learned
    // the same way: "Named prefixes, not a whole screen's: '[data-testid^=
    // "cal-"]' was tried and it kept the day's own TITLE, which is a label
    // and must exit." The prefix here was written the way that one was warned
    // against.
    const KEEP = [
      '[role="button"]', 'input', 'textarea', 'select',
      '[data-testid="habit-name"]',      // opens the editor while editing
      '[data-testid="habit-grip"]',      // the drag handle
      '[data-testid^="hsec-"]', '[data-testid^="pick-"]', '[data-testid^="tab-"]',
    ].join(',');
    let ownClick = true;
    const onDown = () => { ownClick = false; };
    document.addEventListener('pointerdown', onDown, true);
    const onClick = (ev: Event) => {
      if (ownClick) { ownClick = false; return; }
      // The habit editor is a MODAL — its own layer, on top of everything.
      // A click in it is not "tapping elsewhere on the screen", and treating
      // it as one turned edit mode off underneath the sheet: you opened a
      // habit from the pencil, pressed Save, and came back to a page that had
      // quietly stopped editing. The owner, 2026-08-11. Guarding on the state is
      // sturdier than listing the sheet's controls in KEEP, which is what let
      // this through — Pill had no accessibilityRole, so Save was a bare div
      // that no selector could match.
      if (editorOpenRef.current) return;
      const t = ev.target as Element | null;
      if (t && typeof t.closest === 'function' && t.closest(KEEP)) return;
      setEdit(false);
    };
    // CAPTURE, not bubble. A tap on anything react-native-web renders as a
    // Pressable — every tick cell in the grid is one — never reaches a
    // bubble-phase listener on document, because RNW stops the click at the
    // target. So "tap elsewhere to leave edit mode" worked on the bare
    // background and silently did nothing across the whole grid, which is most
    // of the screen on a desktop window. The owner, on macOS, 2026-08-11.
    //
    // Capture runs top-down from document BEFORE the target sees the event, so
    // nothing downstream can swallow it. The KEEP list above is what decides;
    // it was already doing that job and could simply never be consulted.
    document.addEventListener('click', onClick, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('pointerdown', onDown, true);
    };
  }, [edit]);

  /**
   * EXACTLY what is drawn, in drawn order — the section HEADERS included, and
   * nothing at all from inside a FOLDED section (the owner, 2026-09-19: "make sure
   * this bug doesn't appear in dragging on any screen in any app").
   *
   * This list used to take every habit of every section whether or not the
   * section was open, while the screen draws none of a folded one — so
   * rowdrag, which measures only what registers a ref, had a hole wherever a
   * section was shut and every index below it was out by the habits hidden
   * inside. The headers are here because they are what makes "the end of this
   * section" a place a habit can land: with no header entry, the gap between
   * two sections is a single boundary spanning it, and a habit dragged to the
   * bottom of its own section always joined the next one. rowslots.ts holds
   * the rule; Notes and Reminders read the same file.
   *
   * An empty OPEN section still contributes a placeholder, so it stays a drop
   * target of its own.
   */
  type FlatEntry = { kind: 'row'; rec: Rec<'habit'>; sectionId: string } | { kind: 'empty' | 'head'; sectionId: string };
  const flatRows = useMemo(() => {
    const out: FlatEntry[] = [];
    for (const sec of sections) {
      out.push({ kind: 'head', sectionId: sec.id });
      if (folded.has(sec.id)) continue;
      const rows = habitsOf(sec.id);
      if (rows.length === 0) out.push({ kind: 'empty', sectionId: sec.id });
      for (const h of rows) out.push({ kind: 'row', rec: h, sectionId: sec.id });
    }
    return out;
  }, [sections, habitsOf, folded]);
  const drag = useRowDrag(flatRows.length, (from, to) => {
    const src = flatRows[from];
    if (src?.kind !== 'row') return;
    const target = dropTarget(slotEntries(flatRows), from, to);
    if (!target) return;
    const res = moveHabit(recs, src.rec.id, target.sectionId, target.beforeId);
    if ('error' in res) return;
    mutate((e) => res.put.forEach((r) => e.put(r)));
  }, { live: true, keyOf: (i) => flatKey(flatRows[i]) });
  // id -> flat index, built once per flat list: these were findIndex scans
  // called several times per drawn row, O(rows^2) on every render.
  const flatIdx = useMemo(() => {
    const row = new Map<string, number>();
    const empty = new Map<string, number>();
    const head = new Map<string, number>();
    flatRows.forEach((x, i) => {
      if (x.kind === 'row') { if (!row.has(x.rec.id)) row.set(x.rec.id, i); }
      else if (x.kind === 'empty') { if (!empty.has(x.sectionId)) empty.set(x.sectionId, i); }
      else if (!head.has(x.sectionId)) head.set(x.sectionId, i);
    });
    return { row, empty, head };
  }, [flatRows]);
  const flatIdxOf = (id: string) => flatIdx.row.get(id) ?? -1;
  const emptyIdxOf = (sectionId: string) => flatIdx.empty.get(sectionId) ?? -1;
  const headIdxOf = (sectionId: string) => flatIdx.head.get(sectionId) ?? -1;
  const secDrag = useSectionDrag((sectionId, slot) => {
    const res = moveHabitSection(recs, sectionId, slot.beforeSectionId);
    if (!('error' in res)) mutate((e) => res.put.forEach((r) => e.put(r)));
  });

  /**
   * The day's contiguous shares — core's rule now, not this screen's.
   *
   * It used to divide by the flat count of every visible habit on every day,
   * which is wrong the moment a habit is not an every-day habit: a
   * Monday-to-Friday one made Sunday's circle impossible to fill however much
   * The owner had actually done, and a 'never' one diluted every day it was in.
   * dayShares counts what counts THAT DAY, and is tested.
   */
  const sharesFor = (date: string) => dayShares(sections, allHabits, ticked, date);

  const toggle = (habitId: string, date: string) => {
    const id = tickId(habitId, date);
    mutate((e) => {
      if (ticked(habitId, date)) e.del(id);
      else e.put({ id, type: 'tick', updated: 0, payload: { habitId, date } });
    });
  };

  /**
   * Whichever habit the editor is open for: a section id when adding into it,
   * a record when editing one. The owner asked for both to be the same small
   * screen, so they share one piece of state and one component.
   */
  const [editor, setEditor] = useState<{ sectionId: string; habit: Rec<'habit'> | null } | null>(null);
  const editorOpenRef = useRef(false);
  editorOpenRef.current = editor !== null;

  const saveHabit = (name: string, frequency: Frequency) => {
    if (!editor) return;
    const { sectionId, habit } = editor;
    mutate((e) => {
      if (habit) {
        e.put({ ...habit, payload: { ...habit.payload, name, frequency } });
        return;
      }
      const last = habitsOf(sectionId).slice(-1)[0];
      e.put({
        id: newId(),
        type: 'habit',
        updated: 0,
        payload: { name, sectionId, ord: ordBetween(last?.payload.ord ?? null, null), frequency },
      });
    });
  };

  const page = (dir: -1 | 1) => {
    if (view === 'week') {
      setW(w + dir);
      return;
    }
    const m0 = month - 1 + dir;
    const y = year + Math.floor(m0 / 12);
    const m = ((m0 % 12) + 12) % 12 + 1;
    setYm(`${y}-${String(m).padStart(2, '0')}`);
  };

  /**
   * Swipe back and forth through the weeks and months (the owner, 2026-08-12).
   *
   * `page` already knows which unit the view is in — a week in week view, a
   * month in month view — so this is the gesture and nothing else, the same
   * arrangement the calendar has.
   *
   * HORIZONTAL ONLY, and that is the difference from the calendar's copy.
   * The calendar captures on |dx| OR |dy| because it uses the vertical for
   * fold-to-week. This grid has no such gesture and cannot afford to take the
   * vertical: it sits inside a ScrollView and holds two drags of its own —
   * row reorder and section reorder — all three of which are vertical.
   * Capturing on |dy| here would break every one of them.
   *
   * It also REFUSES the responder hand-over, which the calendar's does not
   * need. A ScrollView asks for the responder the moment a gesture travels
   * and silently ends the gesture when it gets it — the trap rowdrag,
   * sectiondrag and swiperow each had to solve, and this is the same one.
   */
  const pageRef = useRef(page);
  pageRef.current = page;
  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_e, g) =>
        Math.abs(g.dx) > 12 && Math.abs(g.dx) > 1.5 * Math.abs(g.dy),
      onPanResponderTerminationRequest: () => false,
      onPanResponderRelease: (_e, g) => {
        if (Math.abs(g.dx) > 50 && Math.abs(g.dx) > 1.5 * Math.abs(g.dy)) {
          pageRef.current(g.dx < 0 ? 1 : -1);
        }
      },
    }),
  ).current;

  const pagerLabel =
    view === 'month'
      ? new Date(`${ym}-15T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
      : w === 0 && cols === 7
        ? 'This week'
        : new Date(`${days[0]}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) +
          ' – ' +
          new Date(`${days[days.length - 1]}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

  return (
    <View style={s.page}>
      {/* No edit pencil and no collapse-all: holding a habit or a section
          enters edit mode, holding a caret folds the level, and a tap
          outside leaves — the same gestures the other three screens use, so
          Habits stops being the one that needs buttons nobody else needs. */}
      <TopBar
        title="Habits"
        copyMarkdown={() => viewMarkdown(pagerLabel, sections.map((sec) => ({
          name: sec.payload.name,
          lines: habitsOf(sec.id).map((h) => ({ text: h.payload.name, chip: habitDetail(frequencyOf(h), days.filter((d) => ticked(h.id, d))) })),
        })))}
        picker={<SectionPick />}
      />

      {/* Week|Month segmented at the left; the labelled pager at the right.
          Wide: this bar and the grid below are capped, and both centre in the
          pane so they stay one block with no dead strip on the right. */}
      <View testID="habits-controls" style={[s.controlRow, phone && s.controlRowPhone, wide && s.controlRowWide, wide && view === 'month' && s.controlRowWideMonth]}>
        <View style={s.segmented}>
          <Pressable style={[s.segBtn, phone && s.segBtnPhone, view === 'week' && s.segOn]} onPress={() => setView('week')}>
            <Text step="small" style={[s.segText, view === 'week' && s.segTextOn]}>Week</Text>
          </Pressable>
          <Pressable style={[s.segBtn, phone && s.segBtnPhone, view === 'month' && s.segOn]} onPress={() => setView('month')}>
            <Text step="small" style={[s.segText, view === 'month' && s.segTextOn]}>Month</Text>
          </Pressable>
        </View>
        <View style={[s.pager, phone && s.pagerPhone]}>
          <CircleBtn testID="habits-prev" glyph="‹" label="Previous" size={30} onPress={() => page(-1)} />
          <Text testID="habits-pager-label" style={[s.pagerLabel, phone && s.pagerLabelPhone]}>{pagerLabel}</Text>
          <CircleBtn glyph="›" label="Next" size={30} onPress={() => page(1)} />
        </View>
      </View>

      {/* A live drag holds the scroll still. Refusing the responder hand-over
          is what keeps the gesture, but on a touch device a list that also
          scrolls under the finger fights the drop line for the same pixels. */}
      <Scroll testID="habits-scroll" contentContainerStyle={s.scrollWrap} scrollEnabled={drag.dragIdx === null && secDrag.dragging === null}>
        {/* On a PHONE this wrapper is what makes a tap outside leave edit
            mode. The two exits above it — Escape and the document
            pointerdown listener — both sit behind `typeof document ===
            'undefined'`, so on iOS neither exists, and Habits was the one
            screen of the four that never got this. Reminders, Notes and the
            Calendar have had it; here a long press opened edit mode and
            nothing but leaving the tab closed it again. EditExit carries the
            content layout (s.scroll) so arming edit mode cannot move
            anything — see EditExit for the story. */}
        <EditExit active={edit} onExit={() => setEdit(false)} style={s.scroll}>
        <View testID="habits-pan" {...pan.panHandlers} style={wide ? (view === 'month' ? s.gridWideMonth : s.gridWide) : undefined}>
        {view === 'week' && (
          <>
            <View style={[s.headRow, wide && s.headRowWide]}>
              {/* The name column keeps its WIDTH — it is what aligns the day
                  columns with the rows beneath — but the collapse-all that
                  used to sit in it has moved to the top bar, right of the
                  name, where Reminders and Notes now have theirs. Leaving a
                  second copy here would have been two controls doing one
                  thing, which is how they drift apart. */}
              <View style={[s.nameCol, wide && s.nameColWide, tight && s.nameColTight]} />
              {days.map((d) => (
                <View key={d} testID="habit-daycol" style={[s.dayCol, wide && s.dayColWide, tight && s.dayColTight]}>
                  <View testID="habit-dayhead" style={[s.dayHead, tight && s.dayHeadTight, d === today && s.dayHeadToday]}>
                    <Text step="min" maxFontSizeMultiplier={1.35} style={[s.dayHeadText, d === today && s.dayHeadTextToday]}>
                      {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'][new Date(`${d}T12:00:00`).getDay()]}
                    </Text>
                    <Text maxFontSizeMultiplier={1.35} style={[s.dayHeadNum, d === today && s.dayHeadTextToday]}>{Number(d.slice(8))}</Text>
                  </View>
                </View>
              ))}
            </View>

            {sections.map((sec) => (
              <View key={sec.id} style={s.section}>
                {secDrag.lineKey === `before:${sec.id}` && <View style={s.dropLine} />}
                {/* The ROW drag's own line, above the header: this boundary is
                    the END of the section before it. */}
                <DropLine slot={drag.liveSlot} at={headIdxOf(sec.id)} style={s.dropLine} />
                <View
                  testID={`head-sec-${sec.payload.name}`}
                  ref={(r) => { secDrag.registerHeader(sec.id, HFOLDER)(r); drag.registerRow(headIdxOf(sec.id))(r); }}
                  style={[s.secHead, secDrag.dragging === sec.id && s.dragging]}
                >
                  {/* Floats too, for the same reason as the row's: the
                      section header must not slide sideways as edit opens. */}
                  {edit && (
                    <View
                      testID={`hsec-grip-${sec.payload.name}`}
                      {...secDrag.gripFor(sec.id)}
                      style={[s.gripFloat, s.gripFloatSec, tight && s.gripFloatSecTight]}
                      hitSlop={6}
                    >
                      <WebHitSlop slop={6} />
                      <Text step="keep" style={s.rowGripText}>≡</Text>
                    </View>
                  )}
                  <FoldCaret
                    testID={`hsec-fold-${sec.payload.name}`}
                    open={!folded.has(sec.id)}
                    onPress={() => toggleFold(sec.id)}
                    onLongPress={() => foldAllSections(!folded.has(sec.id))}
                  />
                  {/* A KEY, not a control (the owner, 2026-08-20: "tapping the
                      colour icon shouldn't change colours in the habits page,
                      only through the edit menu colour picker").

                      This was the last cycler in the app. The 2026-08-18
                      migration gave every manager a SwatchTray — pick the
                      colour you want, see them all at once — and this dot
                      kept the old behaviour it replaced: one palette step per
                      tap, on an eleven-pixel target with ten more of slop, so
                      the commonest way to reach it was by accident while
                      aiming at the chevron or the name. Recolouring lives in
                      the section manager's tray now, and nowhere else.

                      pointerEvents none rather than a Pressable with no
                      handler: a bare dot must not swallow a press meant for
                      what it sits between. */}
                  <View
                    testID={`hsec-dot-${sec.payload.name}`}
                    pointerEvents="none"
                    style={[s.secDot, { backgroundColor: sec.payload.color }]}
                  />
                  <Pressable
                    testID={`hsec-name-${sec.payload.name}`}
                    onLongPress={() => setEdit(true)}
                    delayLongPress={350}
                    style={wide ? s.secPillWide : s.secPill}
                  >
                    {/* A phone's tinted pill reaches back round the dot. It is only paint: the name takes the press, where it stands. */}
                    {!wide && (
                      /* The corners of ONE line's pill (its line at this text setting, and 5 above and below), as a folder
                         pill's are: a name on two lines keeps its letters inside them. */
                      <View testID={`hsec-wash-${sec.payload.name}`} pointerEvents="none" style={[s.secPillWash, { backgroundColor: tint(sec.payload.color, '2e'), borderRadius: Math.ceil((list.section.lineHeight * list.scale) / 2) + 5 }]} />
                    )}
                    <Text step="keep" style={[s.secPillText, list.section]} numberOfLines={wide ? undefined : 2}>{sec.payload.name}</Text>
                  </Pressable>
                  <CircleBtn testID={`habit-add-${sec.payload.name}`} glyph="+" label="Add" color={sec.payload.color} size={26} onPress={() => setEditor({ sectionId: sec.id, habit: null })} />
                  <View style={s.secRule} />
                </View>
                {!folded.has(sec.id) && habitsOf(sec.id).length === 0 && (
                  <View>
                    <DropLine slot={drag.liveSlot} at={emptyIdxOf(sec.id)} style={s.dropLine} />
                    <View ref={drag.registerRow(emptyIdxOf(sec.id))} style={s.emptySlot} />
                  </View>
                )}
                {!folded.has(sec.id) &&
                  habitsOf(sec.id).map((h) => (
                    <View key={h.id}>
                      <DropLine slot={drag.liveSlot} at={flatIdxOf(h.id)} style={s.dropLine} />
                      <View
                        ref={drag.registerRow(flatIdxOf(h.id))}
                        style={[
                          s.habitRow,
                          wide && s.habitRowWide,
                          drag.dragIdx !== null && flatIdxOf(h.id) === drag.dragIdx && { opacity: 0.55 },
                        ]}
                      >
                      <View style={[s.nameCol, wide && s.nameColWide, tight && s.nameColTight, narrow && s.nameColNarrow]}>
                        {/* The edit controls FLOAT over the habit rather than
                            taking space in its row — the owner, 2026-08-12: "the
                            icons should appear on top of the habit, the sizes
                            shouldn't have shrunk".
                            
                            Reserving their slots was the first fix and it did
                            stop the row moving, at the cost of a permanently
                            narrower name. This is the Reminders pattern
                            instead, which its own comment already argued for:
                            an absolutely positioned cluster over an opaque
                            background, so nothing reflows and the text it
                            covers is simply not shown.

                            OPAQUE MEANS OPAQUE — the owner, 2026-08-12, asked for
                            these "more opaque", so their background is the
                            page's own and nothing behind it shows. */}
                        {edit && (
                          <View
                            testID="habit-grip"
                            {...drag.handleFor(flatIdxOf(h.id))}
                            style={[s.gripFloat, tight && s.gripFloatTight]}
                            hitSlop={6}
                          >
                            <WebHitSlop slop={6} />
                            <Text step="keep" style={s.rowGripText}>≡</Text>
                          </View>
                        )}
                        {/* Holding a habit no longer starts typing over its
                            name. The owner, 2026-08-11: it "displays pencil edit
                            icons next to the delete icons which goes to this
                            new edit habit screen" — because a habit now has a
                            Frequency too, and an inline field has nowhere to
                            put a second thing. A tap while editing opens the
                            same screen, so the edit pencil and the row agree. */}
                        <Pressable
                          testID="habit-namebox"
                          style={wide ? s.nameBoxWide : [s.nameBox, tight && s.nameBoxTight, narrow && s.nameBoxNarrow]}
                          onPress={() => {
                            if (edit) { setEditor({ sectionId: sec.id, habit: h }); return; }
                            // DOUBLE-CLICK IS THE WAY IN WITH A MOUSE, and I
                            // deleted it: replacing the inline rename with the
                            // editor screen took the double-tap handler with
                            // it, leaving long-press as the only way into edit
                            // mode. Holding a mouse button down for 350ms is
                            // not something anyone does on a desktop, so the
                            // macOS app had no way in at all — the owner, on macOS,
                            // 2026-08-11. The suite has always offered three:
                            // double-click, long-press, or a single tap once
                            // editing.
                            const now = Date.now();
                            if (lastTap.current.id === h.id && now - lastTap.current.at < 300) {
                              setEdit(true);
                              lastTap.current = { id: '', at: 0 };
                              return;
                            }
                            lastTap.current = { id: h.id, at: now };
                          }}
                          onLongPress={() => setEdit(true)}
                          delayLongPress={350}
                        >
                          <Text testID="habit-name" maxFontSizeMultiplier={1.2} step="keep" style={[s.habitName, tight ? s.habitNameTight : narrow ? s.habitNameNarrow : list.habit]} numberOfLines={wide ? 1 : 2}>{h.payload.name}</Text>
                        </Pressable>
                        {edit && (
                          <View style={s.ctrlFloat}>
                            <CircleBtn
                              testID="habit-edit"
                              glyph="✎"
                              label="Edit habit"
                              size={24}
                              onPress={() => setEditor({ sectionId: sec.id, habit: h })}
                            />
                            <ConfirmDelete size={24} onDelete={() => mutate((e) => e.del(h.id))} />
                          </View>
                        )}
                      </View>
                      {days.map((d) => {
                        // An off-schedule day — a weekend for a weekdays
                        // habit. It used to have NO cell at all: "taken out of
                        // the list on weekend days entirely". The owner revised
                        // that on 2026-08-12 — the circle stays, drawn faint,
                        // and can still be ticked, because a weekend run is
                        // still a run. Faint is the whole signal: it says this
                        // one is not asked of you today, and core says an
                        // untouched one costs nothing while a ticked one
                        // counts.
                        const on = ticked(h.id, d);
                        const off = !habitOnScheduleOn(h, d);
                        const future = d > today;
                        return (
                          <View key={d} style={[s.dayCol, wide && s.dayColWide, tight && s.dayColTight]}>
                            <Pressable
                              disabled={future}
                              onPress={() => toggle(h.id, d)}
                              // A tick box is a checkbox, and a bare coloured
                              // square announces nothing. It also gives the
                              // suite the one thing it had no way to read:
                              // whether a cell is ticked.
                              accessibilityRole="checkbox"
                              // `aria-checked`, not accessibilityState: RNW
                              // renders the role and the label from the
                              // latter but drops the CHECKED bit entirely
                              // (verified in the DOM), and RN maps the aria
                              // prop to accessibilityState on the native side.
                              aria-checked={on}
                              accessibilityLabel={`${h.payload.name} — ${d}${off ? ' (not scheduled)' : ''}`}
                              style={[
                                s.tickCell,
                                { backgroundColor: tint(sec.payload.color, '10') },
                                on && { backgroundColor: sec.payload.color, borderColor: sec.payload.color },
                                d === today && s.tickCellToday,
                                future && s.tickCellFuture,
                                off && s.tickCellOff,
                                tight && s.tickCellTight,
                              ]}
                              hitSlop={tight ? 2 : undefined}
                              testID={off ? 'habit-cell-off' : undefined}
                            >
                              {/* The smaller ring keeps the 38 it was tapped by. */}
                              {tight && <WebHitSlop slop={2} />}
                            </Pressable>
                          </View>
                        );
                      })}
                      </View>
                    </View>
                  ))}
              </View>
            ))}
            {secDrag.lineKey === `end:${HFOLDER}` && <View style={s.dropLine} />}
          </>
        )}

        {view === 'month' && (
          <>
            <View style={s.monthGridRow}>
              {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((wd, i) => (
                <Text key={i} style={s.monthHead}>{wd}</Text>
              ))}
              {cells.map((d, i) =>
                d === null ? (
                  <View key={`b${i}`} style={s.monthCell} />
                ) : (
                  <View key={d} style={s.monthCell}>
                    <Text style={[s.monthNum, d === today && s.monthNumToday]}>{Number(d.slice(8))}</Text>
                    <View style={d === today ? s.pieToday : null}>
                      <DayPie future={d > today} shares={sharesFor(d)} />
                    </View>
                  </View>
                ),
              )}
            </View>
            <View style={s.keyRow}>
              {sections.filter((sec) => habitsOf(sec.id).length > 0).map((sec) => (
                <View key={sec.id} style={s.keyItem}>
                  <View style={[s.keyDot, { backgroundColor: sec.payload.color }]} />
                  <Text style={s.keyText}>{sec.payload.name}</Text>
                </View>
              ))}
            </View>
          </>
        )}
        </View>
        </EditExit>
      </Scroll>
      {editor && (
        <HabitEditor
          habit={editor.habit}
          sectionName={sections.find((x) => x.id === editor.sectionId)?.payload.name ?? ''}
          onSave={saveHabit}
          onClose={() => setEditor(null)}
        />
      )}
    </View>
  );
}

const s = themed(() => StyleSheet.create({
  page: { flex: 1, backgroundColor: T.bg },
  // paddingTop 0 — the gap below the divider is TopBar's now (chrome.tsx).
  controlRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 0 },
  segmented: { flexDirection: 'row', backgroundColor: T.surface, borderRadius: 999, padding: ringPad(3), borderWidth: RING, borderColor: T.lineSoft },
  segBtn: { paddingHorizontal: 16, paddingVertical: 6, borderRadius: 999 },
  segOn: { backgroundColor: T.accentSoft },
  // A phone's larger words: the bar and the pager close up, and the pager takes a line of its own where they no longer share one.
  controlRowPhone: { flexWrap: 'wrap', rowGap: 8, columnGap: 8 },
  segBtnPhone: { paddingHorizontal: 12 },
  segText: { color: T.dim, fontSize: 15, fontWeight: '600' },
  segTextOn: { color: T.accent },
  pager: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  pagerLabel: { color: T.text, fontSize: 16, fontWeight: '600', minWidth: 96, textAlign: 'center' },
  pagerPhone: { gap: 6, marginLeft: 'auto' },
  pagerLabelPhone: { minWidth: 0 },
  // 8pt below the divider on every tab. Measured before touching it: 6 on
  // Reminders, 9 on Habits, 11 on Calendar, 16 on Notes. The owner named Habits as
  // closest and a hair tall, so 8 is the target and every screen is tuned to
  // land there rather than to carry the same number in its own style.
  // flexGrow so the content fills the viewport even when the list is short.
  // EditExit's Pressable is flexGrow: 1 INSIDE this, and flexGrow needs a
  // parent with height to grow into — without it the tap-out area ended at
  // the last habit, and a tap on the empty space below did nothing. Verified
  // on a simulator: edit mode would not close. Reminders and Notes have
  // carried this all along; this screen and the calendar panel had not.
  // scroll lives on EditExit, not the scroll container — the wrapper must
  // render identically in and out of edit mode. scrollWrap is the container's.
  scrollWrap: { flexGrow: 1 },
  scroll: { padding: 16, paddingTop: 13, paddingBottom: 48, gap: 16, flexGrow: 1 },
  // Wide: the bar (cap + its 16 padding a side) and the grid (cap, inside the
  // scroll's 16 padding) both centre, so their edges line up at every width.
  controlRowWide: { maxWidth: WEEK_WIDE + 32, width: '100%', alignSelf: 'center', paddingBottom: 4 },
  controlRowWideMonth: { maxWidth: MONTH_WIDE + 32 },
  gridWide: { width: '100%', maxWidth: WEEK_WIDE, alignSelf: 'center' },
  gridWideMonth: { width: '100%', maxWidth: MONTH_WIDE, alignSelf: 'center' },
  headRowWide: { paddingBottom: 4 },
  nameColWide: { flexGrow: 0, flexShrink: 0, flexBasis: NAME_COL_WIDE, width: NAME_COL_WIDE },
  dayColWide: { width: DAY_COL_WIDE },
  habitRowWide: { paddingVertical: 3, borderBottomWidth: 1, borderBottomColor: T.lineSoft },
  // Not selectable: on the web a double click selects the word under it, and react-native-web cancels a press whose text gets
  // selected before the button is let go, so the second press never counted. The same on every name that is double-clicked.
  nameBoxWide: { flex: 1, minWidth: 0, userSelect: 'none', paddingVertical: 8, paddingLeft: 42, paddingRight: 4, alignItems: 'flex-start' },
  secPillWide: { paddingHorizontal: 2, paddingVertical: 4 },
  headRow: { flexDirection: 'row', alignItems: 'flex-end' },
  nameCol: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, paddingRight: 8 },
  dayCol: { width: 44, alignItems: 'center' },
  dayHead: { alignItems: 'center', borderRadius: 10, paddingHorizontal: 6, paddingVertical: 3, minWidth: 34 },
  dayHeadToday: { backgroundColor: T.accentSoft },
  dayHeadText: { color: T.muted, fontSize: 13, fontWeight: '600' },
  dayHeadNum: { color: T.dim, fontSize: 14, fontWeight: '600' },
  dayHeadTextToday: { color: T.accent },
  section: { gap: 8 },
  secHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  // The header's grip hangs to the LEFT of the row rather than over it: there
  // is empty margin there, and nothing to cover.
  gripFloatSec: { left: -22, backgroundColor: 'transparent' },
  // Between the arrow and the name: its center 15 past the arrow's, the name's left edge 26 past it (the head's gap, less these).
  secDot: { width: 11, height: 11, borderRadius: 6, marginLeft: -8.5, marginRight: -4.5, zIndex: 1 },
  // Gives way to the + beside it: a long name wraps to two lines, then ends in an ellipsis.
  secPill: { flexShrink: 1, minWidth: 0, paddingLeft: 2, paddingRight: 14, paddingVertical: 5 },
  secPillWash: { position: 'absolute', left: -18, right: 0, top: 0, bottom: 0 },
  secPillText: { color: T.text, fontWeight: '600' },
  secRule: { flex: 1, height: 1, backgroundColor: T.lineSoft },
  habitRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 4 },
  /**
   * The floating edit controls.
   *
   * They sit ON TOP of the habit's own name box rather than beside it, so the
   * name keeps its full width whether or not edit mode is open and nothing in
   * the row moves as it opens.
   *
   * The first fix reserved slots for these instead. It held the row still —
   * which was the ask — but shrank every habit name permanently to do it, and
   * The owner said so: "the sizes shouldn't have shrunk".
   *
   * The background is the page's own, opaque, so the name never shows
   * through the icons (the owner asked for them "more opaque", 2026-08-12).
   */
  gripFloat: {
    position: 'absolute', left: 0, top: 0, bottom: 0, zIndex: 2,
    width: 26, alignItems: 'center', justifyContent: 'center',
    backgroundColor: T.bg,
    borderTopLeftRadius: 10, borderBottomLeftRadius: 10,
  },
  ctrlFloat: {
    position: 'absolute', right: 8, top: 0, bottom: 0, zIndex: 2,
    flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 6,
    backgroundColor: T.bg,
    borderTopRightRadius: 10, borderBottomRightRadius: 10,
  },
  rowGripText: { color: T.muted, fontSize: 14 },
  dragging: { opacity: 0.55 },
  dropLine: { height: 2, backgroundColor: T.accent, borderRadius: 1, marginVertical: 1 },
  emptySlot: { height: 18 },
  // Plain text, as on the wide page: the left 28 is the edit grip's, so a name never moves or hides under it.
  nameBox: { flex: 1, minWidth: 0, userSelect: 'none', minHeight: 38, paddingLeft: 42, paddingRight: 4, justifyContent: 'center' },
  habitName: { color: T.text },
  // Under 360 wide there is not room for the list's size: the phone's small one, as before.
  habitNameTight: { fontSize: 15, lineHeight: 19 },
  // 375 wide: one size down and the room right of the name given to it, so "Journaling" and "Meditation" stay whole.
  nameColNarrow: { paddingRight: 2 },
  nameBoxNarrow: { paddingRight: 0 },
  habitNameNarrow: { fontSize: 17, lineHeight: 22 },
  // An empty day is the suite's empty ring: 2px, and readable on every theme (the habit's own color at a quarter strength was 1.19:1 on cream).
  tickCell: { width: 38, height: 38, borderRadius: 19, borderWidth: 2, borderColor: T.muted },
  // Under 360 wide: narrower margins, columns and rings, so a name's words fit whole.
  scrollTight: { paddingHorizontal: 8 },
  nameColTight: { gap: 2, paddingRight: 2 },
  dayColTight: { width: 38 },
  dayHeadTight: { paddingHorizontal: 2 },
  tickCellTight: { width: 34, height: 34, borderRadius: 17 },
  nameBoxTight: { paddingLeft: 18, paddingRight: 0 },
  gripFloatTight: { width: 18 },
  gripFloatSecTight: { left: -8 },
  tickCellToday: { borderColor: T.accent, borderWidth: 2 },
  tickCellFuture: { opacity: 0.35 },
  // Faint, not gone: an off-schedule day is still tickable, so it has to look
  // available rather than disabled. Lighter than the future's 0.35, which
  // really is untouchable.
  tickCellOff: { opacity: 0.45 },
  monthGridRow: { flexDirection: 'row', flexWrap: 'wrap' },
  monthHead: { width: `${100 / 7}%`, textAlign: 'center', color: T.muted, fontSize: 11, paddingVertical: 2 },
  monthCell: { width: `${100 / 7}%`, alignItems: 'center', paddingVertical: 6, gap: 3 },
  monthNum: { color: T.dim, fontSize: 11, minWidth: 18, textAlign: 'center', borderRadius: 9, overflow: 'hidden' },
  monthNumToday: { color: T.accentInk, backgroundColor: T.accent, fontWeight: '600' },
  pieToday: { borderWidth: 2, borderColor: T.accent, borderRadius: 19, padding: 1 },
  keyRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 8 },
  keyItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  keyDot: { width: 11, height: 11, borderRadius: 6 },
  keyText: { color: T.dim, fontSize: 12 },
}));
