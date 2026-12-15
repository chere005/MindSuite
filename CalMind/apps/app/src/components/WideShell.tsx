/**
 * CalMind's wide (desktop-size) layout: WideFrame filled with this app's own
 * sidebar, the section's existing screen, and a detail pane. Quick add sits
 * above the Calendar's and Reminders' resting cards when the pane fits beside
 * the main one (>= 1180 px); otherwise, and always on Notes, it sits under the
 * section's top bar. The MindSuite bar
 * above the app only switches apps (the owner, 2026-11-21).
 *
 * Layout and wiring only. The sections are the phone's own screens at full
 * width; visibility and list choice write the same synced prefs the calendar
 * picker and folder picker write; quick-add files through addline.ts, the
 * function the Add tab uses.
 *
 * The Calendar's pane beside the grid is a column of cards on a recessed well
 * (PaneCard, panecards.ts): quick add, the open item's editor, the selected
 * day and Coming up. The editor is one more card, not a replacement for the
 * others; only a pane too short for their minimums drops Coming up, then the
 * day, never while there is room. Reminders has the same column (the owner,
 * 2026-11-28): quick add, the open reminder, Today and Coming up. Each section
 * hands its own two resting cards through restpane.ts; the planner is one.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { prefsPut, type Rec, type SearchHit } from '@calmind/core';
import { useStore } from '../store';
import { themed, T } from '../theme';
import { useAddLine, type AddKind } from '../addline';
import { calSelectedDay } from '../screens/Calendar';
import { SearchBody } from '../screens/Search';
import { Field, Pill } from '../ui';
import { Dropdown } from './Dropdown';
import { CalendarIcon, PageIcon, TickCircleIcon } from './KindIcons';
import type { Tab } from '../nav';
import { useCalendarView } from './CalendarPick';
import { useFolderView } from './FolderPick';
import { DetailBody, useDetail } from './DetailPane';
import { useToast } from './Toast';
import { BelowTopBar } from '../chrome';
import { CARD_SECTIONS, useRestingPane, type CardSection } from './restpane';
import { PaneCard, PaneCardsProvider, PaneWell } from './PaneCard';
import { paneColors } from './panecolors';
import { ADD_ESTIMATE, DAY_MIN, EDITOR_MIN, PANE_GAP, PANE_PAD, UPCOMING_MIN, planPane, upcomingMin } from './panecards';
import { SidebarItem, SidebarLabel, SidebarTitle, WideFrame, useWide, type WideColors } from './WideFrame';

/** The sidebar's search field, so the account menu's Search can focus it. */
const searchField: { current: TextInput | null } = { current: null };
export function focusSidebarSearch() {
  // After the account menu has closed and handed focus back to its button.
  setTimeout(() => searchField.current?.focus(), 60);
}

type Section = Exclude<Tab, 'add'>;
const SECTIONS: { key: Section; label: string }[] = [
  { key: 'reminders', label: 'Reminders' },
  { key: 'calendar', label: 'Calendar' },
  { key: 'notes', label: 'Notes' },
  { key: 'habits', label: 'Habits' },
];

/**
 * The card column's own test ids, per section: the Calendar's predate the
 * Reminders' and its specs hold them. Spelled `{ testID: '…' }` so the testID
 * sweep (e2e/testids.spec.ts) reads each name.
 */
const PANE_IDS: Record<CardSection, Record<'well' | 'add' | 'addHead' | 'editor' | 'editorHead', { testID: string }>> = {
  calendar: {
    well: { testID: 'cal-pane-cards' },
    add: { testID: 'cal-pane-add' },
    addHead: { testID: 'cal-pane-add-head' },
    editor: { testID: 'cal-pane-editor' },
    editorHead: { testID: 'cal-pane-editor-head' },
  },
  reminders: {
    well: { testID: 'rem-pane-cards' },
    add: { testID: 'rem-pane-add' },
    addHead: { testID: 'rem-pane-add-head' },
    editor: { testID: 'rem-pane-editor' },
    editorHead: { testID: 'rem-pane-editor-head' },
  },
};

/** WideFrame's palette, read off the live theme on every render. */
function wideColors(): WideColors {
  return {
    background: T.bg, sidebar: T.surface, surface: T.surface, line: T.line,
    text: T.text, dim: T.dim, accent: T.accent, selected: T.accentSoft, selectedText: T.text,
  };
}

