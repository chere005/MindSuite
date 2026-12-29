import { RING, ringPad } from '../ring';
import { randomUUID } from 'expo-crypto';
import { useEffect, useLayoutEffect, useReducer, useRef } from 'react';
import { ScrollView, StyleSheet, View, useWindowDimensions, type ViewStyle } from 'react-native';
import { TextInput } from '../Typography';
import {
  CAPS, cadenceText, cadenceWith, choreAdd, choreEdit, choreStart, counter, isSolo, newChoreOwners, nextOwners, rhythmAnchor, rhythmGroups, weekLetter,
  type CadenceChange, type ChoreRule, type Mutation, type RhythmGroupKey,
} from '@planmind/core';
import { Dialog } from '../components/Dialog';
import { tone } from '../colors';
import { Icon } from '../icons';
import type { SendResult } from '../state';
import { isPhone, useCtx } from '../store';
import { T, themed } from '../theme';
import { Box, Btn, Dom, FONT, RING_CSS, Txt, isWeb } from '../ui';
import { told } from '../inplace/session';
import { cls, heldKey } from '../web';
import { nothingTyped, pickerWords, type ChoreEdit } from './words';

const DAY_SHORT = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr'] as const;
const DAY_NAME = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'] as const;
const NTHS = [[1, '1st'], [2, '2nd'], [3, '3rd'], [4, '4th'], [-1, 'Last']] as const;
const WEEKS = [['every', 'Every week'], ['A', 'Week A'], ['B', 'Week B']] as const;
const MONTHS = [['every', 'Every month'], ['odd', 'Odd months'], ['even', 'Even months']] as const;
const GROUP_LABEL: Record<RhythmGroupKey, string> = { daily: 'Daily (Sun–Fri)', weekly: 'Weekly', weekA: 'Week A', weekB: 'Week B', monthly: 'Monthly' };
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;


/**
 * "The rhythm…" (the DOM app's picker/RhythmEditor.ts): the chore rules in five groups (Daily, Weekly, Week A, Week B, Monthly), each ending
 * with an add line, and the switch that says whether this week is Week A or Week B. A dialog with the list manager's look. A rule's circle is
 * its default owner (a tap hands it to the next: the partner, the owner, Both) and saves; its title is edited where it stands (Enter or the
 * focus leaving the row saves, Escape cancels) and, while the row is open, so are its days and weeks or months, each saved when chosen (a rule
 * that changes week moves to that group); Delete is the red icon that deletes on its second press. A new rule is for both of us, whatever the
 * picker shows. Unsent words outlive the dialog and the app (words.ts).
 */
