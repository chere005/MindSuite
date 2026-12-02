import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Platform, ScrollView, StyleSheet, TextInput } from 'react-native';
import { noteLanes, textLimit, type NoteField, type NoteLane } from '@planmind/core';
import { tone } from '../colors';
import { badColor, usePaint } from '../inplace/Inline';
import { useCtx, type PanelContext } from '../store';
import { T, themed } from '../theme';
import { ui } from '../ui-state';
import { Box, Btn, FONT, Txt, isWeb } from '../ui';
import { cls } from '../web';
import { editDraft, noteState, orphanDrafts, rebaseDraft, settleDraft, unsavedDrafts } from './week/noteDraft';

/**
 * The per-lane text blocks of the Week and Month panels (spec 7.6; the DOM app's panels/NoteSection.ts): one block for each lane, in lane
 * order, each a colored card with the list's name over a text area and its own Save. Week has Priorities; Month has Priorities and Notes.
 *
 * `fit` (the Month's Priorities on a desktop): the box is as tall as its words, up to `fitMax`. `cue` (the Month's compact Notes on a desktop):
 * a box of about two lines that scrolls inside itself, with a shadow along its bottom edge while there are more words below, a short cue
 * ("Too long", "Newer version") in place of the sentence, and the strip of cards scrolls sideways when the lanes do not fit side by side.
 * Phone layouts and the Week keep a box that fills its card.
 *
 * The text a block shows comes from noteState: the draft in ctx.drafts while it differs from the saved note, else the saved note. A draft lives
 * in memory under the note key, so a re-render, a poll or a picker change keeps it.
 *
 *   <NoteBlocks spec={{ scope: 'week', period: monday, field: 'priorities', label: 'priorities', placeholder: '…' }} lanes={view.priorities} />
 */
export type NoteSpec = {
  scope: 'week' | 'month';
  period: string;
  field: NoteField;
  /** Lower case noun for the text area's name: "Sam priorities". */
  label: string;
  placeholder: string;
};

/** Drafts of lists that no longer exist cannot be saved or seen; dropping them keeps the leave-page warning honest. */
export function dropOrphanDrafts(ctx: PanelContext): void {
  for (const key of orphanDrafts(ctx.drafts.keys(), new Set(ctx.lists.map(list => list.id)))) { ctx.drafts.delete(key); }
}

/** Registers the "a note holds unsent words" check with the shell (leaving the page asks, a new release waits). */
export function useNoteUnsent(ctx: PanelContext) {
  useEffect(() => ui.unsent(() => unsavedDrafts(ctx.drafts, ctx.session.notes, new Set(ctx.lists.map(l => l.id))).length > 0), [ctx]);
}

/** One block per lane of `lanes` (the view model's NoteLane list). `sec` names the strip (data-sec), as the panel's layout needs it. */
export function NoteBlocks({ spec, lanes, fit = false, cue = false, fitMax, style }: { spec: NoteSpec; lanes: NoteLane[]; fit?: boolean; cue?: boolean; fitMax?: number; style?: object }) {
  const ctx = useCtx();
  useNoteUnsent(ctx);
  useEffect(() => { dropOrphanDrafts(ctx); });
  const blocks = lanes.map(nl => <NoteBlock key={nl.key} ctx={ctx} spec={spec} nl={nl} fit={fit} cue={cue} fitMax={fitMax} />);
  // The Month's Notes cards sit in a strip that scrolls sideways when the lanes do not fit side by side.
  if (cue) {
    return <ScrollView horizontal contentContainerStyle={nb.lanesRow} style={[cls('wm-lanes'), style] as any}>{blocks}</ScrollView>;
  }
  return <Box className="wm-lanes" style={[nb.lanes, style]}>{blocks}</Box>;
}