export function WideShell({ tab, onTab, main, onNoteCreated, onOpenHit }: {
  tab: Tab;
  onTab: (t: Tab) => void;
  main: React.ReactNode;
  onNoteCreated: (id: string) => void;
  onOpenHit: (hit: SearchHit) => void;
}) {
  const colors = wideColors();
  const detail = useDetail();
  const [query, setQuery] = useState('');
  const searching = query.trim() !== '';
  const section: Section = tab === 'add' ? 'calendar' : tab;
  const { detailBeside } = useWide();
  // A section whose pane beside the main one is a column of cards.
  const cardSection = detailBeside && CARD_SECTIONS.includes(section) ? section as CardSection : null;
  const cardsPane = cardSection !== null;
  const ids = cardSection ? PANE_IDS[cardSection] : null;
  // Only the cards this section made: a tab switch must not borrow the last one's.
  const stored = useRestingPane();
  const resting = stored && stored.section === cardSection ? stored : null;
  // Keep the draft as quick add moves between panes and tabs, and the picked
  // kind as it moves between panes on one tab; another tab starts at its own
  // kind (Reminders' Add card is a reminder even after Event on the Calendar).
  const add = useQuickAddState();

  // The pane's height budget: the well's height, the Add card's, and the
  // natural height of the open item, the day and Coming up, each reported by
  // its card from its content (not its drawn box), so it is the same however
  // short the card is cut and the plan never chases its own output. A short
  // item (a reminder, a read-only event) then reserves only what it needs,
  // and the day and Coming up stay beside it while they fit.
  const [wellH, setWellH] = useState(0);
  const [addH, setAddH] = useState(ADD_ESTIMATE);
  // The last item's, until the one just opened has been measured: a better
  // guess than the event form's full minimum, and corrected a frame later.
  const [editorNatural, setEditorNatural] = useState<number | null>(null);
  const [nat, setNat] = useState<{ day?: number; upcoming?: number }>({});
  const report = useCallback((id: 'day' | 'upcoming', n: number) => {
    setNat((p) => (p[id] === n ? p : { ...p, [id]: n }));
  }, []);
  // Coming up's measured minimum (PaneMinMark), and the section whose card measured it. It outlives the card: a card
  // hidden because its measured minimum does not fit must not come back on the unmeasured 132 (which cuts its second
  // row with Windows fonts), be measured, hide again, and so on as the window changes.
  const [upMeasured, setUpMeasured] = useState<{ section: CardSection; h: number } | null>(null);
  const sectionRef = useRef(cardSection);
  sectionRef.current = cardSection;
  const reportMin = useCallback((id: 'day' | 'upcoming', n: number) => {
    const at = sectionRef.current;
    if (id !== 'upcoming' || !at) return;
    setUpMeasured((p) => (p && p.section === at && p.h === n ? p : { section: at, h: n }));
  }, []);
  const plan = wellH > 0
    ? planPane({
      avail: wellH - 2 * PANE_PAD,
      gap: PANE_GAP,
      add: addH,
      editor: detail.item ? { min: EDITOR_MIN, natural: editorNatural } : null,
      // Reminders may have no Today card, so only the Calendar reserves its day
      // card before its screen has handed one over (a reserved card that never
      // draws would squeeze an open editor for a frame).
      day: (resting ? resting.day === null : cardSection !== 'calendar') ? null : { min: DAY_MIN, natural: nat.day ?? DAY_MIN },
      upcoming: resting?.upcoming ? { min: upcomingMin(upMeasured && upMeasured.section === cardSection ? upMeasured.h : null), natural: nat.upcoming ?? UPCOMING_MIN } : null,
    })
    : null;

  const quickAdd = <QuickAdd tab={section} onNoteCreated={onNoteCreated} state={add} paneIds={ids} onHeight={setAddH} />;
  const item = detail.item;
  const editor = item && ((onContent: (h: number) => void) => <DetailBody item={item} onContent={onContent} />);

  // Esc closes the pane (web), unless a picker or menu window is open over it.
  // One listener for the screen's life, reading the CURRENT close through a
  // ref: a listener attached when the pane opens lands after the paint that
  // shows it, so an Esc pressed in between was lost.
  const closeRef = useRef(detail.item?.onClose);
  closeRef.current = detail.item?.onClose;
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || !closeRef.current) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      closeRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  return (
    <WideFrame
      // The card column is a recessed well; every other pane keeps the surface.
      colors={cardsPane ? { ...colors, surface: paneColors().pane } : colors}
      sidebar={<Sidebar tab={section} onTab={(t) => { setQuery(''); onTab(t); }} query={query} setQuery={setQuery} colors={colors} />}
      main={
        <View style={s.main}>
          {searching && (
            <View testID="wide-search-results" style={s.results}>
              <Text style={s.resultsHead}>Search results for “{query.trim()}”</Text>
              <SearchBody query={query} onOpen={(hit) => { setQuery(''); onOpenHit(hit); }} />
            </View>
          )}
          {/* Kept mounted under the results, so a section does not lose its
              place (an open day, a half-typed edit) to a search. */}
          <View style={[s.screen, searching && s.hidden]}>
            <BelowTopBar.Provider value={cardsPane || section === 'habits' ? null : quickAdd}>{main}</BelowTopBar.Provider>
          </View>
        </View>
      }
      detail={(cardsPane || editor) && (
        // One tree for the pane whether it is a column of cards or just the
        // open item: the item keeps its place when the window crosses
        // 1180 px, and the form inside it is not remounted.
        <PaneCardsProvider max={{ day: plan?.dayMax, upcoming: plan?.upcomingMax }} report={report} reportMin={reportMin}>
          <PaneWell cards={cardsPane} testID={ids?.well.testID} onHeight={setWellH} ready={!cardsPane || wellH > 0}>
            {cardsPane && quickAdd}
            {editor ? (
              <PaneCard
                testID={ids ? ids.editor.testID : 'wide-item'}
                variant={cardsPane ? 'card' : 'bare'}
                tone="edit"
                headProps={ids?.editorHead ?? PANE_IDS.calendar.editorHead}
                header={<Text accessibilityRole="header" style={s.paneEditTitle}>{detail.item?.type === 'edit' ? 'Editing' : 'Read-only'}</Text>}
                maxHeight={cardsPane ? plan?.editorMax : undefined}
                onNatural={cardsPane ? setEditorNatural : undefined}
              >
                {editor}
              </PaneCard>
            ) : false}
            {cardsPane && plan?.showDay ? resting?.day : false}
            {cardsPane && plan?.showUpcoming ? resting?.upcoming : false}
          </PaneWell>
        </PaneCardsProvider>
      )}
      detailResting={!detail.item}
      onCloseDetail={detail.item?.onClose}
    />
  );
}