export function RhythmEditor({ close }: { close: () => void }) {
  const ctx = useCtx();
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const box = useRef<View>(null);
  // The editor's own state, as the DOM app's closure: read by the focus and key listeners at the moment they fire.
  const st = useRef({
    get editing(): ChoreEdit | null { return pickerWords.choreEdit; }, set editing(edit: ChoreEdit | null) { pickerWords.choreEdit = edit; }, armed: false, message: '', adds: pickerWords.choreAdds,
    armedTimer: undefined as ReturnType<typeof setTimeout> | undefined, drawing: false, focus: undefined as string | undefined, alive: true, pressing: false,
  }).current;
  const { width, height } = useWindowDimensions();
  const phone = isPhone();

  // While React draws, a field going away is not the person leaving the row; the keyboard goes back where it was (or where `focus` says).
  st.drawing = true;
  const activeKey = isWeb && typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null)?.dataset?.focus : undefined;
  useLayoutEffect(() => {
    st.drawing = false;
    told(st.editing);
    if (!isWeb) { return; }
    const root = box.current as unknown as HTMLElement | null;
    const key = st.focus ?? (root && !root.contains(document.activeElement) ? activeKey : undefined);
    st.focus = undefined;
    if (key && root) { root.querySelector<HTMLElement>(`[data-focus="${CSS.escape(key)}"]`)?.focus(); }
  });
  useEffect(() => () => { st.alive = false; clearTimeout(st.armedTimer); }, [st]);

  const render = (focus?: string) => { if (!st.alive) { return; } if (focus) { st.focus = focus; } bump(); };
  const rules = () => ctx.session.chores;
  const ruleOf = (id: string) => rules().find(rule => rule.id === id);
  const addOf = (group: RhythmGroupKey) => { let a = st.adds.get(group); if (!a) { a = { title: '', id: randomUUID(), idTitle: '' }; st.adds.set(group, a); } return a; };
  const marksOf = (rule: ChoreRule) => ctx.session.choreMarks.filter(mark => mark.ruleId === rule.id).length;
  const deleteLabel = (rule: ChoreRule) => { const marks = marksOf(rule); return `Delete ${rule.title}${marks ? ` with ${plural(marks, 'mark', 'marks')}` : ''}?`; };
  const ownerName = (owners: readonly string[]) => (owners.length === 2 ? 'Both' : ctx.lists.find(l => l.id === owners[0])?.name ?? 'Someone');
  const ownerColor = (rule: ChoreRule) => (rule.owners.length === 2 ? ctx.settings.bothColor : ctx.lists.find(l => l.id === rule.owners[0])?.color ?? 'gray');

  const say = (text: string) => { st.message = text; };
  /** One write. A failure is shown in the dialog (the page banner is behind it), in the row being edited when `row` is set; a skipped one (busy) is silent. */
  async function run(mutation: Mutation, row = false): Promise<SendResult> {
    say('');
    const result = await ctx.send(mutation);
    if (!result.ok && !result.skipped) { if (row && st.editing) { st.editing.error = result.message; } else { say(result.message); } }
    return result;
  }
  /** The owner circle, or a day, week or month chosen: saved at once on the rule as it is now (only that field changes), the row staying open. */
  async function change(id: string, patch: Parameters<typeof choreEdit>[1]) {
    const rule = ruleOf(id);
    if (!rule) { say('That chore is gone.'); render(); return; }
    const result = await run(choreEdit(rule, patch), st.editing?.id === id);
    if (result.ok && st.editing?.id === id) { st.editing.revision = ruleOf(id)?.revision ?? st.editing.revision; }
    render();
  }
  async function addRule(group: RhythmGroupKey) {
    const add = addOf(group), title = add.title.trim();
    if (!title || counter(title, CAPS.choreTitleChars).over) { return; }
    if (add.idTitle !== title) { add.id = randomUUID(); add.idTitle = title; }
    if ((await run(choreAdd(add.id, { title, owners: newChoreOwners(), cadence: choreStart(group, ctx.today) }))).ok) {
      st.adds.set(group, { title: '', id: randomUUID(), idTitle: '' });
      render(`new:${group}`);
    } else { render(); }
  }
  /** Ends the edit of a row without writing. `focus` returns the keyboard to the row's button (Escape, Enter), not after the focus moved on its own. */
  function endEdit(focus: boolean) {
    const id = st.editing?.id;
    st.editing = null; st.armed = false;
    render(focus && id ? `edit:${id}` : undefined);
  }
  /** Enter, or the focus leaving the row: the title is one write. An emptied title on leaving cancels; on Enter it asks for text or Delete. */
  async function saveEdit(how: 'enter' | 'leave') {
    const mine = st.editing;
    if (mine?.saving) { return; }
    // Over a newer version that is still being read: the save waits for it.
    if (mine?.stale && ctx.state.behind) { await ctx.state.caughtUp(); if (st.editing !== mine && (how === 'enter' || !ruleOf(mine.id))) { return; } }
    const rule = mine && ruleOf(mine.id);
    if (!mine || !rule) {
      const box = addOf('weekly'), keep = !!mine && mine.name.trim() !== mine.was && !box.title.trim();
      say(keep ? 'That chore is gone. The name you typed is in the box under Weekly.' : 'That chore is gone.');
      if (keep) { st.adds.set('weekly', { title: mine.name, id: randomUUID(), idTitle: '' }); }
      if (st.editing === mine) { st.editing = null; }
      render(); return;
    }
    const title = mine.name.trim();
    if (!title) {
      if (how === 'leave') { if (st.editing === mine) { endEdit(false); } } else { mine.error = 'Type a name, or use Delete.'; render('edit-name'); }
      return;
    }
    if (counter(title, CAPS.choreTitleChars).over) { mine.error = `Keep it to ${CAPS.choreTitleChars} characters.`; render(how === 'enter' ? 'edit-name' : undefined); return; }
    if (nothingTyped(mine, { name: rule.title, revision: rule.revision })) { if (st.editing === mine) { endEdit(how === 'enter'); } return; }
    mine.error = ''; mine.refused = false; mine.saving = true;
    const result = await run({ ...choreEdit(rule, { title }), revision: mine.stale ? rule.revision : mine.revision });
    mine.saving = false;
    if (result.ok) {
      // Typed on while it was written: that is still to save.
      if (mine.name.trim() !== title) { mine.stale = false; mine.revision = ruleOf(mine.id)?.revision ?? mine.revision; render(); return; }
      // Another row may have been opened while this one was written (the focus leaving a row is what saves it): that one is not this one's to end.
      if (st.editing === mine) { endEdit(how === 'enter'); } else { render(); }
      return;
    }
    if (!result.skipped) { say(''); mine.error = result.message; }
    // The row opened meanwhile gives way to the words that were not saved, unless words were typed there too: then the dialog says which were not.
    if (st.editing !== mine) {
      const other = st.editing, there = other && ruleOf(other.id);
      if (!other || (there && nothingTyped(other, { name: there.title, revision: there.revision }))) { st.editing = mine; } else { say(`“${title}” was not saved. ${mine.error}`); render(); return; }
    }
    // Stale: the title typed stays, and the next Enter saves it over the newer version.
    if (!result.skipped && result.code === 'stale') { mine.stale = false; mine.refused = true; mine.error = `${result.message} Enter saves yours over it, Escape keeps theirs.`; }
    render(how === 'enter' ? 'edit-name' : undefined);
  }
  async function remove() {
    const mine = st.editing, rule = mine && ruleOf(mine.id);
    if (!mine || !rule) { st.editing = null; st.armed = false; render(); return; }
    // Two presses: the first names what goes with the rule and turns the icon red, the second deletes; it disarms itself.
    if (!st.armed) {
      st.armed = true; mine.error = ''; render('delete');
      clearTimeout(st.armedTimer);
      st.armedTimer = setTimeout(() => { if (st.armed && st.editing === mine) { st.armed = false; render(); } }, 2500);
      return;
    }
    clearTimeout(st.armedTimer);
    // Its row goes with it, name and all: nothing of it is unsaved (panels/unsent.ts leaves one with a write in flight alone).
    mine.saving = true;
    const removed = (await run({ action: 'deleteChore', id: rule.id, revision: mine.stale ? rule.revision : mine.revision, confirm: true }, true)).ok;
    mine.saving = false;
    if (st.editing !== mine) { render(); return; }
    if (removed) { st.editing = null; st.armed = false; }
    render();
  }
  /** This week is A or B: the anchor is this week's Monday for A, last week's for B. */
  async function setLetter(letter: 'A' | 'B') {
    const rhythm = ctx.session.rhythm;
    if (weekLetter(ctx.today, rhythm.anchor) === letter) { return; }
    await run({ action: 'saveRhythm', anchor: rhythmAnchor(letter, ctx.today), revision: rhythm.revision });
    render();
  }
  function openEdit(id: string) {
    const rule = ruleOf(id);
    const same = st.editing?.id === rule?.id;
    // A name brought back or refused holds no focus, so leaving it never saved it.
    if (st.editing && !same) {
      const mine = st.editing;
      void saveEdit('leave');
      // One that cannot be saved as it is (too long) keeps its row until it can.
      if (mine.error && !mine.saving) { render('edit-name'); return; }
    }
    st.editing = rule && !same ? { id: rule.id, name: rule.title, was: rule.title, error: '', revision: rule.revision, stale: false, refused: false } : null;
    st.armed = false;
    render(st.editing ? 'edit-name' : `edit:${id}`);
  }
  function choose(act: 'day' | 'weeks' | 'nth' | 'months', value: string | number) {
    if (!st.editing) { return; }
    const rule = ruleOf(st.editing.id);
    const edit: CadenceChange = act === 'day' ? { day: Number(value) as 0 | 1 | 2 | 3 | 4 | 5 } : act === 'weeks' ? { weeks: value as 'every' | 'A' | 'B' }
      : act === 'nth' ? { nth: Number(value) as 1 | 2 | 3 | 4 | -1 } : { months: value as 'every' | 'odd' | 'even' };
    if (rule) { void change(rule.id, { cadence: cadenceWith(rule.cadence, edit) }); }
  }

  // One rule for leaving a row being edited (web): Escape in it cancels (before the dialog's own Escape closes it), the focus moving to the
  // row's choices or Delete keeps editing, and the focus going anywhere else saves, as Enter would.
  const ref = useRef({ saveEdit, endEdit, render }); ref.current = { saveEdit, endEdit, render };
  useEffect(() => {
    if (!isWeb) { return; }
    const root = box.current as unknown as HTMLElement | null;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !st.editing) { return; }
      const row = (document.activeElement as HTMLElement | null)?.closest('[data-editing]');
      if (!row || !root?.contains(row)) { return; }
      e.preventDefault(); e.stopImmediatePropagation();
      ref.current.endEdit(true);
    };
    const out = (e: FocusEvent) => {
      const row = (e.target as HTMLElement).closest('[data-editing]');
      const to = e.relatedTarget as HTMLElement | null;
      if (st.drawing || !row || !st.editing) { return; }
      if (to && row.contains(to)) {
        // Leaving Delete for another part of the row forgets the first press, so a stray Enter later does not delete.
        if (st.armed && (e.target as HTMLElement).closest('.manager-del') && !to.closest('.manager-del')) { st.armed = false; ref.current.render(); }
        return;
      }
      if (!document.hasFocus()) { return; }
      void ref.current.saveEdit('leave');
    };
    // A press on a button of the row (a day, Delete) does not take the focus out of the title.
    const down = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (st.editing && target.closest('[data-editing]') && !target.closest('input,label')) { e.preventDefault(); }
    };
    window.addEventListener('keydown', key, true);
    root?.addEventListener('focusout', out);
    root?.addEventListener('mousedown', down);
    return () => { window.removeEventListener('keydown', key, true); root?.removeEventListener('focusout', out); root?.removeEventListener('mousedown', down); };
  }, [st]);

  const busy = ctx.busy;
  const chips = (label: string, act: string, options: readonly (readonly [string | number, string, string?])[], on: string | number, pick: (value: string | number) => void) => (
    <Box className="rhythm-chips" role="group" aria-label={label} style={s.chips}>
      {options.map(([value, text, name]) => (
        <Btn key={String(value)} className="rhythm-chip" data={{ act, value: String(value), writes: true, focus: `${act}:${value}` }} label={name} aria={{ pressed: String(value === on) }}
          onPressIn={() => { st.pressing = true; }} onPress={() => { st.pressing = false; pick(value); }}
          style={[s.chip, phone && s.chipPhone, value === on && s.chipOn, webText(T.text)]}>
          <Txt style={s.chipText}>{text}</Txt>
        </Btn>
      ))}
    </Box>
  );
  // A solo planner's chores are all its own: the swatch is only a mark, with nothing to cycle to.
  const ownerButton = (rule: ChoreRule) => isSolo() ? (
    <Box className="rhythm-owner" data={{ id: rule.id }} aria-hidden style={s.ownerButton}>
      <Box className="swatch" data={{ c: ownerColor(rule) }} aria-hidden style={[s.swatch, { backgroundColor: tone(ownerColor(rule)).line }]} />
    </Box>
  ) : (
    <Btn className="rhythm-owner" data={{ act: 'owner', id: rule.id, writes: true, focus: `owner:${rule.id}` }}
      label={`${rule.title}, for ${ownerName(rule.owners)}. Tap to make it for ${ownerName(nextOwners(rule.owners))}`}
      onPressIn={() => { st.pressing = true; }} onPress={() => { st.pressing = false; void change(rule.id, { owners: nextOwners(rule.owners) }); }} style={s.ownerButton}>
      <Box className="swatch" data={{ c: ownerColor(rule) }} aria-hidden style={[s.swatch, { backgroundColor: tone(ownerColor(rule)).line }]} />
    </Btn>
  );
  const count = (key: string, text: string) => {
    const trimmed = text.trim(), c = counter(trimmed, CAPS.choreTitleChars);
    return <Txt className={['manager-count', c.over && 'over'].filter(Boolean).join(' ')} data={{ count: key }} style={[s.count, c.over && s.countOver]}>{trimmed ? `${c.used} / ${c.max}` : ''}</Txt>;
  };

  function when(rule: ChoreRule) {
    const c = rule.cadence;
    if (c.kind === 'daily') { return null; }
    const days = chips('Day of the week', 'day', DAY_SHORT.map((text, i) => [i, text, DAY_NAME[i]] as const), c.day, v => choose('day', v));
    if (c.kind === 'weekly') { return <View style={[s.when, phone && s.whenPhone]}>{days}{chips('Which weeks', 'weeks', WEEKS, c.weeks, v => choose('weeks', v))}</View>; }
    return <View style={[s.when, phone && s.whenPhone]}>{chips('Which one in the month', 'nth', NTHS, c.nth, v => choose('nth', v))}{days}{chips('Which months', 'months', MONTHS, c.months, v => choose('months', v))}</View>;
  }

  function ruleRow(rule: ChoreRule) {
    const editing = st.editing;
    if (editing?.id !== rule.id) {
      const text = cadenceText(rule.cadence);
      return (
        <Box key={rule.id} role="listitem" className="manager-list rhythm-rule" style={s.rule}>
          <View style={s.row}>
            {ownerButton(rule)}
            <Btn className="manager-edit rhythm-title" data={{ act: 'edit', id: rule.id, focus: `edit:${rule.id}` }} label={`Edit ${rule.title}`} onPress={() => openEdit(rule.id)} style={s.edit}>
              <Txt className="manager-name" numberOfLines={1} style={s.name}>{rule.title}</Txt>
              {text ? <Txt className="rhythm-text" style={s.text}>{text}</Txt> : null}
            </Btn>
          </View>
        </Box>
      );
    }
    const message = editing.error || (st.armed ? deleteLabel(rule) : '');
    return (
      <Box key={rule.id} role="listitem" className="manager-list open rhythm-rule" data={{ editing: true, id: rule.id }} style={s.rule}>
        <View style={s.row}>
          {ownerButton(rule)}
          <TextInput {...(isWeb ? { dataSet: { field: 'edit', focus: 'edit-name' } } as object : {})} {...KEEP_ON_SUBMIT} aria-label={`Edit chore: ${rule.title}`} value={editing.name}
            autoFocus={!isWeb} autoComplete="off" autoCorrect={false} spellCheck={false} enterKeyHint="done"
            onChangeText={text => { if (st.editing) { st.editing.name = text; st.editing.error = ''; } bump(); }}
            onSubmitEditing={e => { if (!heldKey(e)) { void saveEdit('enter'); } }}
            onKeyPress={e => { if (!isWeb && e.nativeEvent.key === 'Escape') { endEdit(true); } }}
            onBlur={() => { if (!isWeb) { setTimeout(() => { if (!st.pressing && st.editing === editing) { void saveEdit('leave'); } }, 0); } }}
            style={[s.input, phone && s.inputPhone]} />
          {count('edit', editing.name)}
          <Box className="manager-del" data={{ armed: st.armed || undefined }} style={s.del}>
            <Btn className="manager-trash" data={{ act: 'delete', writes: true, focus: 'delete' }} label={st.armed ? 'Confirm delete' : `Delete chore: ${rule.title}`}
              onPressIn={() => { st.pressing = true; }} onPress={() => { st.pressing = false; void remove(); }} style={[s.trash, phone && s.trashPhone, st.armed && s.trashArmed]}>
              <Icon name="trash" color={st.armed ? '#ffffff' : T.dim} />
            </Btn>
          </Box>
        </View>
        {when(rule)}
        <Txt className="manager-row-message" role="status" aria-live="polite" style={[s.rowMessage, phone && s.rowMessagePhone, !message && s.hidden]}>{message}</Txt>
      </Box>
    );
  }

  const full = rules().length >= CAPS.choresMax;
  const letter = weekLetter(ctx.today, ctx.session.rhythm.anchor);
  const dialogStyle: ViewStyle[] = [s.dialog, phone ? s.dialogPhone : null, { width: Math.min(520, width - 24), maxHeight: height - 0.06 * height - 16, marginTop: 0.06 * height, marginBottom: 'auto' }].filter(Boolean) as ViewStyle[];
  const content = (
    <>
      <View style={s.head}>
        <Txt id="rhythm-heading" heading={2} style={s.h2}>The rhythm</Txt>
        <Btn className="icon-button" data={{ act: 'close' }} label="Close the rhythm" onPress={close} style={s.close}><Icon name="close" color={T.dim} /></Btn>
      </View>
      <Txt className="error manager-message" role="alert" style={[s.message, !st.message && s.hidden]}>{st.message}</Txt>
      <Box className="manager-body">
        {rhythmGroups(rules()).map(group => {
          const add = addOf(group.key), trimmed = add.title.trim(), blocked = !trimmed || counter(trimmed, CAPS.choreTitleChars).over;
          return [
            <Txt key={`h-${group.key}`} heading={3} style={s.h3}>{GROUP_LABEL[group.key]}</Txt>,
            <Box key={`l-${group.key}`} className="manager-lists" role="list">{group.rules.map((rule, i) => {
              // A weekly group's rules come by day; a small divider names each day where its rules start.
              const c = rule.cadence, prev = group.rules[i - 1]?.cadence;
              const divider = c.kind === 'weekly' && !(prev?.kind === 'weekly' && prev.day === c.day);
              return divider
                ? [<View key={`d-${rule.id}`} aria-hidden style={[s.day, i === 0 && s.dayFirst]}><Txt style={s.dayText}>{DAY_NAME[c.day]}</Txt><View style={s.dayLine} /></View>, ruleRow(rule)]
                : ruleRow(rule);
            })}</Box>,
            full ? null : (
              <Box key={`a-${group.key}`} className="rhythm-add" data={{ form: 'add', group: group.key }} style={[s.add, phone && s.addPhone]}>
                <TextInput {...(isWeb ? { id: `rhythm-new-${group.key}`, dataSet: { field: 'add', group: group.key, focus: `new:${group.key}` } } as object : {})} {...KEEP_ON_SUBMIT}
                  aria-label={`New chore in ${GROUP_LABEL[group.key]}`} value={add.title} placeholder="Add a chore…" placeholderTextColor={T.dim}
                  autoComplete="off" autoCorrect={false} spellCheck={false} enterKeyHint="done"
                  onChangeText={text => { addOf(group.key).title = text; bump(); }} onSubmitEditing={() => void addRule(group.key)}
                  style={[s.addInput, phone && s.addInputPhone]} />
                {count(`add:${group.key}`, add.title)}
                {isWeb
                  ? <Dom tag="button" type="submit" data-writes="" data-focus={`add:${group.key}`} data-blocked={String(blocked)} disabled={busy || blocked}
                      onClick={() => void addRule(group.key)} style={[cls('primary'), s.addGo, phone && s.addGoPhone, (busy || blocked) && s.addGoOff]}>Add</Dom>
                  : <Btn className="primary" disabled={busy || blocked} onPress={() => void addRule(group.key)} style={[s.addGo, phone && s.addGoPhone, (busy || blocked) && s.addGoOff]}><Txt style={s.addGoText}>Add</Txt></Btn>}
              </Box>
            ),
          ];
        })}
        {full ? <Txt className="dim" role="paragraph" style={s.full}>You have {CAPS.choresMax} chores, the most there can be. Delete one to add another.</Txt> : null}
        <Txt heading={3} style={s.h3}>This week is</Txt>
        {chips('This week is', 'letter', [['A', 'A', 'Week A'], ['B', 'B', 'Week B']], letter, v => void setLetter(v as 'A' | 'B'))}
      </Box>
    </>
  );
  return (
    <Dialog className="manager rhythm" labelledBy="rhythm-heading" onClose={close} style={dialogStyle}>
      <Box ref={box} style={s.fill}>
        {isWeb ? <View style={[s.pad, phone && s.padPhone]}>{content}</View> : <ScrollView contentContainerStyle={[s.pad, phone && s.padPhone]}>{content}</ScrollView>}
      </Box>
    </Dialog>
  );
}
/** Enter submits and keeps the field (react-native-web blurs a one-line field on submit by default). */
const KEEP_ON_SUBMIT = { blurOnSubmit: false, submitBehavior: 'submit' } as object;
/** The words' colour on a web button (the inner text has it too). */
const webText = (color: string) => (isWeb ? ({ color } as ViewStyle) : null);

