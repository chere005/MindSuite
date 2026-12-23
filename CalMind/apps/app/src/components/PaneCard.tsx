/**
 * One card of the wide Calendar's and Reminders' right pane (see panecards.ts
 * for the budget).
 *
 * The pane is a column of these on a recessed well: a card is a distinct
 * surface with a clear border, an optional header row with its own rule under
 * it, and a body. The wide shell draws the Add and editor cards itself; the
 * section's screen hands over its two resting cards (restpane.ts), and they learn their
 * room from the context the shell wraps them in — the shell cannot reach into
 * a screen's scroll view to measure it, so each card reports its own natural
 * height (header + content) up through the same context.
 *
 * `variant="bare"` is the pane's other life: below 1180 px, or in another
 * section, the open item fills the whole pane with no card around it. The tree
 * is the SAME in both variants — root, bar slot, header slot, body — only the
 * styles and the empty slots change, so the editor inside never remounts when
 * the window crosses 1180 px and keeps what was typed.
 */
import { RING, ringPad, useRingPx } from '../ring';
import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { Platform, StyleSheet, View, type LayoutChangeEvent, type ViewProps } from 'react-native';
import { themed, T } from '../theme';
import { paneColors } from './panecolors';
import { PANE_GAP, PANE_PAD } from './panecards';

export type PaneCardId = 'day' | 'upcoming';

type Ctx = {
  /** `maxHeight` for each card the Calendar screen supplies. */
  max: Record<PaneCardId, number | undefined>;
  /** A card's natural height: its header, its content and its border. */
  report: (id: PaneCardId, natural: number) => void;
  /** The height that shows a card's header and its PaneMinMark whole (border included). Kept by the shell when the card goes. */
  reportMin?: (id: PaneCardId, min: number) => void;
};
const PaneCardsCtx = createContext<Ctx>({ max: { day: undefined, upcoming: undefined }, report: () => {} });

export function PaneCardsProvider({ max, report, reportMin, children }: { max: Ctx['max']; report: Ctx['report']; reportMin?: Ctx['reportMin']; children: React.ReactNode }) {
  const value = useMemo(() => ({ max, report, reportMin }), [max.day, max.upcoming, report, reportMin]);
  return <PaneCardsCtx.Provider value={value}>{children}</PaneCardsCtx.Provider>;
}

/** Hands the bottom of the marked part, in the body's content, to the card around it. */
const MinMarkCtx = createContext<((bottom: number) => void) | null>(null);
const MinPartCtx = createContext<((bottom: number) => void) | null>(null);

/**
 * What a card must show whole at its minimum (Coming up: its first day's heading and two rows), measured in the fonts
 * the platform really draws rather than trusted from a number measured on one machine. PaneMinMark is a View that is a
 * direct child of the body's scroll content (its layout y is its offset there); the PaneMinPart inside it is what must
 * fit. Outside a card both are plain Views.
 */
export function PaneMinMark({ children, ...view }: ViewProps) {
  const set = useContext(MinMarkCtx);
  const [y, setY] = useState<number | null>(null);
  const [part, setPart] = useState<number | null>(null);
  useEffect(() => { if (set && y !== null && part !== null) set(y + part); }, [set, y, part]);
  return (
    <MinPartCtx.Provider value={set ? setPart : null}>
      <View {...view} onLayout={set ? (e: LayoutChangeEvent) => setY(e.nativeEvent.layout.y) : undefined}>{children}</View>
    </MinPartCtx.Provider>
  );
}
export function PaneMinPart({ children, style }: { children: React.ReactNode; style?: ViewProps['style'] }) {
  const set = useContext(MinPartCtx);
  return <View style={style} onLayout={set ? (e: LayoutChangeEvent) => set(e.nativeEvent.layout.y + e.nativeEvent.layout.height) : undefined}>{children}</View>;
}