function Swatch({ color, on }: { color: string; on: boolean }) {
  return <View style={[s.swatch, { borderColor: color }, on && { backgroundColor: color }]} />;
}

function Sidebar({ tab, onTab, query, setQuery, colors }: {
  tab: Section; onTab: (t: Tab) => void; query: string; setQuery: (q: string) => void; colors: WideColors;
}) {
  const { recs, mutate, sharedPartnerLabel } = useStore();
  const cal = useCalendarView();
  const rem = useFolderView('reminders');
  const openReminders = recs.filter((r): r is Rec<'reminder'> => r.type === 'reminder' && !r.payload.done);
  const notes = recs.filter((r) => r.type === 'note').length;
  const count = (k: Section) => (k === 'reminders' ? openReminders.length : k === 'notes' ? notes : null);
  const setCal = (next: Parameters<typeof prefsPut>[2]) => mutate((e) => e.put(prefsPut(recs, 'calendar', next)));
  const setRem = (next: Parameters<typeof prefsPut>[2]) => mutate((e) => e.put(prefsPut(recs, 'reminders', next)));
  const shown = new Set(cal.visible.map((c) => c.id));
  const shownShared = new Set(cal.visibleShared.map((c) => c.id));
  const shownSubs = new Set(cal.visibleSubs.map((c) => c.id));
  const ro = <View style={[s.tag, { borderColor: T.gold }]}><Text style={s.tagText}>Read-only</Text></View>;
  return (
    <>
      <SidebarTitle title="CalMind" colors={colors} />
      <Field
        testID="wide-search"
        {...({ ref: (el: TextInput | null) => { searchField.current = el; } } as object)}
        accessibilityLabel="Search"
        value={query}
        onChangeText={setQuery}
        onKeyPress={(e) => { if ((e.nativeEvent as { key?: string }).key === 'Escape') setQuery(''); }}
        placeholder="Search reminders, events, notes"
        style={s.search}
      />
      {SECTIONS.map(({ key, label }) => (
        <SidebarItem key={key} testID={`tab-${key}`} label={label} count={count(key)} active={tab === key && query.trim() === ''}
          onPress={() => onTab(key)} colors={colors} />
      ))}

      <SidebarLabel label="Calendars" colors={colors} />
      {cal.calendars.map((c) => {
        const on = shown.has(c.id);
        return (
          <SidebarItem key={c.id} testID={`side-cal-${c.payload.name}`} label={c.payload.name} colors={colors}
            leading={<Swatch color={c.payload.color} on={on} />}
            onPress={() => setCal({ hidden: on ? [...cal.hidden, c.id] : cal.hidden.filter((id) => id !== c.id), lastView: 'all' })} />
        );
      })}
      {cal.sharedCals.map((c) => {
        const on = shownShared.has(c.id);
        return (
          <SidebarItem key={c.id} testID={`side-cal-${c.payload.name}`} label={`${sharedPartnerLabel ?? ''} · ${c.payload.name}`} colors={colors}
            leading={<Swatch color={c.payload.color} on={on} />}
            onPress={() => setCal({ hiddenShared: on ? [...cal.hiddenShared, c.id] : cal.hiddenShared.filter((id) => id !== c.id) })} />
        );
      })}
      {cal.subs.map((c) => {
        const on = shownSubs.has(c.id);
        return (
          <SidebarItem key={c.id} testID={`side-cal-${c.payload.name}`} label={c.payload.name} colors={colors} trailing={ro}
            leading={<Swatch color={c.payload.color} on={on} />}
            onPress={() => setCal({ hiddenSubs: on ? [...cal.hiddenSubs, c.id] : cal.hiddenSubs.filter((id) => id !== c.id) })} />
        );
      })}

      <SidebarLabel label="Reminder lists" colors={colors} />
      <SidebarItem testID="side-list-all" label="All lists" colors={colors} active={tab === 'reminders' && rem.view === 'all' && query.trim() === ''}
        onPress={() => { setRem({ lastView: 'all', hidden: [], hiddenShared: [] }); onTab('reminders'); }} />
      {rem.folders.map((f) => (
        <SidebarItem key={f.id} testID={`side-list-${f.payload.name}`} label={f.payload.name} colors={colors}
          count={openReminders.filter((r) => r.payload.folderId === f.id).length}
          active={tab === 'reminders' && rem.view === f.id && query.trim() === ''}
          leading={<Swatch color={f.payload.color} on />}
          onPress={() => {
            // The folder picker's own write: this folder alone, on Reminders.
            setRem({ lastView: f.id, hidden: rem.folders.filter((x) => x.id !== f.id).map((x) => x.id), hiddenShared: rem.sharedFolders.map((x) => x.id) });
            onTab('reminders');
          }} />
      ))}
    </>
  );
}

