/**
 * CalMind's wide (desktop-size) layout: WideFrame filled with this app's own
 * sidebar, the section's existing screen, and a detail pane. Quick add sits at
 * the top of the pane when it fits beside the main one (>= 1180 px); otherwise
 * it sits under the section's top bar. The MindSuite bar above the app only
 * switches apps (the owner, 2026-11-21).
 *
 * Layout and wiring only. The sections are the phone's own screens at full
 * width; what is shown is chosen in each section's rainbow menu, as on the
 * phone; quick-add files through addline.ts, the function the Add tab uses.
 *
 * The sidebar is the app's name, search and the four sections, which stay put,
 * and under a thin rule the open section's navigator, which scrolls by itself.
 *
 * The pane beside the main one is a column of cards on a recessed well
 * (PaneCard, panecards.ts): quick add, the section's resting card (Calendar:
 * the selected day; Reminders: Today; Notes: Recently edited), and under it
 * the open item's editor (the owner, 2026-12-27). The resting card stays where
 * it is when an item opens, and the editor's top does not depend on its form;
 * in a short window the editor scrolls inside its card. Each section hands over its own resting card through restpane.ts.
 */
import { RING, ringPad } from '../ring';
import React, { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../Typography';
import { type SearchHit } from '@calmind/core';
import { useStore } from '../store';
import { themed, T } from '../theme';
import { changeDefault, useAddLine, useDefaultChosen, withDefault, type AddKind } from '../addline';
import { calSelectedDay } from '../screens/Calendar';
import { SearchBody } from '../screens/Search';
import { Field, Pill } from '../ui';
import { Dropdown } from './Dropdown';
import { CalendarIcon, PageIcon, TickCircleIcon } from './KindIcons';
import type { Tab } from '../nav';
import { DetailBody, useDetail } from './DetailPane';
import { useToast } from './Toast';
import { BelowTopBar } from '../chrome';
import { guardCards } from './doublepress';
import { navScroll, useNavAsks, useNavigator } from './navpane';
import { useNoteAsks } from './opennote';
import { CARD_SECTIONS, useRestingPane, type CardSection } from './restpane';
import { PaneCard, PaneCardsProvider, PaneWell } from './PaneCard';
import { paneColors } from './panecolors';
import { ADD_ESTIMATE, DAY_MIN, PANE_GAP, PANE_PAD, planPane } from './panecards';
import { SidebarItem, SidebarTitle, WideFrame, useWide, type WideColors } from './WideFrame';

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
 * The card column's own test ids, per section. Spelled `{ testID: '…' }` so the testID
 * sweep (e2e/testids.spec.ts) reads each name.
 */
type PaneId = { testID: string };
const PANE_IDS: Record<CardSection, Record<'well' | 'add' | 'addHead', PaneId> & { editor?: PaneId; editorHead?: PaneId }> = {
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
  // Not `note-…`: Notes' edit mode stays on for a click on an id that starts so. Notes opens no item in the pane.
  notes: {
    well: { testID: 'notes-pane-cards' },
    add: { testID: 'notes-pane-add' },
    addHead: { testID: 'notes-pane-add-head' },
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
  // A note opened, or a section jumped to, from beside the screen shows at once: not under the results of a search.
  const noteAsks = useNoteAsks();
  const navAsks = useNavAsks();
  useEffect(() => { if (noteAsks + navAsks > 0) setQuery(''); }, [noteAsks, navAsks]);
  // Only this section's own, for the frame a tab switch takes. Habits has none.
  const published = useNavigator();
  const nav = published?.section === section ? published : null;
  const { detailBeside } = useWide();
  // A section whose pane beside the main one is a column of cards.
  const cardSection = detailBeside && CARD_SECTIONS.includes(section) ? section as CardSection : null;
  const cardsPane = cardSection !== null;
  const ids = cardSection ? PANE_IDS[cardSection] : null;
  // Only the card this section made: a tab switch must not borrow the last one's.
  const stored = useRestingPane();
  const resting = stored && stored.section === cardSection ? stored : null;
  // Keep the draft as quick add moves between panes and tabs, and the picked
  // kind as it moves between panes on one tab; another tab starts at its own
  // kind (Reminders' Add card is a reminder even after Event on the Calendar).
  const add = useQuickAddState();

  // The pane's height budget: the well's height, the Add card's, and the
  // natural height of the resting card, reported from its content (not its
  // drawn box), so it is the same however short the card is cut and the plan
  // never chases its own output. The open item's form is not measured: nothing
  // may move because of its height.
  const [wellH, setWellH] = useState(0);
  const [addH, setAddH] = useState(ADD_ESTIMATE);
  const [dayNatural, setDayNatural] = useState(DAY_MIN);
  const plan = wellH > 0
    ? planPane({
      avail: wellH - 2 * PANE_PAD,
      gap: PANE_GAP,
      add: addH,
      editor: !!detail.item,
      // Reminders and Notes may have no card, so only the Calendar reserves
      // its day before its screen has handed one over (a reserved card that
      // never draws would squeeze an open editor for a frame).
      day: (resting ? resting.card === null : cardSection !== 'calendar') ? null : { natural: dayNatural },
    })
    : null;

  const quickAdd = <QuickAdd tab={section} onNoteCreated={(id) => { setQuery(''); onNoteCreated(id); }} state={add} paneIds={ids} onHeight={setAddH} />;
  const item = detail.item;
  const editor = item && <DetailBody item={item} />;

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

  // A double-click that began in one card, or on the list, never acts on the rest of the pane (doublepress.ts).
  // For the shell's life: a pane that opens under the first click is there for the second.
  const well = useRef<View | null>(null);
  useEffect(() => (Platform.OS === 'web' ? guardCards(() => well.current as unknown as HTMLElement | null) : undefined), []);

  return (
    <WideFrame
      // The card column is a recessed well; every other pane keeps the surface.
      colors={cardsPane ? { ...colors, surface: paneColors().pane } : colors}
      sidebar={<Sidebar tab={section} onTab={(t) => { setQuery(''); onTab(t); }} query={query} setQuery={setQuery} colors={colors} />}
      // What it lists is the section's own business (navpane.ts).
      navigator={{ key: section, body: nav?.body ?? null, head: nav?.head, scrollRef: navScroll }}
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
        // Three fixed places, empty ones false: that is what keeps it.
        <PaneCardsProvider max={plan?.dayMax} report={setDayNatural}>
          <PaneWell wellRef={well} cards={cardsPane} testID={ids?.well.testID} onHeight={setWellH} ready={!cardsPane || wellH > 0}>
            {cardsPane && quickAdd}
            {resting?.card ?? false}
            {editor ? (
              <PaneCard
                testID={ids?.editor?.testID ?? 'wide-item'}
                variant={cardsPane ? 'card' : 'bare'}
                tone="edit"
                headProps={ids?.editorHead}
                header={<Text accessibilityRole="header" style={s.paneEditTitle}>{detail.item?.type === 'edit' ? 'Editing' : 'Read-only'}</Text>}
                maxHeight={cardsPane ? plan?.editorMax : undefined}
              >
                {editor}
              </PaneCard>
            ) : false}
          </PaneWell>
        </PaneCardsProvider>
      )}
      detailResting={!detail.item}
      onCloseDetail={detail.item?.onClose}
    />
  );
}