export function PaneCard({
  id,
  testID,
  variant = 'card',
  tone = 'plain',
  header,
  headProps,
  maxHeight,
  onHeight,
  onNatural,
  children,
}: {
  /** The two cards the Calendar screen supplies: their room comes from the shell. */
  id?: PaneCardId;
  testID?: string;
  variant?: 'card' | 'bare';
  /** `edit` is the open item: an accent border and edge, and an accent-tinted header. */
  tone?: 'plain' | 'edit';
  header?: React.ReactNode;
  /** Spelled out by each caller (`{ testID: 'cal-pane-day-head' }`), which is how the testID sweep finds the name. */
  headProps?: { testID: string };
  maxHeight?: number;
  /** The card's drawn height, as laid out (the Add card's: it is never cut). */
  onHeight?: (h: number) => void;
  /**
   * The card's natural height (header, content, border), for a card whose
   * room the shell decides itself: the editor's. Its content, not its drawn
   * box, so it is the same however short the card is cut.
   */
  onNatural?: (h: number) => void;
  /** A function gets `onContent`, to hand to the body scroll's onContentSizeChange. */
  children: React.ReactNode | ((onContent: (h: number) => void) => React.ReactNode);
}) {
  const ctx = useContext(PaneCardsCtx);
  const bare = variant === 'bare';
  const cap = maxHeight ?? (id ? ctx.max[id] : undefined);
  const [headH, setHeadH] = useState(0);
  const [bodyH, setBodyH] = useState<number | null>(null);
  const [markBottom, setMarkBottom] = useState<number | null>(null);
  const edges = 2 * useRingPx(); // the border above and below
  // Reported once header and body have both been measured, never from half of it.
  const natural = bodyH === null || (header !== undefined && headH === 0) ? null : Math.ceil(headH + bodyH) + edges;
  const { report, reportMin } = ctx;
  useEffect(() => {
    if (natural === null) return;
    if (id) report(id, natural);
    onNatural?.(natural);
  }, [id, natural, report, onNatural]);
  // Header, the marked block and the two border lines; nothing until both are measured.
  const min = markBottom === null || (header !== undefined && headH === 0) ? null : Math.ceil(headH + markBottom) + edges;
  useEffect(() => {
    if (!id || !reportMin || min === null) return;
    reportMin(id, min);
  }, [id, min, reportMin]);
  const edit = tone === 'edit' && !bare;
  const pc = paneColors();
  return (
    <View
      testID={testID}
      onLayout={onHeight ? (e: LayoutChangeEvent) => onHeight(e.nativeEvent.layout.height) : undefined}
      style={bare ? s.bare : [s.card, { backgroundColor: pc.card, borderColor: edit ? T.accent : pc.edge }, edit && s.edge, cap !== undefined && { maxHeight: cap }]}
    >
      {header !== undefined && !bare ? (
        <View
          testID={headProps?.testID}
          onLayout={(e: LayoutChangeEvent) => setHeadH(e.nativeEvent.layout.height)}
          style={[s.head, edit && s.tuck, { backgroundColor: edit ? T.accentSoft : pc.head, borderBottomColor: edit ? T.accent : pc.rule }]}
        >
          {header}
        </View>
      ) : false}
      <MinMarkCtx.Provider value={setMarkBottom}>
        <PaneBody bare={bare} edit={edit} onContent={setBodyH}>{children}</PaneBody>
      </MinMarkCtx.Provider>
    </View>
  );
}

/**
 * The card's body, memoised: the card's own measuring (header and content
 * heights) and the shell's budget changes re-render the card's chrome, and
 * must not rebuild what it holds. The day card's body is the whole day panel,
 * and rebuilding it on every measure undid the 2.3.0 render savings. It only
 * renders again when its owner hands it new children.
 */
const PaneBody = React.memo(function PaneBody({ bare, edit, onContent, children }: {
  bare: boolean;
  edit: boolean;
  onContent: (h: number) => void;
  children: React.ReactNode | ((onContent: (h: number) => void) => React.ReactNode);
}) {
  return (
    <View style={bare ? s.bareBody : [s.body, edit && s.tuck]}>
      {typeof children === 'function' ? children(onContent) : children}
    </View>
  );
});

/**
 * The column the cards stand in: the well. Measured, because the budget is a
 * function of its height. `cards` false is the bare pane (the item alone).
 */
export function PaneWell({ cards, testID, onHeight, ready, children }: {
  cards: boolean; testID?: string; onHeight: (h: number) => void; ready: boolean; children: React.ReactNode;
}) {
  return (
    <View
      testID={cards ? testID : undefined}
      onLayout={(e: LayoutChangeEvent) => onHeight(e.nativeEvent.layout.height)}
      // Until the column has been measured the cards have no caps: keep the
      // one uncapped frame out of sight.
      style={[cards ? s.well : s.bare, !ready && s.unready]}
    >
      {children}
    </View>
  );
}

const EDGE = 4;

const s = themed(() => StyleSheet.create({
  well: { flex: 1, minHeight: 0, padding: PANE_PAD, gap: PANE_GAP, overflow: 'hidden' },
  card: { flexShrink: 0, borderWidth: RING, borderRadius: 10, overflow: 'hidden' },
  // The open item's edge: a thicker left border. A bar laid against the border left a seam round both corners, where
  // two softened curves of one colour met. The header and body reach under it, so nothing in the card moves.
  edge: { borderLeftWidth: (Platform.OS === 'web' ? `calc(var(--ring, 1px) + ${EDGE}px)` : 1 + EDGE) as number },
  tuck: { marginLeft: -EDGE },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: ringPad(10), paddingHorizontal: ringPad(14), borderBottomWidth: 1 },
  body: { flexShrink: 1, minHeight: 0 },
  bare: { flex: 1, minHeight: 0 },
  bareBody: { flex: 1, minHeight: 0 },
  unready: { opacity: 0 },
}));