const KINDS: { id: AddKind; label: string; icon: React.ComponentType<{ size?: number; color?: string }> }[] = [
  { id: 'event', label: 'Event', icon: CalendarIcon },
  { id: 'reminder', label: 'Reminder', icon: TickCircleIcon },
  { id: 'note', label: 'Note', icon: PageIcon },
];

type QuickAddState = ReturnType<typeof useQuickAddState>;
function useQuickAddState() {
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  // The kind picked by hand, and the section it was picked on.
  const [picked, setPicked] = useState<{ kind: AddKind; tab: Section } | null>(null);
  return { text, setText, err, setErr, picked, setPicked };
}

/**
 * The Add tab, as a field: the same line, parsed and filed by the same
 * function (addline.ts), with the kind a click away.
 */
function QuickAdd({ tab, onNoteCreated, state, paneIds, onHeight }: {
  tab: Section; onNoteCreated: (id: string) => void; state: QuickAddState;
  /** Set when quick add is the card column's Add card, with that column's ids. */
  paneIds: (typeof PANE_IDS)[CardSection] | null;
  onHeight?: (h: number) => void;
}) {
  const inPane = paneIds !== null;
  const toast = useToast();
  const { text, setText, err, setErr, picked, setPicked } = state;
  const kind: AddKind = picked && picked.tab === tab ? picked.kind : tab === 'reminders' ? 'reminder' : tab === 'notes' ? 'note' : 'event';
  const { file, calendars, sectionChoices } = useAddLine(kind);
  // The destination picked by hand, for the kind it was picked on: a calendar
  // for an event, a list · section for a reminder or note. Null = the app's
  // default, which is what the field filed into before there was a picker.
  const [dest, setDest] = useState<{ kind: AddKind; id: string } | null>(null);
  const destId = dest && dest.kind === kind ? dest.id : null;
  const destOptions = kind === 'event'
    ? calendars.map((c) => ({ id: c.cal.id, label: c.label, color: c.cal.payload.color }))
    : sectionChoices.map((c) => ({ id: c.sec.id, label: c.label, color: c.color }));
  const destValue = destOptions.some((o) => o.id === destId) ? destId : destOptions[0]?.id ?? null;
  const submit = () => {
    const res = file({ kind, text, destId, date0: tab === 'calendar' ? calSelectedDay() : null });
    if (!res.ok) { if (res.err) setErr(res.err); return; }
    setText('');
    setErr('');
    toast(`Added ${kind}`);
    if (res.noteId) onNoteCreated(res.noteId);
  };
  const form = (
    <>
      <View style={[s.addRow, inPane && s.paneAddRow]}>
        <Field
          testID="quick-add"
          accessibilityLabel="Quick add"
          value={text}
          onChangeText={(v) => { setText(v); setErr(''); }}
          onSubmitEditing={submit}
          placeholder={inPane ? 'e.g. “dentist Thu 2pm”' : 'Add a reminder or event, like “dentist thu 2pm”'}
          style={[s.addField, inPane && s.paneAddField]}
        />
        <View testID="quick-kind" accessibilityRole="radiogroup" style={s.kindBar}>
          {KINDS.map((k, i) => {
            const on = kind === k.id;
            const color = on ? T.accent : T.dim;
            const Icon = k.icon;
            return (
              <React.Fragment key={k.id}>
                {i > 0 && <View style={s.kindDivider} />}
                <Pressable
                  testID={`quick-kind-${k.id}`}
                  accessibilityRole="radio"
                  aria-checked={on}
                  accessibilityLabel={k.label}
                  // RNW drops `title`; set the web hover title on the node.
                  ref={(el) => { (el as unknown as { setAttribute?: (n: string, v: string) => void } | null)?.setAttribute?.('title', k.label); }}
                  onPress={() => setPicked({ kind: k.id, tab })}
                  style={[s.kindBtn, on && s.kindBtnOn]}
                >
                  <Icon size={18} color={color} />
                </Pressable>
              </React.Fragment>
            );
          })}
        </View>
        {/* Beside the kind buttons, not under them: the Add card's height is budgeted (panecards.ts). */}
        {destOptions.length > 0 && (
          <View style={s.destWrap}>
            <Dropdown testID="quick-dest" value={destValue} options={destOptions} onPick={(id) => setDest({ kind, id })} />
          </View>
        )}
        <Pill testID="quick-add-go" compact primary label="Add" onPress={submit} />
      </View>
      {err !== '' && <Text style={s.err}>{err}</Text>}
    </>
  );
  if (paneIds) {
    return (
      <PaneCard
        testID={paneIds.add.testID}
        headProps={paneIds.addHead}
        onHeight={onHeight}
        header={<Text accessibilityRole="header" style={s.paneAddTitle}>Add {kind}</Text>}
      >
        <View style={s.paneAddBody}>{form}</View>
      </PaneCard>
    );
  }
  return <View testID="quick-add-bar" style={[s.addBar, (tab === 'notes' || tab === 'reminders') && s.listAddBar]}>{form}</View>;
}

