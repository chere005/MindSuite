/**
 * The pieces a sidebar navigator is made of, in every section: a heading
 * (folder, or a group of events) and the rows under it (sections, notes,
 * events). Headings are 17 semibold like the section buttons above them, rows
 * 16, what stands at the right edge 14 (the owner, 2026-12-27).
 *
 * Indents follow AgentSuite's lists.md: from the heading's arrow, its square
 * 16 right and its name 30 right; a row's words 6 past that name, and 6 more a
 * level down. An event's mark stands under its heading's square, or with no
 * square under the arrow. Focus rings go inside: rows stand 2 apart.
 */
import React, { useEffect, useRef } from 'react';
import { Platform, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Text } from '../Typography';
import { themed, T } from '../theme';
import { Chevron } from './Chevron';
import { navScroll, type Navigator } from './navpane';
import { rowOffset } from './panecards';
import { placeIn } from './scrollplace';
import { SIDEBAR_TEXT } from './sidebartext';

type Fold = { open: boolean; onPress: () => void };

/** Scrolls the navigator, no further than it takes, when a row starts being the highlighted one. */
function useReveal(on: boolean) {
  const row = useRef<View | null>(null);
  useEffect(() => {
    if (!on || !row.current || !navScroll.current) return;
    const scroll = navScroll.current;
    placeIn(scroll, [['', row.current]], ({ spots, view, offset }) => {
      const y = rowOffset({ top: spots[0]!.top, height: spots[0]!.height, view, offset });
      if (y !== null) scroll.scrollTo({ y, animated: false });
    });
  }, [on]);
  return row;
}

/** What Tab stops at and a click acts on, the arrows aside. */
const ROWS = '[role="button"]:not([aria-expanded])';

/**
 * Holds a navigator's rows, and the keyboard's place among them. A row can go
 * away under the focus (its section deleted on another device), which leaves
 * the focus on the page: then the nearest row that is left takes it, or with
 * none left the open section's button. Web only. A class, because only
 * getSnapshotBeforeUpdate sees the rows while the old ones still stand.
 */
export class NavList extends React.Component<{ section: Navigator['section']; style: StyleProp<ViewStyle>; children: React.ReactNode }> {
  private host = React.createRef<View>();

  override getSnapshotBeforeUpdate(): { rows: HTMLElement[]; at: number } | null {
    const host = this.host.current as unknown as HTMLElement | null;
    if (Platform.OS !== 'web' || !host) return null;
    const held = document.activeElement;
    if (!held || held === host || !host.contains(held)) return null;
    // An arrow that is focused counts here, for where it stands.
    const rows = [...host.querySelectorAll<HTMLElement>('[role="button"]')].filter((el) => el === held || el.matches(ROWS));
    return { rows, at: rows.indexOf(held as HTMLElement) };
  }

  override componentDidUpdate(_p: unknown, _s: unknown, was: ReturnType<NavList['getSnapshotBeforeUpdate']>) {
    if (!was || was.rows[was.at]?.isConnected !== false) return;
    for (let far = 1; far < was.rows.length; far++) {
      const next = [was.rows[was.at + far], was.rows[was.at - far]].find((el) => el?.isConnected);
      if (next) { next.focus(); return; }
    }
    // The rows that stood there are all gone; others may have come.
    const other = (this.host.current as unknown as HTMLElement | null)?.querySelector<HTMLElement>(ROWS);
    (other ?? document.querySelector<HTMLElement>(`[data-testid="tab-${this.props.section}"]`))?.focus();
  }

  override render() {
    return <View ref={this.host} style={this.props.style}>{this.props.children}</View>;
  }
}

const Edge = ({ text, on = false }: { text?: string | number | null | undefined; on?: boolean }) =>
  (text ? <Text style={[s.edge, on && s.textOn]}>{text}</Text> : null);

function Arrow({ fold, label, style, testID }: { fold: Fold; label: string; style: object; testID: string }) {
  return (
    <Pressable testID={testID} accessibilityRole="button" aria-expanded={fold.open} accessibilityLabel={label} onPress={fold.onPress} style={[s.arrow, style]}>
      <Chevron open={fold.open} color={T.dim} />
    </Pressable>
  );
}