const s = themed(() => StyleSheet.create({
  dialog: { borderRadius: 16, overflow: 'hidden', ...(isWeb ? { overflowY: 'auto', overscrollBehavior: 'contain' } as object : {}) },
  dialogPhone: {},
  fill: { minHeight: 0 },
  pad: { paddingTop: 22, paddingHorizontal: 22, paddingBottom: 20 },
  padPhone: { paddingTop: 18, paddingHorizontal: 16, paddingBottom: 16 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 },
  h2: { flexShrink: 1, minWidth: 0, fontSize: 20, fontWeight: '500', margin: 0, color: T.text },
  close: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  message: { marginTop: 6, color: '#f29090', fontSize: 13 },
  hidden: { display: 'none' },
  h3: { fontSize: 11, fontWeight: '500', letterSpacing: 1.4, textTransform: 'uppercase', color: T.dim, marginTop: 18, marginBottom: 10 },
  rule: { borderBottomWidth: 1, borderBottomColor: T.lineSoft },
  day: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10, marginBottom: 2 },
  dayFirst: { marginTop: 0 },
  dayText: { fontSize: 10, fontWeight: '600', letterSpacing: 1, textTransform: 'uppercase', color: T.dim },
  dayLine: { flex: 1, borderTopWidth: 1, borderTopColor: T.line },
  row: { flexDirection: 'row', alignItems: 'center', gap: 2, minHeight: 48 },
  ownerButton: { flexShrink: 0, width: 44, height: 44, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  swatch: { width: 18, height: 18, borderRadius: 9, boxShadow: `0 0 0 ${RING_CSS} ${T.line}` } as ViewStyle,
  edit: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 11, minHeight: 48, paddingHorizontal: 4 },
  name: { flex: 1, minWidth: 0, fontSize: 14, color: T.text },
  text: { flexShrink: 0, fontSize: 12, color: T.dim },
  input: { flex: 1, minWidth: 0, height: 28, marginLeft: 6, padding: 0, borderWidth: 0, fontSize: 14, color: T.text, fontFamily: FONT, backgroundColor: 'transparent', boxShadow: `inset 0 -1.5px 0 ${T.accent}`, ...(isWeb ? { outlineStyle: 'none' } as object : {}) } as ViewStyle,
  inputPhone: { fontSize: 16, height: 'auto', minHeight: 32 },
  count: { flexShrink: 0, fontSize: 11, color: T.dim, marginHorizontal: 6 },
  countOver: { color: '#f29090' },
  del: { flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 6 },
  trash: { minWidth: 28, height: 28, paddingHorizontal: 4, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  trashPhone: { minWidth: 44, height: 44 },
  trashArmed: { backgroundColor: '#d6453d' },
  when: { flexDirection: 'column', gap: 6, marginBottom: 6, marginLeft: 46 },
  whenPhone: { marginLeft: 0 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  chip: { minWidth: 44, minHeight: 36, paddingHorizontal: ringPad(12), borderWidth: RING, borderColor: T.line, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  chipPhone: { minHeight: 44 },
  chipOn: { backgroundColor: T.accentSoft, borderColor: T.accent },
  chipText: { fontSize: 13, color: T.text },
  rowMessage: { marginTop: 0, marginRight: 4, marginBottom: 8, marginLeft: 46, fontSize: 12, lineHeight: 16, color: '#f29090' },
  rowMessagePhone: { marginLeft: 0 },
  add: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6, marginLeft: 46 },
  addPhone: { marginLeft: 0 },
  addInput: { flex: 1, minWidth: 0, minHeight: 36, paddingHorizontal: ringPad(10), backgroundColor: T.bg, borderWidth: RING, borderColor: T.line, borderRadius: 8, fontSize: 14, color: T.text, fontFamily: FONT },
  addInputPhone: { minHeight: 44, fontSize: 16 },
  addGo: { flexShrink: 0, minHeight: 36, paddingHorizontal: 14, borderRadius: 999, borderWidth: 0, backgroundColor: T.accent, alignItems: 'center', justifyContent: 'center', color: T.accentInk, fontSize: 13, fontWeight: '600', fontFamily: FONT, cursor: 'pointer' } as ViewStyle,
  addGoPhone: { minHeight: 44 },
  addGoOff: { opacity: 0.5, cursor: 'default' } as unknown as ViewStyle,
  addGoText: { color: T.accentInk, fontSize: 13, fontWeight: '600' },
  full: { marginBottom: 10, color: T.dim, fontSize: 13 },
}));