const s = themed(() => StyleSheet.create({
  main: { flex: 1, minHeight: 0 },
  screen: { flex: 1, minHeight: 0 },
  hidden: { display: 'none' },
  results: { flex: 1, minHeight: 0, paddingHorizontal: 16 },
  resultsHead: { color: T.text, fontSize: 18, fontWeight: '700', paddingVertical: 12 },
  addBar: { paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: T.line, gap: 4 },
  // Notes and Reminders start flush with their headers. Preserve the usual
  // gutter below the Quick Add divider when the field is inline.
  listAddBar: { marginBottom: 10 },
  paneAddBody: { padding: 12, gap: 8 },
  paneAddTitle: { color: T.text, fontSize: 15, fontWeight: '700' },
  paneEditTitle: { color: T.text, fontSize: 13, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase' },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  paneAddRow: { justifyContent: 'space-between' },
  addField: { flexGrow: 1, flexShrink: 1, flexBasis: 280, minWidth: 200, maxWidth: 560, paddingVertical: 8, fontSize: 14, backgroundColor: T.bg },
  paneAddField: { flexBasis: '100%', minWidth: 0, maxWidth: '100%' },
  kindBar: { flexDirection: 'row', alignItems: 'stretch', borderWidth: 1, borderColor: T.line, borderRadius: 10, backgroundColor: T.surface, overflow: 'hidden' },
  kindBtn: { width: 36, height: 34, alignItems: 'center', justifyContent: 'center' },
  kindBtnOn: { backgroundColor: T.accentSoft },
  kindDivider: { width: 1, backgroundColor: T.line },
  destWrap: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 80, alignItems: 'flex-start' },
  err: { color: T.danger, fontSize: 12 },
  search: { fontSize: 14, paddingVertical: 7, marginBottom: 8, backgroundColor: T.bg },
  swatch: { width: 12, height: 12, borderRadius: 3, borderWidth: 2 },
  tag: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1 },
  tagText: { color: T.dim, fontSize: 11 },
}));
