import { RING, ringPad } from '../../ring';
import { useLayoutEffect, useRef, useState } from 'react';
import { Platform, StyleSheet } from 'react-native';
import { TextInput } from '../../Typography';
import { noteLanes, textLimit, type NoteLane } from '@planmind/core';
import { tone } from '../../colors';
import { badColor } from '../../inplace/Inline';
import { usePaint } from '../../inplace/Inline';
import { useCtx, type PanelContext } from '../../store';
import { T, themed } from '../../theme';
import { Box, Btn, FONT, Txt, isWeb } from '../../ui';
import { cls } from '../../web';
import { editDraft, noteState, rebaseDraft, settleDraft } from '../week/noteDraft';
import { Count, Swatch, ks, type Kit } from './kit';

/**
 * The Day's Notes (the DOM app's day/DayNotes.ts): a text per lane, its counter, Save, and a draft that lives in memory under the note key
 * (ctx.drafts), so leaving the day and coming back keeps it. A save the other person's newer note overtook offers Keep mine or Reload saved.
 * On a desktop the boxes sit side by side under the schedule and grow with their words up to six lines; a phone shows one lane's box at a
 * time (a choice of whose notes over it when there are more) and lets it fill the tab.
 */
const MAX = () => textLimit('note', 'day', false);
// The lane a phone shows when there is more than one (one text area on screen).
let phoneLane = '';

export function DayNotes({ kit }: { kit: Kit }) {
  const ctx = useCtx();
  const paint = usePaint();
  const lanes = kit.view.notes;
  if (kit.phone && lanes.length > 1) {
    if (!lanes.some(n => n.lane.listId === phoneLane)) { phoneLane = lanes[0]!.lane.listId; }
    const shown = lanes.findIndex(n => n.lane.listId === phoneLane);
    return (
      <Box role="region" aria-label="Notes" className="day-sec day-notes" style={ns.secPhone}>
        <Box className="day-seg" role="group" aria-label="Whose notes" style={ns.seg}>
          {lanes.map(n => {
            const on = n.lane.listId === phoneLane, t = tone(n.lane.color);
            return (
              <Btn key={n.lane.listId} className="day-segbtn" data={{ c: n.lane.color, list: n.lane.listId }} aria={{ pressed: String(on) }}
                onPress={() => { phoneLane = n.lane.listId; paint(); }} style={[ns.segBtn, on && { backgroundColor: t.bg, borderColor: t.line }]}>
                <Swatch color={n.lane.color} /><Txt style={[ns.segText, on && { color: t.fg }]}>{n.lane.name}</Txt>
              </Btn>
            );
          })}
        </Box>
        <Note key={lanes[shown]!.key} ctx={ctx} kit={kit} nl={lanes[shown]!} index={shown} />
      </Box>
    );
  }
  return (
    <Box role="region" aria-label="Notes" className="day-sec day-notes" style={kit.phone ? ns.secPhone : ns.secWide}>
      <Txt heading={2} className="day-label" style={[ks.label, kit.phone && ks.labelPhone, kit.phone && ns.srOnly]}>Notes</Txt>
      <Box className={`day-notelanes n${Math.min(Math.max(lanes.length, 1), 4)}`} style={[ns.lanes, kit.phone && ns.lanesPhone]}>
        {lanes.map((n, i) => <Note key={n.key} ctx={ctx} kit={kit} nl={n} index={i} />)}
      </Box>
    </Box>
  );
}

/**
 * The height a note's words took the last time they were measured, by the box's key: the same words in the same width are the same height, so a
 * redraw that changes neither reuses it instead of releasing the box and reading its scrollHeight, which forces a layout of the whole page.
 */
const grown = new Map<string, { text: string; width: number; h: number }>();
const GROWN_MAX = 64;

