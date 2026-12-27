/**
 * One card of the wide layout's right pane (see panecards.ts for the budget).
 *
 * The pane is a column of these on a recessed well: a card is a distinct
 * surface with a clear border, an optional header row with its own rule under
 * it, and a body. The wide shell draws the Add and editor cards itself; the
 * section's screen hands over its resting card (restpane.ts), and that learns
 * its room from the context the shell wraps it in — the shell cannot reach
 * into a screen's scroll view to measure it, so the card reports its own
 * natural height (header + content) up through the same context.
 *
 * `variant="bare"` is the pane's other life: below 1180 px, or in another
 * section, the open item fills the whole pane with no card around it. The tree
 * is the SAME in both variants — root, bar slot, header slot, body — only the
 * styles and the empty slots change, so the editor inside never remounts when
 * the window crosses 1180 px and keeps what was typed.
 */
import { RING, ringPad, useRingPx } from '../ring';
import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { Platform, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { themed, T } from '../theme';
import { paneColors } from './panecolors';
import { PANE_GAP, PANE_PAD } from './panecards';

type Ctx = {
  /** `maxHeight` for the resting card the section's screen supplies. */
  max: number | undefined;
  /** That card's natural height: its header, its content and its border. */
  report: (natural: number) => void;
};
const PaneCardsCtx = createContext<Ctx>({ max: undefined, report: () => {} });

export function PaneCardsProvider({ max, report, children }: Ctx & { children: React.ReactNode }) {
  const value = useMemo(() => ({ max, report }), [max, report]);
  return <PaneCardsCtx.Provider value={value}>{children}</PaneCardsCtx.Provider>;
}

export function PaneCard({
  resting = false,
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
  /** The card a section's screen supplies: its room comes from the shell. */
  resting?: boolean;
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
  const cap = maxHeight ?? (resting ? ctx.max : undefined);
  const [headH, setHeadH] = useState(0);
  const [bodyH, setBodyH] = useState<number | null>(null);
  const edges = 2 * useRingPx(); // the border above and below
  // Reported once header and body have both been measured, never from half of it.
  const natural = bodyH === null || (header !== undefined && headH === 0) ? null : Math.ceil(headH + bodyH) + edges;
  const { report } = ctx;
  useEffect(() => {
    if (natural === null) return;
    if (resting) report(natural);
    onNatural?.(natural);
  }, [resting, natural, report, onNatural]);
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
      <PaneBody bare={bare} edit={edit} onContent={setBodyH}>{children}</PaneBody>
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
export function PaneWell({ cards, testID, onHeight, ready, wellRef, children }: {
  wellRef?: React.Ref<View>; cards: boolean; testID?: string; onHeight: (h: number) => void; ready: boolean; children: React.ReactNode;
}) {
  return (
    <View
      ref={wellRef}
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