/** `on` is for a folded one that hides the highlighted row: it wears the mark meanwhile. */
export function NavHeading({ name, color, edge, from, mark, on = false, fold, onPress }: {
  name: string;
  /** The square before the name. */
  color?: string;
  /** At the right edge; nothing for 0. */
  edge?: string | number | null;
  /** Whose it is, in words or as a mark. */
  from?: string | undefined; mark?: React.ReactNode;
  on?: boolean;
  fold: Fold; onPress: () => void;
}) {
  const row = useReveal(on);
  return (
    <View ref={row} collapsable={false} style={s.heading}>
      <Arrow testID="nav-folder-fold" fold={fold} label={`${fold.open ? 'Fold' : 'Unfold'} ${name}`} style={s.headingArrow} />
      <Pressable testID="nav-folder" accessibilityRole="button" aria-current={on ? 'true' : undefined} onPress={onPress}
        style={({ pressed }) => [s.headingMain, on && s.rowOn, pressed && !on && s.pressed]}>
        {color !== undefined && <View style={[s.square, { backgroundColor: color }]} />}
        <Text numberOfLines={1} style={s.headingText}>{name}</Text>
        {mark ?? (from !== undefined && <Text numberOfLines={1} style={[s.from, on && s.textOn]}>{from}</Text>)}
        <View style={s.space} />
        <Edge text={edge} on={on} />
      </Pressable>
    </View>
  );
}

/** One row. `on` is the highlighted one: semibold on the selected fill, and brought into view. */
export function NavRow({ testID, label, edge, lead, level = 1, on, fold, onPress }: {
  testID: string;
  label: string;
  edge?: string | number | null;
  /** A mark before the words (an event's colour). */
  lead?: React.ReactNode;
  /** 0 under a heading with no square, 2 for what is listed under a row. */
  level?: 0 | 1 | 2;
  on: boolean;
  /** An arrow of its own that opens what is under it. */
  fold?: Fold;
  onPress: () => void;
}) {
  const row = useReveal(on);
  return (
    <View ref={row} collapsable={false} style={s.row}>
      {fold && <Arrow testID="nav-section-fold" fold={fold} label={`${fold.open ? 'Hide' : 'Show'} notes in ${label}`} style={s.rowArrow} />}
      <Pressable testID={testID} accessibilityRole="button" aria-current={on ? 'true' : undefined} onPress={onPress}
        style={({ pressed }) => [s.rowMain, on && s.rowOn, s[`level${level}`], lead !== undefined && s[`lead${level}`], pressed && !on && s.pressed]}>
        {lead !== undefined && <View style={s.lead}>{lead}</View>}
        <Text numberOfLines={1} style={[s.rowText, on && s.textOn, on && s.rowTextOn]}>{label}</Text>
        <Edge text={edge} on={on} />
      </Pressable>
    </View>
  );
}

const s = themed(() => StyleSheet.create({
  heading: { flexDirection: 'row', alignItems: 'center', minHeight: 34 },
  headingMain: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 34, paddingLeft: 20, paddingRight: 10, borderRadius: 17, outlineOffset: -2, userSelect: 'none' },
  headingText: { color: T.text, fontSize: SIDEBAR_TEXT.row, lineHeight: SIDEBAR_TEXT.line, fontWeight: '600', flexShrink: 1, minWidth: 0 },
  from: { color: T.dim, fontSize: SIDEBAR_TEXT.small, lineHeight: SIDEBAR_TEXT.line, flexShrink: 0, maxWidth: '40%' },
  space: { flexGrow: 1, marginLeft: -8 },
  square: { width: 12, height: 12, borderRadius: 3 },
  // The drawn arrow is centred in the last 20 of its box; the rest is reach into the margin.
  // It lies over the row's own button, which runs the whole width: a focus ring starting at the words would cut them.
  // As tall as the row, which grows with a larger text.
  arrow: { position: 'absolute', top: 0, bottom: 0, zIndex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 10, outlineOffset: -2 },
  headingArrow: { left: -6, width: 26, paddingLeft: 6 },
  rowArrow: { left: 12, width: 32, paddingLeft: 12 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 34 },
  // On the button, whose focus ring is the same curve: on the row behind it the two would be drawn one over the other.
  rowOn: { backgroundColor: T.accentSoft },
  rowMain: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 34, paddingRight: 10, borderRadius: 17, outlineOffset: -2, userSelect: 'none' },
  level0: { paddingLeft: 26 },
  level1: { paddingLeft: 46 },
  level2: { paddingLeft: 52 },
  // The words stay where they were; the mark takes the room before them, centred in 20.
  lead: { width: 20, alignItems: 'center' },
  lead0: { paddingLeft: 0, gap: 6 },
  lead1: { paddingLeft: 16, gap: 10 },
  lead2: { paddingLeft: 24 },
  rowText: { color: T.text, fontSize: SIDEBAR_TEXT.under, lineHeight: SIDEBAR_TEXT.line, flex: 1, minWidth: 0 },
  rowTextOn: { fontWeight: '600' },
  textOn: { color: T.text },
  edge: { color: T.dim, fontSize: SIDEBAR_TEXT.small, lineHeight: SIDEBAR_TEXT.line, fontVariant: ['tabular-nums'] },
  pressed: { opacity: 0.7 },
}));