function Note({ ctx, kit, nl: drawn, index }: { ctx: PanelContext; kit: Kit; nl: NoteLane; index: number }) {
  const paint = usePaint();
  const [failed, setFailed] = useState<{ message: string; revision: number } | null>(null);
  const area = useRef<TextInput | null>(null);
  const [height, setHeight] = useState<number | null>(null);
  const key = drawn.key, listId = drawn.lane.listId;
  // The lane as the session holds it now, not as it was when the block was drawn.
  const current = (): NoteLane => noteLanes(ctx.session.notes, 'day', ctx.date, 'notes', [ctx.lanes.find(l => l.listId === listId) ?? drawn.lane])[0]!;
  const st = noteState(current(), ctx.drafts.get(key), MAX());
  const t = tone(drawn.lane.color);
  // A refusal is said until the note is drawn from newer data (the DOM app drew the panel again then, which forgot it).
  const failure = failed && failed.revision === current().revision ? failed.message : '';
  const setFailure = (message: string) => setFailed(message ? { message, revision: current().revision } : null);
  // Desktop notes grow up to the height limit (six lines); a phone's box fills the tab instead.
  useLayoutEffect(() => {
    if (kit.phone || !isWeb) { return; }
    const el = area.current as unknown as HTMLTextAreaElement | null;
    if (!el) { return; }
    const width = el.clientWidth, hit = grown.get(key);
    if (hit && hit.text === el.value && hit.width === width) { if (height !== hit.h) { setHeight(hit.h); } return; }
    const top = el.scrollTop, was = el.style.height;
    el.style.height = 'auto';
    const h = Math.min(124, Math.max(52, el.scrollHeight));
    el.style.height = was;
    el.scrollTop = top;
    if (grown.size >= GROWN_MAX && !grown.has(key)) { grown.clear(); }
    grown.set(key, { text: el.value, width, h });
    if (h !== height) { setHeight(h); }
  });
  const status = failure || (st.moved ? 'Changed elsewhere' : st.dirty ? 'Unsaved' : current().note ? 'Saved' : '');
  const canSave = st.dirty && !st.count.over && !ctx.busy;
  const save = async () => {
    const draft = ctx.drafts.get(key), s = noteState(current(), draft, MAX());
    if (!draft || !s.dirty || s.count.over || ctx.busy) { return; }
    const result = await ctx.send({ action: 'saveNote', scope: 'day', period: ctx.date, listId, field: 'notes', text: s.text, revision: draft.revision });
    // Only what was sent is cleared; text typed while the write ran stays a draft, now based on the saved revision.
    if (result.ok) { settleDraft(ctx.drafts, key, s.text, current().revision); setFailure(''); }
    else if (!result.skipped) { setFailure(result.message); }
    paint();
  };
  return (
    <Box className="day-note" data={{ c: drawn.lane.color, key, list: listId }} style={[ns.note, { backgroundColor: t.bg, borderColor: t.line }, kit.phone && ns.notePhone]}>
      <Box className="day-note-name" style={ns.name}>
        <Swatch color={drawn.lane.color} />
        <Txt style={[ns.nameText, { color: t.fg }]}>{`${drawn.lane.name}${drawn.lane.you ? ' · you' : ''}`}</Txt>
      </Box>
      <TextInput ref={area} multiline value={st.text} aria-label={`Notes for ${drawn.lane.name}`} placeholder="Notes for the day…" placeholderTextColor={t.fg}
        {...(isWeb ? { id: `day-note-${index}` } : {})}
        onChangeText={text => { editDraft(ctx.drafts, current(), text); setFailure(''); paint(); }}
        style={[cls('day-note-text'), ns.text, { color: t.fg }, kit.phone ? ns.textPhone : [ns.textWide, height !== null && { height }]] as any} />
      <Box className="day-note-foot" style={ns.foot}>
        <Box className="day-note-meta" style={ns.meta}>
          <Count text={`${st.count.used} / ${st.count.max}`} over={st.count.over} style={{ color: st.count.over ? badColor() : t.fg }} />
          <Txt className="day-note-status" aria-live="polite" style={[ns.status, { color: t.fg }]}>{status}</Txt>
          {/* The saved note moved on after this draft began: take the saved text, or keep mine over it. */}
          <Btn className="day-note-reload" style={!st.moved && ns.gone} onPress={() => { ctx.drafts.delete(key); setFailure(''); paint(); }}>
            <Txt style={[ns.link, { color: t.fg }]}>Reload saved</Txt>
          </Btn>
          <Btn className="day-note-keep" style={!st.moved && ns.gone} onPress={() => { rebaseDraft(ctx.drafts, current()); setFailure(''); paint(); }}>
            <Txt style={[ns.link, { color: t.fg }]}>Keep mine</Txt>
          </Btn>
        </Box>
        <Btn className="primary day-note-save" label="Save" disabled={!canSave} onPress={() => void save()} style={[ns.save, kit.phone && ns.savePhone, !canSave && ns.off]}>
          <Txt style={ns.saveText}>Save</Txt>
        </Btn>
      </Box>
    </Box>
  );
}

const ns = themed(() => StyleSheet.create({
  secWide: { marginTop: 10, flexShrink: 0, minWidth: 0 },
  secPhone: { flexGrow: 1, flexShrink: 1, minHeight: 0, flexDirection: 'column', margin: 0 },
  srOnly: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', opacity: 0, margin: 0 },
  lanes: { flexDirection: 'row', gap: 8 },
  lanesPhone: { flexGrow: 1, minHeight: 0 },
  note: { flexGrow: 1, flexShrink: 1, flexBasis: 0, flexDirection: 'column', minWidth: 0, paddingVertical: ringPad(6), paddingHorizontal: ringPad(8), borderRadius: 8, borderWidth: RING },
  notePhone: { flexGrow: 1, minHeight: 0 },
  name: { flexDirection: 'row', alignItems: 'center' },
  nameText: { fontSize: 11 },
  text: {
    width: '100%', paddingVertical: 2, paddingHorizontal: 0, fontFamily: FONT, fontSize: 13, lineHeight: 19.5,
    ...Platform.select({ web: { outlineOffset: 4, resize: 'none', overflowY: 'auto' } as object, default: { textAlignVertical: 'top' } }),
  },
  textWide: { flexShrink: 0, minHeight: 52, maxHeight: 124 },
  textPhone: { flexGrow: 1, minHeight: 0, fontSize: 16, lineHeight: 24 },
  foot: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', rowGap: 4, columnGap: 8, marginTop: 4 },
  meta: { flexGrow: 1, flexShrink: 1, flexBasis: 90, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', rowGap: 2, columnGap: 8 },
  status: { flexGrow: 1, flexShrink: 1, minWidth: 0, fontSize: 11 },
  link: { fontSize: 11, textDecorationLine: 'underline' },
  gone: { display: 'none' },
  save: { marginLeft: 'auto', minHeight: 28, paddingVertical: 4, paddingHorizontal: 12, borderRadius: 999, backgroundColor: T.accent, alignItems: 'center', justifyContent: 'center' },
  savePhone: { minHeight: 44 },
  off: { opacity: 0.5 },
  saveText: { color: T.accentInk, fontSize: 12, fontWeight: '600' },
  seg: { flexDirection: 'row', gap: 6, marginBottom: 8 },
  segBtn: { flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingVertical: ringPad(2), paddingHorizontal: ringPad(12), borderWidth: RING, borderColor: T.line, borderRadius: 999 },
  segText: { fontSize: 12, color: T.text },
}));
