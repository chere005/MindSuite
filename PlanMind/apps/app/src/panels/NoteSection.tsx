import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Platform, ScrollView, StyleSheet, TextInput, type TextStyle, type ViewStyle } from 'react-native';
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
 * `look` is where the cards are drawn (the DOM app's weekmonth.css rules for each place):
 * - 'tall': the desktop Week, a card that fills its column, the box filling the card (a vertical grip, never shorter than 160px);
 * - 'phone': a phone tab, cards stacked, a box of 200px at least in 16px words (the keyboard does not zoom the page);
 * - 'fit': the desktop Month's Priorities, a box as tall as its words (two lines when empty), its card shrinking with the side column's share;
 *   the name and the recovery buttons share the first row, the count, the state and Save the last;
 * - 'cue': the desktop Month's Notes, three rows and never a fourth: the name and one word or button (Saved, or Reload saved once there is a
 *   draft), a box of about two lines that scrolls inside itself, the count and Save; a notice takes the place of what it makes useless (a short
 *   cue for the sentence, which stays for a screen reader and a tooltip). The strip of cards scrolls sideways when the lanes do not fit.
 * A 'fit' or 'cue' box that holds more words than it shows has a shadow along its bottom edge (data-more) until it is scrolled to its end.
 *
 * The text a block shows comes from noteState: the draft in ctx.drafts while it differs from the saved note, else the saved note. A draft lives
 * in memory under the note key, so a re-render, a poll or a picker change keeps it.
 *
 *   <NoteBlocks spec={{ scope: 'week', period: monday, field: 'priorities', label: 'priorities', placeholder: '…' }} lanes={view.priorities} look="tall" />
 */
export type NoteSpec = {
  scope: 'week' | 'month';
  period: string;
  field: NoteField;
  /** Lower case noun for the text area's name: "Sam priorities". */
  label: string;
  placeholder: string;
};
export type NoteLook = 'tall' | 'phone' | 'fit' | 'cue';

/** Drafts of lists that no longer exist cannot be saved or seen; dropping them keeps the leave-page warning honest. */
export function dropOrphanDrafts(ctx: PanelContext): void {
  for (const key of orphanDrafts(ctx.drafts.keys(), new Set(ctx.lists.map(list => list.id)))) { ctx.drafts.delete(key); }
}

/** Registers the "a note holds unsent words" check with the shell (leaving the page asks, a new release waits). */
export function useNoteUnsent(ctx: PanelContext) {
  useEffect(() => ui.unsent(() => unsavedDrafts(ctx.drafts, ctx.session.notes, new Set(ctx.lists.map(l => l.id))).length > 0), [ctx]);
}

/** One block per lane of `lanes` (the view model's NoteLane list). */
export function NoteBlocks({ spec, lanes, look, style }: { spec: NoteSpec; lanes: NoteLane[]; look: NoteLook; style?: object }) {
  const ctx = useCtx();
  useNoteUnsent(ctx);
  useEffect(() => { dropOrphanDrafts(ctx); });
  const strip = useRef<any>(null);
  const blocks = lanes.map(nl => <NoteBlock key={nl.key} ctx={ctx} spec={spec} nl={nl} look={look} strip={strip} />);
  if (look === 'cue') {
    if (!isWeb) { return <ScrollView horizontal contentContainerStyle={nb.stripRow} style={[nb.strip, style]}>{blocks}</ScrollView>; }
    return <Box ref={strip} className="wm-lanes" style={[nb.strip, nb.stripWeb, nb.stripRow, style]}>{blocks}</Box>;
  }
  return <Box className="wm-lanes" style={[look === 'tall' ? nb.lanesTall : look === 'fit' ? nb.lanesFit : nb.lanesPhone, style]}>{blocks}</Box>;
}

/** What the twin that measures a box takes from it: everything that decides how its words wrap and how tall they are. */
const TWIN_STYLES = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight', 'wordSpacing', 'tabSize', 'textIndent', 'textTransform', 'whiteSpace', 'wordBreak', 'overflowWrap', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'] as const;
/**
 * The height a box needs for its words, measured on a hidden twin (same width, font and padding), never on the box itself: releasing the live
 * box makes the column's other scrollers roomier for a moment, and WebKit clamps their scroll positions for good when that happens.
 */