function NoteBlock({ ctx, spec, nl: drawn, fit, cue, fitMax }: { ctx: PanelContext; spec: NoteSpec; nl: NoteLane; fit: boolean; cue: boolean; fitMax?: number }) {
  const paint = usePaint();
  const max = textLimit('note', 'week', false);
  const listId = drawn.lane.listId;
  const [armed, setArmed] = useState(false);
  const [height, setHeight] = useState<number | null>(null);
  const [more, setMore] = useState(false);
  const area = useRef<TextInput | null>(null);
  // The lane as the session holds it now, not as it was when the block was drawn.
  const current = (): NoteLane => noteLanes(ctx.session.notes, spec.scope, spec.period, spec.field, [ctx.lanes.find(l => l.listId === listId) ?? drawn.lane])[0]!;
  const nl = current(), state = noteState(nl, ctx.drafts.get(nl.key), max);
  const nameOf = (id: string) => ctx.lists.find(list => list.id === id)?.name ?? id;
  const by = nl.note?.updatedBy;
  const sentence = state.count.over ? `Use at most ${max} characters.`
    : state.moved ? `${by === ctx.me ? 'Changed on another device' : `${nameOf(by ?? '')} saved a newer version`} since you began.` : '';
  const status = sentence || (state.dirty ? 'Unsaved' : nl.note ? 'Saved' : '');
  const badge = state.count.over ? 'Too long' : state.moved ? 'Newer version' : '';
  const t = tone(drawn.lane.color);
  // A box that grows with its words is as tall as its content needs (web: measured on the box itself, released for the moment).
  useLayoutEffect(() => {
    if (!isWeb || !(fit || cue)) { return; }
    const el = area.current as unknown as HTMLTextAreaElement | null;
    if (!el) { return; }
    if (fit) {
      const was = el.style.height; el.style.height = '0px';
      const h = el.scrollHeight; el.style.height = was;
      if (h !== height) { setHeight(h); }
    }
    const below = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
    if (below !== more) { setMore(below); }
  });
  const save = async () => {
    const draft = ctx.drafts.get(nl.key), s = noteState(current(), draft, max);
    if (!draft || !s.dirty || s.count.over) { return; }
    const result = await ctx.send({ action: 'saveNote', scope: spec.scope, period: spec.period, listId, field: spec.field, text: s.text, revision: draft.revision });
    // Only what was sent is cleared; text typed while the write ran stays, now based on the saved revision.
    if (result.ok) { settleDraft(ctx.drafts, nl.key, s.text, current().revision); }
    paint();
  };
  const notice = state.count.over || state.moved;
  return (
    <Box className="wm-lane"
      data={{ c: drawn.lane.color, key: nl.key, list: listId, scope: spec.scope, period: spec.period, field: spec.field, notice: notice || null, moved: state.moved || null, dirty: state.dirty || null }}
      style={[nb.lane, { backgroundColor: t.bg, borderColor: t.line }]}>
      <Box className="wm-lane-head" style={nb.head}>
        <Box className="wm-swatch tone-dot" aria-hidden style={[nb.swatch, { backgroundColor: t.line }]} />
        <Txt heading={3} numberOfLines={1} style={[nb.name, { color: t.fg }]}>{drawn.lane.name}</Txt>
        {drawn.lane.you ? <Txt className="wm-you" style={[nb.you, { color: t.fg }]}>you</Txt> : null}
      </Box>
      <TextInput ref={area} multiline value={state.text} aria-label={`${drawn.lane.name} ${spec.label}`} placeholder={spec.placeholder} placeholderTextColor={t.fg}
        onChangeText={text => { editDraft(ctx.drafts, current(), text); paint(); }}
        onScroll={cue ? ((e: any) => { const n = e.nativeEvent; setMore(n.contentOffset.y + n.layoutMeasurement.height < n.contentSize.height - 1); }) : undefined}
        {...(isWeb ? { dataSet: { ...(fit ? { fit: '' } : {}), ...(cue ? { cue: '' } : {}), ...(more ? { more: '' } : {}) } } as object : {})}
        style={[cls('wm-text'), nb.text, { color: t.fg }, fit && height !== null && { height: fitMax ? Math.min(height, fitMax) : height }, cue && nb.cueText,
          cue && more && isWeb && ({ boxShadow: `inset 0 -10px 8px -8px rgba(0,0,0,.35)` } as object)] as any} />
      <Box className="wm-lane-foot" style={nb.foot}>
        <Txt className="wm-count" style={[nb.small, { color: state.count.over ? badColor() : t.fg }, cue && notice && nb.gone]}>{`${state.count.used} / ${state.count.max}`}</Txt>
        <Txt className="wm-state" role="status" style={[nb.small, nb.state, { color: t.fg }, cue && (notice || state.dirty) && nb.srOnly]}>{status}</Txt>
        <Txt className="wm-cue" aria-hidden {...(isWeb ? { title: sentence } as object : {})} style={[nb.small, { color: state.count.over ? badColor() : t.fg }, (!cue || !badge) && nb.gone]}>{badge}</Txt>
        <Btn className="text-button" data={{ act: 'reload' }} style={!state.dirty && nb.gone}
          onPress={() => { if (!armed) { setArmed(true); return; } ctx.drafts.delete(nl.key); setArmed(false); paint(); void ctx.state.refresh(); }}>
          <Txt style={[nb.link, { color: t.fg }]}>{armed ? 'Discard draft?' : 'Reload saved'}</Txt>
        </Btn>
        <Btn className="text-button" data={{ act: 'keep' }} style={!state.moved && nb.gone} onPress={() => { rebaseDraft(ctx.drafts, current()); paint(); }}>
          <Txt style={[nb.link, { color: t.fg }]}>Keep mine</Txt>
        </Btn>
        <Btn className="primary" data={{ act: 'save' }} label="Save" disabled={!state.dirty || state.count.over || ctx.busy} onPress={() => void save()}
          style={[nb.save, (!state.dirty || state.count.over || ctx.busy) && nb.off, cue && notice && nb.gone]}>
          <Txt style={nb.saveText}>Save</Txt>
        </Btn>
      </Box>
    </Box>
  );
}

const nb = themed(() => StyleSheet.create({
  lanes: { flexDirection: 'row', gap: 8, minWidth: 0 },
  lanesRow: { flexDirection: 'row', gap: 8 },
  lane: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, flexDirection: 'column', paddingVertical: 6, paddingHorizontal: 8, borderRadius: 8, borderWidth: 1 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
  swatch: { width: 8, height: 8, borderRadius: 4 },
  name: { fontSize: 12, fontWeight: '600', flexShrink: 1, minWidth: 0 },
  you: { fontSize: 11, opacity: 0.8 },
  text: {
    flexGrow: 1, minHeight: 0, width: '100%', paddingVertical: 2, paddingHorizontal: 0, fontFamily: FONT, fontSize: 13, lineHeight: 19.5,
    ...Platform.select({ web: { resize: 'none', overflowY: 'auto', outlineOffset: 4 } as object, default: { textAlignVertical: 'top' } }),
  },
  cueText: { flexGrow: 0, height: 44 },
  foot: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 4 },
  small: { fontSize: 11 },
  state: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  srOnly: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', opacity: 0 },
  gone: { display: 'none' },
  link: { fontSize: 11, textDecorationLine: 'underline' },
  save: { marginLeft: 'auto', minHeight: 28, paddingVertical: 4, paddingHorizontal: 12, borderRadius: 8, backgroundColor: T.accent, alignItems: 'center', justifyContent: 'center' },
  off: { opacity: 0.5 },
  saveText: { color: T.accentInk, fontSize: 12, fontWeight: '700' },
}));