function Sidebar({ tab, onTab, query, setQuery, colors }: {
  tab: Section; onTab: (t: Tab) => void; query: string; setQuery: (q: string) => void; colors: WideColors;
}) {
  const { recs } = useStore();
  const openReminders = recs.filter((r) => r.type === 'reminder' && !r.payload.done).length;
  const notes = recs.filter((r) => r.type === 'note').length;
  const count = (k: Section) => (k === 'reminders' ? openReminders : k === 'notes' ? notes : null);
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
        <SidebarItem key={key} large testID={`tab-${key}`} label={label} count={count(key)} active={tab === key && query.trim() === ''}
          onPress={() => onTab(key)} colors={colors} />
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
  // Keep the selection with the draft when the card moves below the top bar.
  const [dest, setDest] = useState<{ kind: AddKind; id: string } | null>(null);
  // It is a one-off: a default chosen for its kind drops it, here or on another device.
  useDefaultChosen((kind) => setDest((d) => (d?.kind === kind ? null : d)));
  return { text, setText, err, setErr, picked, setPicked, dest, setDest };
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
  const { file, calendars, sectionChoices, defaultId } = useAddLine(kind);
  const { dest, setDest } = state;
  const destOptions = (kind === 'event'
    ? calendars.map((c) => ({ id: c.cal.id, label: c.label, color: c.cal.payload.color }))
    : sectionChoices.map((c) => ({ id: c.sec.id, label: c.label, color: c.color }))
  ).map(withDefault(defaultId));
  const destId = destOptions.find((o) => dest?.kind === kind && o.id === dest.id)?.id
    ?? destOptions.find((o) => o.id === defaultId)?.id ?? destOptions[0]?.id ?? null;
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
          placeholder={inPane ? (kind === 'note' ? 'Title' : 'e.g. “dentist Thu 2pm”') : 'Add a reminder or event, like “dentist thu 2pm”'}
          style={[s.addField, inPane && s.paneAddField]}
        />
        <View testID="quick-kind" accessibilityRole="radiogroup" style={s.kindBar}>
          {KINDS.map((k) => {
            const on = kind === k.id;
            const color = on ? T.accent : T.dim;
            const Icon = k.icon;
            return (
              <Pressable
                key={k.id}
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
            );
          })}
        </View>
        {/* Beside the kind buttons, not under them: the Add card's height is budgeted (panecards.ts). */}
        {destOptions.length > 0 && (
          <View style={s.destWrap}>
            <Dropdown
              testID="quick-dest" label={kind === 'event' ? 'Calendar' : 'List'} keyed value={destId} options={destOptions} onPick={(id) => setDest({ kind, id })}
              footer={changeDefault(kind, 'quick-dest')}
            />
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
  resultsHead: { color: T.text, fontSize: 18, fontWeight: '600', paddingVertical: 12 },
  addBar: { paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: T.line, gap: 4 },
  // Notes and Reminders start flush with their headers. Preserve the usual
  // gutter below the Quick Add divider when the field is inline.
  listAddBar: { marginBottom: 10 },
  paneAddBody: { padding: 12, gap: 8 },
  paneAddTitle: { color: T.text, fontSize: 15, fontWeight: '500' },
  paneEditTitle: { color: T.text, fontSize: 13, fontWeight: '500', letterSpacing: 0.8, textTransform: 'uppercase' },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  paneAddRow: { justifyContent: 'space-between' },
  addField: { flexGrow: 1, flexShrink: 1, flexBasis: 280, minWidth: 200, maxWidth: 560, paddingVertical: ringPad(8), fontSize: 14, backgroundColor: T.bg },
  paneAddField: { flexBasis: '100%', minWidth: 0, maxWidth: '100%' },
  // A capsule with the picked kind as a round pill inside it, 2px in on every side.
  kindBar: { flexDirection: 'row', alignItems: 'center', gap: 2, padding: ringPad(2), borderWidth: RING, borderColor: T.line, borderRadius: 999, backgroundColor: T.surface },
  kindBtn: { width: 34, height: 30, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  kindBtnOn: { backgroundColor: T.accentSoft },
  destWrap: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 80, maxWidth: 220 },
  err: { color: T.danger, fontSize: 12 },
  search: { fontSize: 14, paddingVertical: ringPad(7), marginBottom: 8, backgroundColor: T.bg },
}));