function measure(text: HTMLTextAreaElement): number | null {
  if (!text.offsetWidth) { return null; }
  const style = getComputedStyle(text), twin = text.ownerDocument.createElement('textarea');
  twin.setAttribute('aria-hidden', 'true');
  twin.tabIndex = -1;
  twin.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;height:0;min-height:0;max-height:none;margin:0;border:0;overflow:hidden;resize:none;box-sizing:border-box';
  for (const name of TWIN_STYLES) { (twin.style as unknown as Record<string, string>)[name] = (style as unknown as Record<string, string>)[name]!; }
  twin.style.width = `${text.getBoundingClientRect().width - Math.max(0, text.offsetWidth - text.clientWidth)}px`;
  twin.value = text.value;
  text.ownerDocument.body.append(twin);
  const height = twin.scrollHeight;
  twin.remove();
  return height;
}

function NoteBlock({ ctx, spec, nl: drawn, look, strip }: { ctx: PanelContext; spec: NoteSpec; nl: NoteLane; look: NoteLook; strip: React.RefObject<any> }) {
  const paint = usePaint();
  const max = textLimit('note', 'week', false);
  const listId = drawn.lane.listId;
  const [armed, setArmed] = useState(false);
  const [height, setHeight] = useState<number | null>(null);
  const [more, setMore] = useState(false);
  const area = useRef<TextInput | null>(null);
  const card = useRef<any>(null);
  const fit = look === 'fit', cue = look === 'cue', compact = fit || cue;
  // The lane as the session holds it now, not as it was when the block was drawn.
  const current = (): NoteLane => noteLanes(ctx.session.notes, spec.scope, spec.period, spec.field, [ctx.lanes.find(l => l.listId === listId) ?? drawn.lane])[0]!;
  const nl = current(), state = noteState(nl, ctx.drafts.get(nl.key), max);
  const nameOf = (id: string) => ctx.lists.find(list => list.id === id)?.name ?? id;
  const by = nl.note?.updatedBy;
  const sentence = state.count.over ? `Use at most ${max} characters.`
    : state.moved ? `${by === ctx.me ? 'Changed on another device' : `${nameOf(by ?? '')} saved a newer version`} since you began.` : '';
  const status = sentence || (state.dirty ? 'Unsaved' : nl.note ? 'Saved' : '');
  const badge = state.count.over ? 'Too long' : state.moved ? 'Newer version' : '';
  const notice = state.count.over || state.moved;
  if (!state.dirty && armed) { setArmed(false); }
  const t = tone(drawn.lane.color);

  // A box that grows with its words is as tall as they need; a box that cuts words off says so. Again when the column changes width.
  const look2 = () => {
    const el = area.current as unknown as HTMLTextAreaElement | null;
    if (!isWeb || !el || !compact) { return; }
    if (fit) { const h = measure(el); if (h !== null && h !== height) { setHeight(h); } }
    const below = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
    if (below !== more) { setMore(below); }
  };
  useLayoutEffect(look2);
  useEffect(() => {
    const el = area.current as unknown as HTMLTextAreaElement | null;
    if (!isWeb || !el || !compact || typeof ResizeObserver === 'undefined') { return undefined; }
    let width = el.clientWidth;
    const watch = new ResizeObserver(() => {
      const below = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
      setMore(below);
      if (fit && el.clientWidth !== width) { width = el.clientWidth; requestAnimationFrame(() => { if (el.isConnected) { const h = measure(el); if (h !== null) { setHeight(h); } } }); }
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, [compact, fit]);
  // Save repaints when a write starts or ends (it is off while one runs).
  useEffect(() => ctx.state.subscribe(change => { if (change === 'busy') { paint(); } }), [ctx, paint]);

  const save = async () => {
    const draft = ctx.drafts.get(nl.key), s = noteState(current(), draft, max);
    if (!draft || !s.dirty || s.count.over) { return; }
    const result = await ctx.send({ action: 'saveNote', scope: spec.scope, period: spec.period, listId, field: spec.field, text: s.text, revision: draft.revision });
    // Only what was sent is cleared; text typed while the write ran stays, now based on the saved revision.
    if (result.ok) { settleDraft(ctx.drafts, nl.key, s.text, current().revision); }
    paint();
  };
  // A first press asks; the second throws the draft away and shows what is saved.
  const reloadPress = () => { if (!armed) { setArmed(true); return; } ctx.drafts.delete(nl.key); setArmed(false); paint(); void ctx.state.refresh(); };
  // A card the keyboard or a click reaches in the Notes strip is brought whole into view; only the strip is scrolled.
  const reveal = () => {
    const s = strip.current as HTMLElement | null, c = card.current as HTMLElement | null;
    if (!isWeb || !cue || !s || !c || s.scrollWidth <= s.clientWidth) { return; }
    const [around, box] = [s.getBoundingClientRect(), c.getBoundingClientRect()];
    if (box.left < around.left) { s.scrollLeft += box.left - around.left; } else if (box.right > around.right) { s.scrollLeft += box.right - around.right; }
  };

  const phone = look === 'phone';
  const link = (style?: object) => [nb.link, phone && nb.linkPhone, compact && nb.linkCompact, webInk(t.fg), style];
  const reload = (style?: object) => (
    <Btn key="reload" className="text-button" data={{ act: 'reload' }} onPress={reloadPress} style={[link(style), !state.dirty && nb.gone]}>
      <Txt style={[nb.linkText, { color: t.fg }]}>{armed ? 'Discard draft?' : 'Reload saved'}</Txt>
    </Btn>
  );
  const keep = (style?: object) => (
    <Btn key="keep" className="text-button" data={{ act: 'keep' }} onPress={() => { rebaseDraft(ctx.drafts, current()); paint(); }} style={[link(style), !state.moved && nb.gone]}>
      <Txt style={[nb.linkText, { color: t.fg }]}>Keep mine</Txt>
    </Btn>
  );
  const off = !state.dirty || state.count.over || ctx.busy;
  const saveBtn = (style?: object) => (
    <Btn key="save" className="primary" data={{ act: 'save' }} label="Save" disabled={off} onPress={() => void save()}
      style={[nb.save, phone && nb.savePhone, fit && nb.saveFit, cue && nb.saveCue, off && nb.off, style]}>
      <Txt style={nb.saveText}>Save</Txt>
    </Btn>
  );
  const countEl = (style?: object) => <Txt key="count" className={state.count.over ? 'wm-count over' : 'wm-count'} style={[nb.small, { color: state.count.over ? badColor() : t.fg }, state.count.over && nb.bold, cue && nb.nowrap, style]}>{`${state.count.used} / ${state.count.max}`}</Txt>;
  const stateEl = (style?: object) => <Txt key="state" className="wm-state" role="status" style={[nb.small, nb.bold, { color: t.fg }, style]}>{status}</Txt>;
  const cueEl = (style?: object) => <Txt key="cue" className="wm-cue" aria-hidden {...(isWeb ? { title: sentence } as object : {})} style={[nb.small, nb.bold, nb.nowrap, { color: state.count.over ? badColor() : t.fg }, style, (!cue || !badge) && nb.gone]}>{badge}</Txt>;
  const head = (extra?: React.ReactNode) => (
    <Box className="wm-lane-head" style={[nb.head, !phone && nb.headDesk, compact && nb.headCompact]}>
      <Box className="wm-swatch tone-dot" aria-hidden style={[nb.swatch, { backgroundColor: t.line, borderColor: t.line }]} />
      <Txt heading={3} numberOfLines={1} {...(isWeb ? { title: drawn.lane.name } as object : {})} style={[nb.name, !phone && nb.nameDesk, { color: t.fg }, cue && nb.nameCue]}>{drawn.lane.name}</Txt>
      {drawn.lane.you ? <Txt className="wm-you" style={[nb.you, { color: t.fg }, cue && state.dirty && nb.gone]}>you</Txt> : null}
      {extra}
    </Box>
  );

  const words = (
    <TextInput ref={area} multiline value={state.text} aria-label={`${drawn.lane.name} ${spec.label}`} placeholder={spec.placeholder} placeholderTextColor={placeholder(t.fg)}
      onChangeText={text => { editDraft(ctx.drafts, current(), text); paint(); }}
      onScroll={compact ? (() => look2()) as never : undefined}
      onFocus={cue ? reveal : undefined}
      {...(isWeb ? { dataSet: { ...(fit ? { fit: '' } : {}), ...(cue ? { cue: '' } : {}), ...(more ? { more: '' } : {}) } } as object : {})}
      style={[cls('wm-text'), nb.text, { color: t.fg }, look === 'tall' ? nb.textTall : phone ? nb.textPhone : fit ? nb.textFit : nb.textCue,
        fit && height !== null && { height }, compact && more && ({ boxShadow: `inset 0 -12px 8px -8px ${t.line}` } as object)] as any} />
  );

  const data = { c: drawn.lane.color, key: nl.key, list: listId, scope: spec.scope, period: spec.period, field: spec.field, notice: notice || null, moved: state.moved || null, dirty: state.dirty || null };
  const laneStyle = [nb.lane, { backgroundColor: t.bg, borderColor: t.line }, webInk(t.fg), look === 'tall' ? nb.laneTall : phone ? nb.lanePhone : fit ? nb.laneFit : nb.laneCue];

  if (fit) {
    // Name | Reload saved | Keep mine; the words; count | state | Save; a notice's sentence on a row of its own, and both recovery buttons on one under it.
    return (
      <Box ref={card} className="wm-lane" data={data} style={laneStyle}>
        {head(state.moved ? null : <>{reload(nb.fitHeadBtn)}{keep(nb.fitHeadBtn)}</>)}
        {words}
        <Box className="wm-lane-foot" style={nb.fitFoot}>
          {countEl()}
          {stateEl([nb.fitState, notice && nb.gone])}
          {saveBtn()}
        </Box>
        {notice ? <Box style={nb.fitRow}>{stateEl(nb.fitSentence)}</Box> : null}
        {state.moved ? <Box style={[nb.fitRow, nb.fitRecover]}>{reload()}{keep()}</Box> : null}
      </Box>
    );
  }
  if (cue) {
    return (
      <Box ref={card} className="wm-lane" data={data} style={laneStyle}>
        {/* The first row's word or button comes after the words in the page (Tab goes from the box to Reload saved, then Save); it is drawn over a
            spacer of its own size at the end of the name's row. */}
        {head(<Txt aria-hidden style={[nb.small, nb.cueSpacer]}>{state.dirty ? (armed ? 'Discard draft?' : 'Reload saved') : status}</Txt>)}
        {words}
        <Box style={nb.cueCorner}>{stateEl([nb.cueState, state.dirty && srOnly])}{reload(nb.cueReload)}</Box>
        <Box className="wm-lane-foot" style={nb.cueFoot}>
          {countEl([nb.cueCount, state.moved && nb.gone])}
          {state.moved ? cueEl(nb.cueLeft) : null}
          <Box style={nb.cueRight}>
            {state.moved ? null : cueEl()}
            {keep()}
            {notice ? null : saveBtn()}
          </Box>
        </Box>
      </Box>
    );
  }
  return (
    <Box ref={card} className="wm-lane" data={data} style={laneStyle}>
      {head()}
      {words}
      <Box className="wm-lane-foot" style={nb.foot}>
        {countEl()}
        {stateEl(nb.stateGrow)}
        {reload()}
        {keep()}
        {saveBtn()}
      </Box>
    </Box>
  );
}

/** The DOM app's placeholder: the card's text color at 65%. */
const placeholder = (fg: string) => (/^#[0-9a-f]{6}$/i.test(fg) ? `${fg}a6` : fg);
/** The card's words color on the web element itself (what the contrast checks read). */
const webInk = (color: string): ViewStyle | null => (isWeb ? ({ color } as ViewStyle) : null);
const srOnly: ViewStyle = { position: 'absolute', width: 1, height: 1, overflow: 'hidden', opacity: 0 };

const nb = themed(() => StyleSheet.create({
  lanesTall: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, minWidth: 0, flexGrow: 1, flexShrink: 1, flexBasis: 0, minHeight: 0, alignContent: 'stretch', ...Platform.select({ web: { overflowY: 'auto', overscrollBehavior: 'contain', scrollbarWidth: 'thin' } as object, default: {} }) },
  lanesPhone: { flexDirection: 'column', gap: 12 },
  lanesFit: { flexDirection: 'column', gap: 8, flexGrow: 0, flexShrink: 1, flexBasis: 'auto', minHeight: 0 },
  strip: { flexGrow: 1, flexShrink: 1, minWidth: 0, minHeight: 0 },
  stripWeb: { overflowX: 'auto', overflowY: 'hidden', overscrollBehavior: 'contain', scrollbarWidth: 'thin', scrollSnapType: 'x proximity' } as unknown as ViewStyle,
  stripRow: { flexDirection: 'row', gap: 8, alignItems: 'stretch' },
  lane: { minWidth: 0, flexDirection: 'column', borderRadius: 12, borderWidth: 1, paddingTop: 10, paddingHorizontal: 12, paddingBottom: 8 },
  laneTall: { flexGrow: 1, flexShrink: 1, flexBasis: 180, minHeight: 0 },
  lanePhone: {},
  // A card never shrinks past its three rows (the box keeps its two lines): the long card gives up the room.
  laneFit: { flexGrow: 0, flexShrink: 1, flexBasis: 'auto', minHeight: 105, paddingTop: 5, paddingBottom: 5, paddingHorizontal: 10, gap: 3 },
  laneCue: { flexGrow: 1, flexShrink: 0, flexBasis: 156, minWidth: 156, minHeight: 0, paddingTop: 4, paddingBottom: 4, paddingHorizontal: 8, gap: 3, ...(isWeb ? { scrollSnapAlign: 'start' } as object : {}) },
  head: { flexDirection: 'row', alignItems: 'center', gap: 7, minWidth: 0, marginBottom: 6 },
  headDesk: { marginBottom: 2 },
  headCompact: { marginBottom: 0, minHeight: 16 },
  swatch: { width: 9, height: 9, borderRadius: 5, borderWidth: 1, flexShrink: 0 },
  name: { fontSize: 13, fontWeight: '600', flexShrink: 1, minWidth: 0 },
  nameDesk: { fontSize: 11, lineHeight: 16 },
  nameCue: { minWidth: 24 },
  you: { fontSize: 11, flexShrink: 0 },
  text: {
    width: '100%', fontFamily: FONT, fontSize: 13, lineHeight: 19.5, borderRadius: 8, backgroundColor: 'transparent',
    ...Platform.select({ web: { overflowY: 'auto', outlineOffset: 2, touchAction: 'manipulation' } as object, default: { textAlignVertical: 'top' } }),
  },
  textTall: { flexGrow: 1, flexShrink: 1, minHeight: 160, paddingVertical: 6, paddingHorizontal: 2, ...Platform.select({ web: { resize: 'vertical' } as object, default: {} }) },
  textPhone: { minHeight: 200, fontSize: 16, lineHeight: 27.2, paddingVertical: 6, paddingHorizontal: 2, ...Platform.select({ web: { resize: 'vertical' } as object, default: {} }) },
  textFit: { flexGrow: 0, flexShrink: 1, minHeight: 43, padding: 2, ...Platform.select({ web: { resize: 'none', outlineOffset: 0 } as object, default: {} }) },
  textCue: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minHeight: 0, padding: 2, ...Platform.select({ web: { resize: 'none', outlineOffset: 0 } as object, default: {} }) },
  foot: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 10, rowGap: 4, marginTop: 6 },
  stateGrow: { marginRight: 'auto' },
  small: { fontSize: 11, lineHeight: 16 },
  bold: { fontWeight: '600' },
  nowrap: isWeb ? ({ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } as unknown as TextStyle) : {},
  gone: { display: 'none' },
  link: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 0 },
  linkPhone: { minHeight: 44 },
  linkCompact: { minHeight: 0, flexShrink: 0 },
  linkText: { fontSize: 11, lineHeight: 16, textDecorationLine: 'underline', ...(isWeb ? { whiteSpace: 'nowrap' } as object : {}) },
  save: { minHeight: 34, paddingVertical: 6, paddingHorizontal: 16, borderRadius: 8, backgroundColor: T.accent, alignItems: 'center', justifyContent: 'center' },
  savePhone: { minHeight: 44 },
  saveFit: { minHeight: 28, paddingVertical: 0, paddingHorizontal: 14, marginLeft: 'auto' },
  saveCue: { minHeight: 24, height: 24, paddingVertical: 0, paddingHorizontal: 12 },
  off: { opacity: 0.5 },
  saveText: { color: T.accentInk, fontSize: 12, fontWeight: '700' },
  // The Month's Priorities card.
  fitHeadBtn: { marginLeft: 8 },
  fitFoot: { flexDirection: 'row', alignItems: 'center', gap: 0 },
  fitState: { paddingLeft: 8, flexShrink: 1, minWidth: 0 },
  fitRow: { flexDirection: 'row', alignItems: 'center' },
  fitSentence: { flexShrink: 1 },
  fitRecover: { justifyContent: 'space-between' },
  // The Month's Notes card.
  cueState: { paddingLeft: 6, fontWeight: '400', flexShrink: 0, ...(isWeb ? { whiteSpace: 'nowrap' } as object : {}) },
  cueReload: { paddingLeft: 6 },
  cueSpacer: { marginLeft: 'auto', paddingLeft: 6, opacity: 0, flexShrink: 0, ...(isWeb ? { whiteSpace: 'nowrap' } as object : {}) },
  cueCorner: { position: 'absolute', top: 5, right: 9, height: 16, flexDirection: 'row', alignItems: 'center' },
  cueFoot: { height: 24, flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
  cueCount: { flexShrink: 1, minWidth: 0 },
  cueLeft: { flexShrink: 1, minWidth: 0 },
  cueRight: { marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 },
}));
