import { RING, ringPad } from '../ring';
import { randomUUID } from 'expo-crypto';
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { Modal, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { TextInput } from '../Typography';
import { CAPS, COLOR_KEYS, counter, isSolo, listDeleteImpact, nextCustomColor, type ColorKey, type ListRecord, type Mutation } from '@planmind/core';
import { tone } from '../colors';
import { Icon } from '../icons';
import type { SendResult } from '../state';
import { useCtx, type PanelContext } from '../store';
import { T, themed } from '../theme';
import { Box, Btn, FONT, Txt, focusSoon, isWeb } from '../ui';
import { told } from '../inplace/session';
import { cls, heldKey } from '../web';
import { Swatch } from './ListPicker';
import { newListAdd, nothingTyped, pickerWords, type ListAdd, type ListEdit } from './words';

const colorName = (key: ColorKey) => key[0]!.toUpperCase() + key.slice(1);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const deleteLabel = (ctx: PanelContext, list: ListRecord) => {
  const { items, notes } = listDeleteImpact(ctx.session, list.id);
  const taken = [items && plural(items, 'item', 'items'), notes && plural(notes, 'note', 'notes')].filter(Boolean).join(' and ');
  return `Delete ${list.name}${taken ? ` with ${taken}` : ''}?`;
};
type Model = {
  editing: ListEdit | null; armed: boolean; armedTimer?: ReturnType<typeof setTimeout>;
  add: ListAdd & { color: ColorKey };
  message: string; refocus?: string; focus?: string; drawing: boolean; closed: boolean;
};

/**
 * The manager: recolor the two people's lists and Both; add, rename, recolor and delete custom lists. An in-page panel (the owner,
 * 2026-11-09: no dialog layer) over the page's content column under the top bar; Escape, its Close button or `close` ends it, and the
 * focus starts on its heading. It is not modal: the top bar and sidebar stay in reach, the page behind is inert. Colors of the two
 * people's lists and Both save when picked (Both through the person's own setBothColor). A custom list is edited in its own row (the
 * owner, 2026-10-31: no window for editing content): its name becomes a field there, a swatch row and Delete join it; Enter, or the
 * focus leaving the row, saves name and color together, Escape cancels. Unsent text outlives the panel and the app (words.ts).
 */
export function ListManager({ close }: { close: () => void }) {
  const ctx = useCtx();
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const root = useRef<View>(null);
  const closeRef = useRef(close); closeRef.current = close;
  const { width } = useWindowDimensions();
  const [place, setPlace] = useState<{ top: number; left: number; width: number } | null>(null);
  const [m] = useState<Model>(() => {
    if (!pickerWords.listAdd.name || !pickerWords.listAdd.color) { pickerWords.listAdd.color = nextCustomColor(ctx.lists); }
    return {
      get editing() { return pickerWords.listEdit; }, set editing(edit) { pickerWords.listEdit = edit; },
      get add() { return pickerWords.listAdd as ListAdd & { color: ColorKey }; }, set add(add) { pickerWords.listAdd = add; },
      armed: false, message: '', drawing: false, closed: false,
    };
  });
  const dom = () => root.current as unknown as HTMLElement | null;

  const listOf = (id: string) => ctx.lists.find(l => l.id === id);
  /** Redraws; `focus` names the control (its data-focus) that takes the keyboard afterwards. */
  const render = (focus?: string) => {
    if (m.closed) { return; }
    m.focus = focus ?? m.refocus; m.refocus = undefined;
    m.drawing = true;
    bump();
  };
  const activeKey = () => {
    const active = isWeb ? document.activeElement as HTMLElement | null : null;
    return active && dom()?.contains(active) ? active.dataset.focus : undefined;
  };
  const say = (text: string) => { m.message = text; };
  /** One write. A failure shows in the panel (the page banner is behind it), in the row being edited when `row` is set; a skipped one (busy) is silent. */
  async function run(mutation: Mutation, row = false): Promise<SendResult> {
    say('');
    // Controls disable while the write runs, which drops focus; the redraw afterwards gives it back.
    m.refocus = activeKey();
    const result = await ctx.send(mutation);
    if (!result.ok && !result.skipped) { if (row && m.editing) { m.editing.error = result.message; } else { say(result.message); } }
    return result;
  }
  async function recolor(group: string, color: ColorKey) {
    if (group === 'both') { const saved = await ctx.state.saveBothColor(color); if (!saved.ok) { say(saved.message); } }
    else { const list = listOf(group); if (list?.kind === 'person') { await run({ action: 'saveList', id: group, color, revision: list.revision }); } }
    render();
  }
  async function addList() {
    const name = m.add.name.trim();
    if (!name || counter(name, CAPS.listNameChars).over || ctx.busy) { return; }
    if (m.add.idName !== name) { m.add.id = randomUUID(); m.add.idName = name; }
    if ((await run({ action: 'saveList', id: m.add.id, name, color: m.add.color, revision: 0 })).ok) {
      m.add = { ...newListAdd(), color: nextCustomColor(ctx.lists) };
      render('new-name');
    } else { render(); }
  }
  /** Ends the edit of a row without writing. `focus` returns the keyboard to the row's button (Escape, Enter), not after the focus moved on its own. */
  function endEdit(focus: boolean) {
    const id = m.editing?.id;
    m.editing = null; m.armed = false;
    render(focus && id ? `edit:${id}` : undefined);
  }
  /** Enter, or the focus leaving the row: name and color are one write. An emptied name on leaving cancels; on Enter it asks for text or Delete. */
  async function saveEdit(how: 'enter' | 'leave', mine = m.editing) {
    if (mine?.saving) { return; }
    // Over a newer version that is still being read: the save waits for it.
    if (mine?.stale && ctx.state.behind) { await ctx.state.caughtUp(); if (m.editing !== mine && (how === 'enter' || !listOf(mine.id))) { return; } }
    const list = mine && listOf(mine.id);
    if (!mine || !list) { 
      const keep = !!mine && mine.name.trim() !== mine.was && !m.add.name.trim();
      say(keep ? 'That list is gone. The name you typed is in the box below.' : 'That list is gone.');
      if (keep) { m.add = { ...newListAdd(), name: mine.name, color: mine.color }; }
      if (m.editing === mine) { m.editing = null; }
      render(); return;
    }
    const name = mine.name.trim();
    if (!name) {
      if (how === 'leave') { if (m.editing === mine) { endEdit(false); } } else { mine.error = 'Type a name, or use Delete.'; render('edit-name'); }
      return;
    }
    if (counter(name, CAPS.listNameChars).over) { mine.error = `Keep it to ${CAPS.listNameChars} characters.`; render(how === 'enter' ? 'edit-name' : undefined); return; }
    if (nothingTyped(mine, list)) { if (m.editing === mine) { endEdit(how === 'enter'); } return; }
    const color = mine.color;
    mine.error = ''; mine.refused = false; mine.saving = true;
    const result = await run({ action: 'saveList', id: list.id, name, color, revision: mine.stale ? list.revision : mine.revision });
    mine.saving = false;
    if (result.ok) {
      // Typed on while it was written: that is still to save.
      if (mine.name.trim() !== name || mine.color !== color) { mine.stale = false; mine.revision = listOf(mine.id)?.revision ?? mine.revision; render(); return; }
      // Another row may have been opened while this one was written (the focus leaving a row is what saves it): that one is not this one's to end.
      if (m.editing === mine) { endEdit(how === 'enter'); } else { render(); }
      return;
    }
    if (!result.skipped) { say(''); mine.error = result.message; }
    // The row opened meanwhile gives way to the words that were not saved, unless words were typed there too: then the panel says which were not.
    if (m.editing !== mine) {
      const other = m.editing, there = other && listOf(other.id);
      if (!other || (there && nothingTyped(other, there))) { m.editing = mine; } else { say(`“${name}” was not saved. ${mine.error}`); render(); return; }
    }
    // Stale: the name typed stays, and the next Enter saves it over the newer version.
    if (!result.skipped && result.code === 'stale') { mine.stale = false; mine.refused = true; mine.error = `${result.message} Enter saves yours over it, Escape keeps theirs.`; }
    render(how === 'enter' ? 'edit-name' : undefined);
  }
  async function remove() {
    const mine = m.editing, list = mine && listOf(mine.id);
    if (!mine || !list) { m.editing = null; m.armed = false; render(); return; }
    // Two presses: the first names what goes with the list and turns the icon red, the second deletes; it disarms itself.
    if (!m.armed) {
      m.armed = true; mine.error = ''; render('delete');
      clearTimeout(m.armedTimer);
      m.armedTimer = setTimeout(() => { if (m.armed && m.editing === mine) { m.armed = false; render(); } }, 2500);
      return;
    }
    clearTimeout(m.armedTimer);
    // Its row goes with it, name and all: nothing of it is unsaved (panels/unsent.ts leaves one with a write in flight alone).
    mine.saving = true;
    const removed = (await run({ action: 'deleteList', id: list.id, revision: list.revision, confirm: true }, true)).ok;
    mine.saving = false;
    if (m.editing !== mine) { render(); return; }
    if (removed) { m.editing = null; m.armed = false; render('new-name'); } else { render(); }
  }
  const openEdit = (id: string) => {
    const list = listOf(id);
    const same = m.editing?.id === list?.id;
    // A name brought back or refused holds no focus, so leaving it never saved it.
    if (m.editing && !same) {
      const mine = m.editing;
      void saveEdit('leave', mine);
      // One that cannot be saved as it is (too long) keeps its row until it can.
      if (mine.error && !mine.saving) { render('edit-name'); return; }
    }
    m.editing = list && !same ? { id: list.id, name: list.name, was: list.name, color: list.color, wasColor: list.color, error: '', revision: list.revision, stale: false, refused: false } : null;
    m.armed = false;
    render(m.editing ? 'edit-name' : `edit:${id}`);
  };
  const handlers = useRef({ saveEdit, endEdit, render }); handlers.current = { saveEdit, endEdit, render };

  // After every draw: the named control takes the keyboard, then a field going away is no longer the code's own doing.
  useLayoutEffect(() => {
    const key = m.focus; m.focus = undefined;
    if (isWeb && key) { dom()?.querySelector<HTMLElement>(`[data-focus="${CSS.escape(key)}"]`)?.focus(); }
    m.drawing = false;
    told(m.editing);
  });

  // Mount: the page behind is out of reach, the focus starts on the heading; the panel follows the content column. Unmount gives it all back.
  useEffect(() => {
    if (!isWeb) { return () => { m.closed = true; clearTimeout(m.armedTimer); }; }
    const page = document.querySelector<HTMLElement>('#content .page');
    page?.setAttribute('inert', '');
    const measure = () => {
      const content = document.getElementById('content')?.getBoundingClientRect(), bar = document.querySelector('#content .topbar')?.getBoundingClientRect();
      if (content) { setPlace({ top: bar ? bar.bottom : content.top, left: content.left, width: content.width }); }
    };
    measure();
    window.addEventListener('resize', measure);
    const heading = document.getElementById('manager-heading');
    heading?.setAttribute('tabindex', '-1');
    focusSoon(() => heading);
    const el = dom()!;
    const h = () => handlers.current;
    // One rule for leaving a row being edited: Enter in its name saves, Escape cancels, the focus moving to the row's swatches or Delete keeps
    // editing, and the focus going anywhere else saves, as Enter would.
    const key = (e: KeyboardEvent) => {
      const row = (e.target as HTMLElement).closest('[data-editing]');
      if (e.key !== 'Escape') { return; }
      e.preventDefault(); e.stopPropagation();
      if (row && m.editing) { h().endEdit(true); } else { closeRef.current(); }
    };
    const out = (e: FocusEvent) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>('[data-editing]');
      const to = e.relatedTarget as HTMLElement | null;
      if (m.drawing || !row || !m.editing || row.dataset.id !== m.editing.id) { return; }
      if (to && row.contains(to)) {
        // Leaving Delete for another part of the row forgets the first press, so a stray Enter later does not delete.
        if (m.armed && (e.target as HTMLElement).closest('.manager-del') && !to.closest('.manager-del')) { m.armed = false; h().render(); }
        return;
      }
      if (!document.hasFocus()) { return; }
      void h().saveEdit('leave', m.editing);
    };
    // A press on a button of the row (Delete) does not take the focus out of the name.
    const down = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (m.editing && target.closest('[data-editing]') && !target.closest('input,label,[role=radio]')) { e.preventDefault(); }
    };
    el.addEventListener('keydown', key);
    el.addEventListener('focusout', out);
    el.addEventListener('mousedown', down);
    return () => {
      m.closed = true; clearTimeout(m.armedTimer);
      window.removeEventListener('resize', measure);
      el.removeEventListener('keydown', key); el.removeEventListener('focusout', out); el.removeEventListener('mousedown', down);
      page?.removeAttribute('inert');
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const phone = ctx.phone;
  const busy = ctx.busy;
  const custom = ctx.lists.filter(l => l.kind === 'custom').sort((a, b) => a.order - b.order);
  const people = ctx.lists.filter(l => l.kind === 'person').sort((a, b) => a.order - b.order);
  const fixed = [...people.map(l => ({ id: l.id, name: l.name, color: l.color })), ...(isSolo() ? [] : [{ id: 'both', name: 'Both', color: ctx.settings.bothColor }])];
  const count = (text: string) => counter(text.trim(), CAPS.listNameChars);
  const addCount = count(m.add.name), editCount = count(m.editing?.name ?? '');

  const tray = (group: string, chosen: ColorKey, label: string, onPick: (c: ColorKey) => void, writes: boolean) => (
    <Box className="tray" role="radiogroup" aria-label={label} style={[s.tray, phone && s.trayPhone]}
      {...(isWeb ? { onKeyDown: (e: { nativeEvent: KeyboardEvent; preventDefault(): void }) => {
        const k = e.nativeEvent.key, step = k === 'ArrowRight' || k === 'ArrowDown' ? 1 : k === 'ArrowLeft' || k === 'ArrowUp' ? -1 : 0;
        if (!step) { return; }
        e.preventDefault();
        const next = COLOR_KEYS[(COLOR_KEYS.indexOf(chosen) + step + COLOR_KEYS.length) % COLOR_KEYS.length]!;
        onPick(next);
        focusSoon(() => dom()?.querySelector<HTMLElement>(`[data-focus="tray:${group}:${next}"]`));
      } } as object : {})}>
      {COLOR_KEYS.map(key => (
        <Btn key={key} role="radio" className="tray-swatch" data={{ c: key, focus: `tray:${group}:${key}` }} label={colorName(key)} aria={{ checked: String(key === chosen) }}
          tabIndex={key === chosen ? 0 : -1} disabled={writes && busy} style={[s.traySwatch, phone && s.traySwatchPhone]} onPress={() => { if (key !== chosen) { onPick(key); } }}>
          <View style={[s.trayDot, key === chosen && s.trayDotOn, { backgroundColor: key === chosen ? T.surface : tone(key).line }]}>
            {key === chosen && <View style={[s.trayInner, { backgroundColor: tone(key).line }]} />}
          </View>
        </Btn>
      ))}
    </Box>
  );

  const rows = custom.map(list => {
    const editing = m.editing?.id === list.id ? m.editing : null;
    if (!editing) {
      return (
        <Box key={list.id} role="listitem" className="manager-list" style={s.list}>
          <Btn className="manager-edit" data={{ act: 'edit', id: list.id, focus: `edit:${list.id}` }} label={`Edit ${list.name}`}
            style={(hovered: boolean) => [s.edit, hovered && { backgroundColor: T.surface2 }]} onPress={() => openEdit(list.id)}>
            <Swatch color={list.color} />
            <Txt className="manager-name" style={s.name} numberOfLines={1}>{list.name}</Txt>
          </Btn>
        </Box>
      );
    }
    const note = editing.error || (m.armed ? deleteLabel(ctx, list) : '');
    return (
      <Box key={list.id} role="listitem" className="manager-list open" data={{ editing: true, id: list.id }} style={s.list}>
        <View style={s.editRow}>
          <Swatch color={editing.color} />
          <TextInput id="manager-edit-name" {...{ dataSet: { field: 'edit', focus: 'edit-name' } } as object} aria-label={`Edit list: ${list.name}`}
            value={editing.name} autoComplete="off" autoCorrect={false} spellCheck={false} enterKeyHint="done" blurOnSubmit={false} submitBehavior="submit" autoFocus={!isWeb}
            style={[cls('manager-input'), s.input, phone && { fontSize: 16, height: 'auto', minHeight: 32 }]}
            onChangeText={text => { editing.name = text; if (editing.error) { editing.error = ''; } bump(); }}
            onSubmitEditing={e => { if (!heldKey(e)) { void saveEdit('enter'); } }}
            onBlur={isWeb ? undefined : () => { void saveEdit('leave', editing); }} />
          <Txt className={editCount.over ? 'manager-count over' : 'manager-count'} data={{ count: 'edit' }} style={[s.count, editCount.over && s.over]}>{`${editCount.used} / ${editCount.max}`}</Txt>
          <Box className="manager-del" data={{ armed: m.armed }} style={s.del}>
            <Btn className="manager-trash" data={{ act: 'delete', focus: 'delete' }} label={m.armed ? 'Confirm delete' : `Delete list: ${list.name}`} disabled={busy} hitSlop={8}
              style={(hovered: boolean) => [s.trash, phone && s.trashPhone, hovered && !m.armed && { backgroundColor: T.surface2 }, m.armed && s.armed]}
              onPress={() => { void remove(); }}>
              <Icon name="trash" color={m.armed ? '#fff' : T.dim} />
            </Btn>
          </Box>
        </View>
        <View style={s.rowTray}>{tray('edit', editing.color, `Color for ${list.name}`, c => { editing.color = c; render(); }, false)}</View>
        <Txt className="manager-row-message" role="status" aria-live="polite" style={note ? s.rowMessage : s.hidden}>{note}</Txt>
      </Box>
    );
  });

  const body = (
    <ScrollView style={s.scroll} contentContainerStyle={[s.inner, { paddingHorizontal: phone ? 16 : Math.max(48, ((place?.width ?? width) - 520) / 2) }, phone && s.innerPhone]}>
      <View style={s.head}>
        <Txt id="manager-heading" heading={2} style={s.h2}>Manage lists</Txt>
        <Btn className="icon-button" data={{ act: 'close' }} label="Close lists" style={s.iconBtn} onPress={() => closeRef.current()}><Icon name="close" color={T.dim} /></Btn>
      </View>
      <Txt className="error manager-message" role="alert" style={m.message ? s.error : s.hidden}>{m.message}</Txt>
      <Box className="manager-body">
        <Txt heading={3} style={s.h3}>Colors</Txt>
        <Txt className="dim" style={s.dim}>{isSolo()
          ? `${people[0]?.name ?? 'Your list'} is your own list and always stays. Each list has its own color.`
          : `${people.map(p => p.name).join(' and ')} stay. Both is not a list: it shows the two together, and its color marks what you share, and each of you picks your own: yours does not change the other person's.`}</Txt>
        {fixed.map(f => (
          <Box key={f.id} className="color-line" style={[s.colorLine, phone && s.colorLinePhone]}>
            <View style={s.colorName}><Swatch color={f.color} /><Txt style={s.text}>{f.name}</Txt></View>
            {tray(f.id, f.color, `Color for ${f.name}`, c => { void recolor(f.id, c); }, true)}
          </Box>
        ))}
        <Box role="heading" aria-level={3} style={s.h3Line}><Txt style={[s.h3, { marginTop: 0, marginBottom: 0 }]}>Your lists</Txt><Txt style={s.h3Count}>{`${custom.length} of ${CAPS.customListsMax}`}</Txt></Box>
        {custom.length ? null : <Txt className="dim" style={s.dim}>No lists of your own yet.</Txt>}
        <Box role="list" className="manager-lists">{rows}</Box>
        {custom.length >= CAPS.customListsMax
          ? <Txt className="dim" style={[s.dim, { marginTop: 12 }]}>{`You have ${CAPS.customListsMax} lists, the most there can be. Delete one to add another.`}</Txt>
          : <Box className="manager-add" data={{ form: 'add' }}>
              <Txt heading={3} style={s.h3}>Add a list</Txt>
              <Txt id="manager-new-name-label" style={s.label}>New list name</Txt>
              <View style={s.nameLine}>
                <TextInput id="manager-new-name" {...{ dataSet: { field: 'add', focus: 'new-name' } } as object} aria-labelledby="manager-new-name-label" value={m.add.name}
                  autoComplete="off" autoCorrect={false} spellCheck={false} placeholder="Camping, Home, Gifts…" placeholderTextColor={T.muted} blurOnSubmit={false} submitBehavior="submit"
                  style={s.addInput} onChangeText={text => { m.add.name = text; bump(); }} onSubmitEditing={() => { void addList(); }} />
                <Txt className={addCount.over ? 'manager-count over' : 'manager-count'} data={{ count: 'add' }} style={[s.count, s.addCount, addCount.over && s.over]}>{`${addCount.used} / ${addCount.max}`}</Txt>
              </View>
              {tray('new', m.add.color, 'Color for the new list', c => { m.add.color = c; render(); }, false)}
              <Btn className="primary" data={{ focus: 'add' }} disabled={busy || !addCount.used || addCount.over} style={(hovered: boolean) => [s.primary, hovered && { opacity: 0.92 }, (busy || !addCount.used || addCount.over) && { opacity: 0.5 }]}
                onPress={() => { void addList(); }}>
                <Txt style={s.primaryText}>Add list</Txt>
              </Btn>
            </Box>}
      </Box>
    </ScrollView>
  );

  const panel = (
    <Box ref={root} className="manager manager-page" role="region" aria-labelledby="manager-heading"
      style={[s.panel, isWeb ? [s.fixed, place ?? { top: 64, left: 0, right: 0 }] : s.native]}>
      {body}
    </Box>
  );
  if (isWeb) { return panel; }
  return <Modal animationType="slide" onRequestClose={() => closeRef.current()} supportedOrientations={['portrait', 'landscape']}>{panel}</Modal>;
}

const s = themed(() => StyleSheet.create({
  panel: { backgroundColor: T.bg, zIndex: 5 },
  fixed: { position: 'fixed' as 'absolute', bottom: 0 },
  native: { flex: 1, paddingTop: 44 },
  scroll: { flex: 1 },
  inner: { paddingTop: 22, paddingBottom: 24 },
  innerPhone: { paddingTop: 18, paddingBottom: 16 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 },
  h2: { flexShrink: 1, minWidth: 0, fontSize: 20, fontWeight: '500', color: T.text, fontFamily: FONT, ...(isWeb ? { outlineStyle: 'none' } as object : {}) },
  iconBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  error: { color: '#f29090', fontSize: 13, lineHeight: 21, marginTop: 6 },
  hidden: { display: 'none' },
  h3Line: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginTop: 22, marginBottom: 10 },
  h3: { fontSize: 11, fontWeight: '500', letterSpacing: 1.4, textTransform: 'uppercase', color: T.dim, marginTop: 22, marginBottom: 10, fontFamily: FONT },
  h3Count: { fontSize: 11, color: T.dim, fontFamily: FONT },
  dim: { color: T.dim, fontSize: 14, lineHeight: 22, marginBottom: 10 },
  text: { fontSize: 14, color: T.text, fontFamily: FONT },
  label: { fontSize: 12, color: T.dim, marginBottom: 6 },
  colorLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: T.lineSoft },
  colorLinePhone: { flexDirection: 'column', alignItems: 'flex-start', gap: 4 },
  colorName: { flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 80 },
  tray: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  // Nine 44pt targets do not fit beside a row's indent: five and four, at every phone width.
  trayPhone: { gap: 0, width: 5 * 44 },
  traySwatch: { width: 34, height: 34, padding: 4 },
  traySwatchPhone: { width: 44, height: 44, padding: 9 },
  trayDot: { flex: 1, borderRadius: 999, borderWidth: 2, borderColor: 'transparent' },
  trayDotOn: { borderColor: T.text, padding: 1 },
  trayInner: { flex: 1, borderRadius: 999 },
  list: { borderBottomWidth: 1, borderBottomColor: T.lineSoft },
  edit: { flexDirection: 'row', alignItems: 'center', gap: 11, width: '100%', minHeight: 48, paddingHorizontal: 4 },
  name: { flex: 1, minWidth: 0, fontSize: 14, color: T.text },
  editRow: { flexDirection: 'row', alignItems: 'center', gap: 11, minHeight: 48, paddingHorizontal: 4 },
  input: { flex: 1, minWidth: 0, height: 28, padding: 0, borderWidth: 0, borderBottomWidth: 1.5, borderBottomColor: T.accent, backgroundColor: 'transparent', fontSize: 14, color: T.text, fontFamily: FONT, ...(isWeb ? { outlineStyle: 'none' } as object : {}) },
  count: { fontSize: 11, color: T.dim, flexShrink: 0 },
  over: { color: '#f29090' },
  del: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  trash: { minWidth: 28, height: 28, paddingHorizontal: 4, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  trashPhone: { minWidth: 44, height: 44 },
  armed: { backgroundColor: '#d6453d' },
  rowTray: { marginLeft: 27, marginBottom: 4 },
  rowMessage: { marginLeft: 27, marginRight: 4, marginBottom: 8, fontSize: 12, lineHeight: 16, color: '#f29090' },
  nameLine: { position: 'relative', flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
  addInput: { flex: 1, minHeight: 44, paddingVertical: ringPad(10), paddingLeft: ringPad(12), paddingRight: ringPad(64), fontSize: 16, color: T.text, backgroundColor: T.bg, borderWidth: RING, borderColor: T.line, borderRadius: 8, fontFamily: FONT },
  addCount: { position: 'absolute', right: 12 },
  primary: { alignSelf: 'flex-start', marginTop: 14, minHeight: 42, paddingVertical: 10, paddingHorizontal: 20, backgroundColor: T.accent, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: T.accentInk, fontWeight: '600', fontSize: 14, fontFamily: FONT },
}));
