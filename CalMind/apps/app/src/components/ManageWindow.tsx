/**
 * "Reminders and calendars": the one window that manages both, from either
 * rainbow menu and from the Add card's "Change the default…" (the owner,
 * 2026-12-27). It took over three: the folder manager for reminders (Notes and
 * MealMind keep FolderManager.tsx), the calendar manager, and "Reminder
 * folders", which chose what each folder shows on the calendar.
 *
 * Two columns, each scrolling by itself; in a narrow window one under the
 * other in a single scroll, opened at the one that was asked for. Heading and
 * Done stay put. The rules for names, deleting and order are core's.
 *
 * One thing at a time is open inside it: a row's colours, a row's All / Dated
 * / None, or a name being typed. Escape and a press elsewhere close that
 * first. A folder's choice is stored in the calendar's prefs (`folderModes`),
 * where PlanMind's server and the widget read it.
 */
import { RING, ringPad } from '../ring';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Modal, Platform, Pressable, StyleSheet, View, useWindowDimensions, type ScrollView } from 'react-native';
import { Text } from '../Typography';
import {
  byRecOrd, calendarNameTaken, defaultFor, deleteCalendar, deleteFolder, folderApp, folderMode, folderNameTaken,
  newId, ordBetween, prefsOf, prefsPut, renameCalendar, renameFolder, subSourceLabel,
  type AnyRec, type FolderMode, type Rec,
} from '@calmind/core';
import { useStore } from '../store';
import { APP_PALETTES, APP_PALETTES_SHARED, T, themed } from '../theme';
import { Backdrop, CircleBtn, ConfirmDelete, fadeIn, Field, MODAL_FADE, Pill, Scroll, useEscape, WebHitSlop } from '../ui';
import { CalendarImport } from './CalendarImport';
import { useCalendarView } from './CalendarPick';
import { guardWindows } from './doublepress';
import { Dropdown } from './Dropdown';
import { FolderManager } from './FolderManager';
import { useFolderView } from './FolderPick';
import { CalGlyph } from './KindIcons';
import { closeManage, defaultPicked, useManageAsk, type ManageAsk } from './managestore';
import { ordForMove, useRowDrag, type RowDrag } from './rowdrag';
import { placeIn } from './scrollplace';
import { SwatchTray } from './SwatchTray';
import { focusLater, focusOn, keepFocus } from './windowfocus';

/** Draws the window that was asked for, and gives the focus back when it closes. Mounted once, beside the page. */
export function ManageHost() {
  const ask = useManageAsk();
  const last = useRef<ManageAsk | null>(null);
  useEffect(() => {
    // The rainbow button stands for an Add card that has gone meanwhile (the window was narrowed).
    if (!ask && last.current) focusLater(last.current.from, 'pick-reminders', 'pick-calendar', 'pick-notes');
    last.current = ask;
  }, [ask]);
  useEffect(() => closeManage, []);
  useEffect(() => (Platform.OS === 'web' ? guardWindows() : undefined), []);
  if (!ask) return null;
  return ask.what === 'notes'
    ? <><FoldersShown app="notes" /><FolderManager app="notes" onClose={closeManage} /></>
    : <><FoldersShown app="reminders" /><CalendarsShown /><ManageWindow column={ask.what} /></>;
}

/** Deleting the last thing a page still shows brings that page back to All, not to a blank with all the rest hidden. */
function useNeverBlank(app: 'reminders' | 'notes' | 'calendar', { gone, visible, visibleShared }: { gone: boolean; visible: AnyRec[]; visibleShared: AnyRec[] }) {
  const { recs, mutate } = useStore();
  const before = useRef<string[]>([]);
  useEffect(() => {
    const was = before.current;
    // A partner's still show whatever is deleted here.
    before.current = visibleShared.length > 0 ? [] : visible.map((r) => r.id);
    const left = was.length > 0 && !recs.some((r) => was.includes(r.id));
    // Nothing there at all is a sign-out.
    if (recs.length === 0 || !(gone || left)) return;
    mutate((e) => e.put(prefsPut(recs, app, { lastView: 'all', hidden: [], hiddenShared: [], ...(app === 'calendar' ? { hiddenSubs: [] } : {}) })));
  });
}
function FoldersShown({ app }: { app: 'reminders' | 'notes' }) { useNeverBlank(app, useFolderView(app)); return null; }
function CalendarsShown() {
  const view = useCalendarView();
  useNeverBlank('calendar', { ...view, visible: [...view.visible, ...view.visibleSubs] });
  return null;
}

type Scroller = ScrollView;
/** Under this the columns stand one over the other. */
const TWO_COLUMNS = 740;
const MODES: [FolderMode, string][] = [['all', 'All'], ['dated', 'Dated'], ['none', 'None']];
/** The All / Dated / None menu's height at the phone's text size, for whether it fits under its button. */
const MODE_MENU = 150;

/** What is open on one row: `up` when the menu goes over its button. */
type Pop = { id: string; what: 'colors' | 'mode'; up?: boolean };
type Named = Rec<'folder'> | Rec<'calendar'> | Rec<'calsub'>;

function ManageWindow({ column }: { column: 'reminders' | 'calendars' }) {
  const { recs, mutate, sharedRecs, sharedPartner, sharedPartnerLabel } = useStore();
  const { calendars, subs, sharedCals } = useCalendarView();
  const { width, height } = useWindowDimensions();
  const stacked = width < TWO_COLUMNS;

  const isFolder = (r: AnyRec): r is Rec<'folder'> => r.type === 'folder' && folderApp(r.payload) === 'reminders';
  const folders = recs.filter(isFolder).sort(byRecOrd);
  const sharedFolders = sharedPartner ? sharedRecs.filter(isFolder).sort(byRecOrd) : [];
  const sections = recs.filter((r): r is Rec<'section'> => r.type === 'section').sort(byRecOrd);
  const lists = folders.flatMap((f) => sections.filter((x) => x.payload.folderId === f.id)
    .map((x) => ({ id: x.id, label: `${f.payload.name} · ${x.payload.name}`, color: f.payload.color })));
  const defaultList = defaultFor(recs, 'reminder');
  const defaultFolder = sections.find((x) => x.id === defaultList)?.payload.folderId;
  const defaultCalendar = defaultFor(recs, 'event');
  const modes = prefsOf(recs, 'calendar').folderModes ?? {};

  const [err, setErr] = useState('');
  const errTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(errTimer.current), []);
  const flash = (m: string) => {
    clearTimeout(errTimer.current);
    setErr(m);
    errTimer.current = setTimeout(() => setErr(''), 3000);
  };
  /** Says why when it is refused, and whether it was done. */
  const put = (res: { put: AnyRec[] } | { error: string }): boolean => {
    if ('error' in res) { flash(res.error); return false; }
    mutate((e) => res.put.forEach((r) => e.put(r)));
    return true;
  };
  const setPrefs = (app: 'reminders' | 'calendar', next: Parameters<typeof prefsPut>[2]) => mutate((e) => e.put(prefsPut(recs, app, next)));

  // What is open inside.
  const [pop, setPop] = useState<Pop | null>(null);
  const popHost = useRef<View | null>(null);
  useEffect(() => {
    if (!pop || Platform.OS !== 'web') return;
    const away = (ev: Event) => {
      const at = ev.target as Element;
      // A press on the backdrop closes it there, and nothing else.
      if (!(popHost.current as unknown as HTMLElement | null)?.contains(at) && !at.closest?.('[data-testid="manage-backdrop"]')) setPop(null);
    };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('focusin', away, true);
    return () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('focusin', away, true); };
  }, [pop]);

  // The name being typed. The ref is what counts: a blur can arrive after Escape has dropped it.
  const typing = useRef<{ id: string; text: string } | null>(null);
  const [, setTyped] = useState(0);
  const type = (next: { id: string; text: string } | null) => { typing.current = next; setTyped((n) => n + 1); };
  /** Keeps the name being typed; every way out of its field but Escape comes here. False when it was refused. */
  const keep = (): boolean => {
    const at = typing.current;
    if (!at) return true;
    type(null);
    const text = at.text.trim();
    const r = [...folders, ...calendars, ...subs].find((x) => x.id === at.id);
    if (!r || text === '' || text === r.payload.name) return true;
    if (r.type === 'folder') return put(renameFolder(recs, r.id, text));
    if (r.type === 'calendar') return put(renameCalendar(recs, r.id, text));
    return put({ put: [{ ...r, payload: { ...r.payload, name: text } }] });
  };
  /** A refused name keeps the window open, which says why. */
  const leave = () => { if (keep()) closeManage(); };

  const escape = () => {
    if (typing.current) {
      const { id } = typing.current;
      type(null);
      focusOn(`mgr-name-${id}`);
    } else if (pop) setPop(null);
    else closeManage();
  };

  // The keyboard starts at the asked column's default, and stays in the window whatever goes away under it.
  const card = useRef<View | null>(null);
  useEscape(true, card, escape);
  const page = useRef<Scroller | null>(null);
  const left = useRef<Scroller | null>(null);
  const right = useRef<Scroller | null>(null);
  const rightTop = useRef<View | null>(null);
  useLayoutEffect(() => {
    if (Platform.OS === 'web' && column === 'calendars' && stacked) toCalendars();
  }, []);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const start = () => focusOn(`mgr-default-${column}`, 'mgr-close');
    start();
    // Again once the menu it came from has handed the focus back to its button.
    const again = setTimeout(() => {
      const el = card.current as unknown as HTMLElement | null;
      if (!el?.contains(document.activeElement)) start();
    }, 0);
    const drop = keepFocus(card.current as unknown as HTMLElement);
    return () => { clearTimeout(again); drop(); };
  }, []);
  function toCalendars() {
    const scroll = page.current;
    if (scroll && rightTop.current) placeIn(scroll, [['', rightTop.current]], ({ spots }) => scroll.scrollTo({ y: spots[0]!.top, animated: false }));
  }
  // A native view has no place before its first layout.
  const nativeStart = useRef(Platform.OS !== 'web' && column === 'calendars' && stacked);

  const folderDrag = useOrder(folders, (item, ord) => mutate((e) => e.put({ ...item, payload: { ...item.payload, ord } })));
  const calendarDrag = useOrder(calendars, (item, ord) => mutate((e) => e.put({ ...item, payload: { ...item.payload, ord } })));

  const addFolder = (name: string) => {
    if (folderNameTaken(recs, 'reminders', name)) { flash('that name is taken'); return; }
    const pal = APP_PALETTES.reminders;
    mutate((e) => e.put({
      id: newId(), type: 'folder', updated: 0,
      payload: { name, color: pal[folders.length % pal.length]!, ord: ordBetween(folders.at(-1)?.payload.ord ?? null, null), app: 'reminders' },
    }));
  };
  const addCalendar = (name: string) => {
    if (calendarNameTaken(recs, name)) { flash('that name is taken'); return; }
    const pal = APP_PALETTES.calendar;
    mutate((e) => e.put({
      id: newId(), type: 'calendar', updated: 0,
      payload: { name, color: pal[calendars.length % pal.length]!, ord: ordBetween(calendars.at(-1)?.payload.ord ?? null, null) },
    }));
  };
  /** My own colour for something of the partner's: in my prefs, from the lighter palette, their data untouched. */
  const sharedColor = (app: 'reminders' | 'calendar', id: string, hex: string) =>
    setPrefs(app, { sharedColors: { ...prefsOf(recs, app).sharedColors, [`@${sharedPartner}:${id}`]: hex } });

  const colors = (r: Named, palette: readonly string[], onPick: (hex: string) => void, testID?: string) => {
    const open = pop?.id === r.id && pop.what === 'colors';
    return (
      <View ref={open ? popHost : undefined} style={open && s.lifted}>
        <SwatchTray beside testID={testID} label={`Color of ${r.payload.name}`} palette={palette} color={r.payload.color} open={open}
          onOpen={(on) => setPop(on ? { id: r.id, what: 'colors' } : null)} onPick={onPick} />
      </View>
    );
  };
  const mode = (f: Rec<'folder'>, scroller: { current: Scroller | null }) => {
    const open = pop?.id === f.id && pop.what === 'mode';
    return (
      <View ref={open ? popHost : undefined} style={open && s.lifted}>
        <ModeButton name={f.payload.name} mode={folderMode(f.payload, f.id, modes)} open={open} up={!!pop?.up}
          onPress={(button) => {
            const scroll = (stacked ? page : scroller).current;
            if (open || !scroll) { setPop(null); return; }
            // Over the button when there is no room under it: in the column, whose end would cut it, or on screen. What is
            // still out of sight then is scrolled to.
            placeIn(scroll, [['', button]], ({ spots, offset, view }) => placeIn(scroller.current!, [['', button]], ({ spots: inColumn, content }) => {
              const { top, height: tall } = inColumn[0]!;
              const over = spots[0]!.top - offset;
              const under = view - over - tall;
              const up = content - top - tall < MODE_MENU || (under < MODE_MENU && over >= MODE_MENU);
              const short = MODE_MENU - (up ? over : under);
              if (short > 0) scroll.scrollTo({ y: offset + (up ? -short : short), animated: false });
              setPop({ id: f.id, what: 'mode', up });
            }));
          }}
          onPick={(next) => { setPrefs('calendar', { folderModes: { ...modes, [f.id]: next } }); setPop(null); }} />
      </View>
    );
  };
  const title = (r: Named, tag: boolean) => (typing.current?.id === r.id ? (
    <Field
      value={typing.current.text}
      onChangeText={(text) => type({ id: r.id, text })}
      accessibilityLabel={`New name for ${r.payload.name}`}
      autoFocus
      style={s.renameField}
      onBlur={() => { if (typing.current?.id === r.id) keep(); }}
      onSubmitEditing={() => { focusOn(`mgr-name-${r.id}`); keep(); }}
    />
  ) : (
    <View style={s.nameCell}>
      <Text style={s.name} numberOfLines={2}>{r.payload.name}</Text>
      {tag && <Text testID="mgr-default-tag" style={s.tag}>Default</Text>}
    </View>
  ));
  const pencil = (r: Named) => (
    <CircleBtn testID={`mgr-name-${r.id}`} glyph="✎" label={`Rename ${r.payload.name}`} size={26}
      onPress={() => {
        const own = typing.current?.id === r.id;
        keep();
        // A row's own pencil ends its typing, as Enter does.
        if (own) focusOn(`mgr-name-${r.id}`); else type({ id: r.id, text: r.payload.name });
      }} />
  );
  // What is open on a row lies over what follows it: the row in its list, and the list in its column, since a view's
  // place in the pile counts only among its sisters.
  const lift = (r: Named) => pop?.id === r.id && s.lifted;
  const rows = (of: Named[]) => [s.rows, of.some((r) => r.id === pop?.id) && s.lifted];
  const owner = <Text style={s.ownerBadge} numberOfLines={1}>{sharedPartnerLabel}</Text>;

  const scrollBox = [s.scroller, stacked && s.scrollerFlat];
  // The keyboard covers the lower half of a phone: the one that scrolls keeps the field above it, and a press on a control works
  // at once. A browser does both itself.
  const aboveKeyboard = (scrolls: boolean) => (Platform.OS === 'web' ? null : { automaticallyAdjustKeyboardInsets: scrolls, keyboardShouldPersistTaps: 'handled' as const });
  return (
    <Modal transparent animationType={MODAL_FADE} onRequestClose={escape}>
      <View style={[s.backdrop, fadeIn]}>
        <Backdrop testID="manage-backdrop" onPress={() => (pop ? setPop(null) : leave())} />
        <View ref={card} testID="manage-window" style={[s.card, stacked ? s.cardStacked : { height: Math.min(height - 32, 780) }]}
          onTouchEnd={() => { if (Platform.OS !== 'web' && pop) setPop(null); }}>
          <View style={s.head}>
            <Text accessibilityRole="header" style={s.h2}>Reminders and calendars</Text>
            <CircleBtn testID="mgr-close" glyph="×" label="Close" size={30} onPress={leave} />
          </View>
          <Scroll ref={page} style={s.pageScroll} contentContainerStyle={stacked ? s.stack : s.columns} {...aboveKeyboard(stacked)}>
            <Scroll ref={left} testID="manage-reminders" style={scrollBox} contentContainerStyle={s.column} nestedScrollEnabled {...aboveKeyboard(!stacked)}>
              <Text accessibilityRole="header" style={s.h3}>Reminders</Text>
              <Default column="reminders" label="Default list for new reminders" value={defaultList} options={lists}
                onPick={(id) => { setPrefs('reminders', { defaultSectionId: id }); defaultPicked('reminder'); }} />
              <NewName placeholder="New folder" label="Add folder" onAdd={addFolder} />
              <View style={rows(folders)}>
                {folders.map((f, i) => (
                  <View key={f.id} style={lift(f)}>
                    {folderDrag.slot === i && <View style={s.dropLine} />}
                    <View testID="mgr-row" ref={folderDrag.registerRow(i)} style={[s.mrow, dragged(folderDrag, i)]}>
                      <View testID="grip" {...folderDrag.handleFor(i)} style={s.grip} hitSlop={8}><WebHitSlop /><Text style={s.gripText}>≡</Text></View>
                      {colors(f, APP_PALETTES.reminders, (hex) => mutate((e) => e.put({ ...f, payload: { ...f.payload, color: hex } })), `mgr-swatch-${f.payload.name}`)}
                      {title(f, f.id === defaultFolder)}
                      {mode(f, left)}
                      {/* The Calendar folder is permanent: it keeps its name and place in the store. */}
                      {f.payload.rideAlong ? <View style={s.noButtons} /> : pencil(f)}
                      {!f.payload.rideAlong && <ConfirmDelete testID="mgr-del" what={f.payload.name} onDelete={() => put(deleteFolder(recs, f.id))} />}
                    </View>
                  </View>
                ))}
                {folderDrag.slot === folders.length && <View style={s.dropLine} />}
              </View>
              {sharedFolders.length > 0 && <Text style={s.label}>Shared with me</Text>}
              {sharedFolders.length > 0 && (
                <View style={rows(sharedFolders)}>
                  {sharedFolders.map((f) => (
                    <View key={f.id} style={[s.mrow, lift(f)]}>
                      {colors(f, APP_PALETTES_SHARED.reminders, (hex) => sharedColor('reminders', f.id, hex), `shared-swatch-${f.payload.name}`)}
                      {title(f, false)}
                      {owner}
                      {mode(f, left)}
                    </View>
                  ))}
                </View>
              )}
              <Text style={s.hint}>All, Dated or None: which of a folder’s reminders show on the calendar.</Text>
              <Text style={s.hint}>Deleting a folder keeps its reminders: they move to the default list.</Text>
            </Scroll>
            <Scroll ref={right} testID="manage-calendars" style={scrollBox} contentContainerStyle={s.column} nestedScrollEnabled {...aboveKeyboard(!stacked)}>
              <View ref={rightTop} collapsable={false} style={stacked && s.second}
                onLayout={() => { if (nativeStart.current) { nativeStart.current = false; toCalendars(); } }}>
                <Text accessibilityRole="header" style={s.h3}>Calendars</Text>
              </View>
              <Default column="calendars" label="Default calendar for new events" value={defaultCalendar}
                options={calendars.map((c) => ({ id: c.id, label: c.payload.name, color: c.payload.color }))}
                onPick={(id) => { setPrefs('calendar', { defaultCalendarId: id }); defaultPicked('event'); }} />
              <NewName placeholder="New calendar" label="Add calendar" onAdd={addCalendar} />
              <View style={rows(calendars)}>
                {calendars.map((c, i) => (
                  <View key={c.id} style={lift(c)}>
                    {calendarDrag.slot === i && <View style={s.dropLine} />}
                    <View testID="mgr-cal-row" ref={calendarDrag.registerRow(i)} style={[s.mrow, dragged(calendarDrag, i)]}>
                      <View {...calendarDrag.handleFor(i)} style={s.grip} hitSlop={8}><WebHitSlop /><Text style={s.gripText}>≡</Text></View>
                      {colors(c, APP_PALETTES.calendar, (hex) => mutate((e) => e.put({ ...c, payload: { ...c.payload, color: hex } })))}
                      {title(c, c.id === defaultCalendar)}
                      {pencil(c)}
                      <ConfirmDelete what={c.payload.name} onDelete={() => put(deleteCalendar(recs, c.id))} />
                    </View>
                  </View>
                ))}
                {calendarDrag.slot === calendars.length && <View style={s.dropLine} />}
              </View>
              <CalendarImport subs={subs} colorOffset={calendars.length + subs.length} />
              <View style={rows(subs)}>
                {subs.map((c) => (
                  <View key={c.id} testID="mgr-sub-row" style={[s.mrow, lift(c)]}>
                    {colors(c, APP_PALETTES.calendar, (hex) => mutate((e) => e.put({ ...c, payload: { ...c.payload, color: hex } })))}
                    {title(c, false)}
                    <Text style={s.subChip}>{subSourceLabel(c.payload)}</Text>
                    {pencil(c)}
                    <ConfirmDelete what={c.payload.name} onDelete={() => mutate((e) => e.del(c.id))} />
                  </View>
                ))}
              </View>
              {sharedCals.length > 0 && <Text style={s.label}>Shared with me</Text>}
              {sharedCals.length > 0 && (
                <View style={rows(sharedCals)}>
                  {sharedCals.map((c) => (
                    <View key={c.id} style={[s.mrow, lift(c)]}>
                      {colors(c, APP_PALETTES_SHARED.calendar, (hex) => sharedColor('calendar', c.id, hex))}
                      {title(c, false)}
                      {owner}
                    </View>
                  ))}
                </View>
              )}
            </Scroll>
          </Scroll>
          <View style={s.foot}>
            <Text testID="mgr-error" accessibilityRole="alert" style={s.err}>{err}</Text>
            <Pill testID="remfolders-done" label="Done" primary onPress={leave} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

/** A list put in order by its grips. */
function useOrder<R extends Rec<'folder'> | Rec<'calendar'>>(list: R[], save: (item: R, ord: string) => void): RowDrag {
  return useRowDrag(list.length, (from, to) => {
    const item = list[from];
    if (item) save(item, ordForMove(list, from, to));
  }, { keyOf: (i) => list[i]?.id ?? null });
}
const dragged = (drag: RowDrag, i: number) => drag.dragIdx === i && { opacity: 0.55, transform: [{ translateY: drag.dragDy }] };

/** Where new ones go: always what a new item would really get, so never a dash. */
function Default({ column, label, value, options, onPick }: {
  column: 'reminders' | 'calendars'; label: string; value: string | null; options: { id: string; label: string; color: string }[]; onPick: (id: string) => void;
}) {
  return (
    <View style={s.default}>
      <Text style={s.label}>{label}</Text>
      <Dropdown testID={`mgr-default-${column}`} gold roomy keyed label={label} value={value} options={options} onPick={onPick} />
    </View>
  );
}

function NewName({ placeholder, label, onAdd }: { placeholder: string; label: string; onAdd: (name: string) => void }) {
  const [name, setName] = useState('');
  const add = () => {
    setName('');
    if (name.trim()) onAdd(name.trim());
  };
  return (
    <View style={s.addRow}>
      {/* The next name can be typed at once: Enter leaves the caret here. */}
      <Field value={name} onChangeText={setName} placeholder={placeholder} accessibilityLabel={placeholder} style={s.addField} blurOnSubmit={false} onSubmitEditing={add} />
      <CircleBtn glyph="+" label={label} color={T.accent} size={34} onPress={add} />
    </View>
  );
}

const Face = ({ mode }: { mode: FolderMode }): ReactNode =>
  (mode === 'all' ? <View style={s.triAll} /> : mode === 'dated' ? <CalGlyph color={T.dim} size={15} /> : <Text style={s.triNone}>✕</Text>);

/** Which of a folder's reminders the calendar shows: the button wears the choice and opens the three. */
function ModeButton({ name, mode, open, up, onPress, onPick }: {
  name: string; mode: FolderMode; open: boolean; up: boolean; onPress: (button: View) => void; onPick: (mode: FolderMode) => void;
}) {
  const button = useRef<View | null>(null);
  const chosen = useRef<View | null>(null);
  useEffect(() => {
    if (open && Platform.OS === 'web') (chosen.current as unknown as HTMLElement | null)?.focus({ preventScroll: true });
  }, [open]);
  return (
    <>
      <Pressable ref={button} testID={`remmode-${name}`} accessibilityRole="button" aria-expanded={open} style={[s.triBtn, open && s.triBtnOpen]} hitSlop={6}
        accessibilityLabel={`${name} on the calendar: ${MODES.find(([m]) => m === mode)![1]}`} onPress={() => { if (button.current) onPress(button.current); }}>
        <Face mode={mode} />
      </Pressable>
      {open && (
        <View style={[s.triMenu, up ? s.triUp : s.triDown]}>
          {MODES.map(([m, words]) => (
            <Pressable key={m} ref={m === mode ? chosen : undefined} testID={`trimode-${m}`} accessibilityRole="button" aria-current={m === mode ? 'true' : undefined}
              style={[s.triOpt, m === mode && s.triOptOn]} onPress={() => onPick(m)}>
              <View style={s.triFace}><Face mode={m} /></View>
              <Text style={s.triOptText}>{words}</Text>
            </Pressable>
          ))}
        </View>
      )}
    </>
  );
}

const s = themed(() => StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: '#000a', alignItems: 'center', justifyContent: 'center', padding: 16 },
  card: { width: '100%', maxWidth: 860, backgroundColor: T.surface, borderWidth: RING, borderColor: T.line, borderRadius: 16 },
  cardStacked: { maxWidth: 480, maxHeight: '92%' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 18, paddingRight: 14, paddingTop: 12, paddingBottom: 8 },
  h2: { flex: 1, color: T.text, fontSize: 20, fontWeight: '600' },
  h3: { color: T.text, fontSize: 17, fontWeight: '600' },
  pageScroll: { flexGrow: 1, flexShrink: 1 },
  stack: { paddingBottom: 4 },
  columns: { flexDirection: 'row', height: '100%' },
  scroller: { flex: 1, minWidth: 0 },
  scrollerFlat: { flexGrow: 0, flexShrink: 0, flexBasis: 'auto' },
  column: { paddingHorizontal: 18, paddingTop: 4, paddingBottom: 16, gap: 12 },
  second: { borderTopWidth: 1, borderTopColor: T.line, paddingTop: 14 },
  default: { alignItems: 'flex-start', gap: 6 },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  addField: { flex: 1, minWidth: 0 },
  rows: { gap: 2 },
  lifted: { zIndex: 2 },
  mrow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  // The room of the two buttons it goes without, so every row's calendar button stands in one line.
  noButtons: { width: 60 },
  grip: { width: 22, alignItems: 'center', justifyContent: 'center' },
  gripText: { color: T.muted, fontSize: 15, userSelect: 'none' },
  dropLine: { height: 2, backgroundColor: T.accent, borderRadius: 1, marginVertical: 1 },
  // The tag stands beside a short name and under a long one.
  nameCell: { flex: 1, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8 },
  name: { color: T.text, fontSize: 16, maxWidth: '100%' },
  tag: { color: T.gold, fontSize: 13, fontWeight: '600' },
  renameField: { flex: 1, minWidth: 0, paddingVertical: ringPad(6) },
  label: { color: T.dim, fontSize: 13 },
  ownerBadge: { color: T.accent, fontSize: 12, fontWeight: '600', backgroundColor: T.accentSoft, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3, overflow: 'hidden', maxWidth: '40%' },
  subChip: { color: T.dim, borderWidth: RING, borderColor: T.line, fontSize: 11, fontWeight: '600', paddingHorizontal: ringPad(7), paddingVertical: ringPad(2), borderRadius: 999, overflow: 'hidden' },
  hint: { color: T.muted, fontSize: 13 },
  foot: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 18, paddingVertical: 12, borderTopWidth: 1, borderTopColor: T.lineSoft },
  err: { flex: 1, color: T.danger, fontSize: 13 },
  triBtn: { width: 34, height: 34, borderRadius: 17, borderWidth: RING, borderColor: T.line, backgroundColor: T.surface2, alignItems: 'center', justifyContent: 'center' },
  triBtnOpen: { borderColor: T.accent },
  triAll: { width: 13, height: 13, borderRadius: 7, backgroundColor: T.accent },
  triNone: { color: T.accent, fontSize: 15, fontWeight: '600', lineHeight: 16 },
  triMenu: { position: 'absolute', right: 0, zIndex: 2, width: 130, backgroundColor: T.surface2, borderWidth: RING, borderColor: T.line, borderRadius: 12, paddingVertical: ringPad(4) },
  triDown: { top: 38 },
  triUp: { bottom: 38 },
  triOpt: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 9, outlineOffset: -2 },
  triOptOn: { backgroundColor: T.accentSoft },
  triFace: { width: 16, alignItems: 'center' },
  triOptText: { color: T.text, fontSize: 15 },
}));
