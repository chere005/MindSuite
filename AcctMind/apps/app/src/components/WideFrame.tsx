/**
 * Suite presentation only: the wide (desktop-size) frame — sidebar, main
 * pane and an optional detail pane. Apps supply the content and the colors;
 * nothing here knows a record type.
 *
 * The owner, 2026-11-21: the same app at desktop size, "readable and
 * text-first", sidebar on the left, the detail pane collapsing FIRST when
 * the window narrows, and every action inside the app's own frame (the
 * MindSuite bar above it only switches apps). Below WIDE_MIN_WIDTH the apps
 * keep their phone column and tab bar, unchanged.
 */
import React, { useCallback, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text } from '../Typography';
import { SIDEBAR_TEXT } from './sidebartext';

export type WideColors = {
  background: string; sidebar: string; surface: string; line: string;
  text: string; dim: string; accent: string; selected: string; selectedText: string;
};

/** At or above this window width an app uses the wide frame. */
export const WIDE_MIN_WIDTH = 900;
/** Below this the detail pane stops sitting beside the main pane and opens over it. */
export const DETAIL_BESIDE_MIN_WIDTH = 1180;
export const SIDEBAR_WIDTH = 232;
/** The range a dragged sidebar keeps to; it never takes more than SIDEBAR_MAX_SHARE of the window. */
export const SIDEBAR_MIN_WIDTH = 180;
export const SIDEBAR_MAX_WIDTH = 440;
export const SIDEBAR_MAX_SHARE = 0.4;
/** A view preference of this browser: the width the sidebar was dragged to (absent = SIDEBAR_WIDTH). */
const SIDEBAR_KEY = 'mindsuite.wideSidebarWidth';
const RESIZE_STEP = 16;
export const DETAIL_WIDTH = 380;

// Keep room for the editor controls and a usable centre even at 1180px with a 440px sidebar.
const MAIN_MIN_WIDTH = 400;
const SIDEBAR = { key: SIDEBAR_KEY, initial: SIDEBAR_WIDTH, min: SIDEBAR_MIN_WIDTH, max: SIDEBAR_MAX_WIDTH };
const DETAIL = { key: 'mindsuite.wideDetailWidth', initial: DETAIL_WIDTH, min: 340, max: 720 };
type Pane = typeof SIDEBAR;

/** The region under the sidebar's own content: it scrolls by itself while everything above it stays put. */
export type WideNavigator = {
  /** What it lists; null leaves the space empty. */
  body: React.ReactNode;
  /** Stays put above the list, under the rule (a switch for how the list is grouped). */
  head?: React.ReactNode;
  /** A new key starts the list at its top (the section it belongs to). */
  key?: string;
  /** The scroller, for bringing a row into view. */
  scrollRef?: React.Ref<ScrollView>;
};

export function useWide(): { wide: boolean; detailBeside: boolean; width: number } {
  const { width } = useWindowDimensions();
  return { wide: width >= WIDE_MIN_WIDTH, detailBeside: width >= DETAIL_BESIDE_MIN_WIDTH, width };
}

export function WideFrame({ sidebar, navigator, main, detail, detailResting = false, onCloseDetail, colors, testID = 'wide-frame' }: {
  sidebar: React.ReactNode; main: React.ReactNode; detail?: React.ReactNode | null;
  /**
   * Splits the sidebar: `sidebar` stays put and this scrolls under it, below a thin rule. Without it the whole sidebar is
   * one scroller. Pass it for as long as the frame is up (an empty body, not undefined), so the rule and the space under it
   * stay; what is above keeps its place in the tree, and its focus, either way.
   */
  navigator?: WideNavigator;
  /** Called by the backdrop when the detail pane is open OVER the main pane. */
  onCloseDetail?: () => void; colors: WideColors; testID?: string;
  /** The pane is the screen's resting content (no item open): it is not "the detail" a spec or test looks for. */
  detailResting?: boolean;
}) {
  const { detailBeside, width: windowWidth } = useWide();
  const sidebarSize = usePaneWidth(SIDEBAR, Math.floor(windowWidth * SIDEBAR_MAX_SHARE));
  const hasDetail = detail != null && detail !== false;
  // The pane keeps ONE place in the tree whether it sits beside the main pane
  // or over it: only its style changes, so crossing 1180 px never remounts
  // the form inside it and never loses what was typed there.
  return (
    <View testID={testID} style={[s.row, { backgroundColor: colors.background }]}>
      <View testID="wide-sidebar" style={[s.sidebar, { width: sidebarSize.width, backgroundColor: colors.sidebar, borderRightColor: colors.line }]}>
        <ScrollView style={navigator && s.fixed} contentContainerStyle={[s.sidebarInner, navigator && s.fixedInner]}
          {...(navigator && { alwaysBounceVertical: false })}
          showsVerticalScrollIndicator={false} showsHorizontalScrollIndicator={false}>{sidebar}</ScrollView>
        {navigator && (
          <View testID="wide-navigator" style={[s.navigator, navigator.body != null && s.navigatorFilled, { borderTopColor: colors.line }]}>
            {navigator.head != null && <View style={s.navigatorHead}>{navigator.head}</View>}
            <ScrollView key={navigator.key} ref={navigator.scrollRef} style={s.navigatorList} contentContainerStyle={s.navigatorInner}
              alwaysBounceVertical={false}
              showsVerticalScrollIndicator={false} showsHorizontalScrollIndicator={false}>{navigator.body}</ScrollView>
          </View>
        )}
        {Platform.OS === 'web' && (
          <PaneGrip {...sidebarSize} colors={colors} />
        )}
      </View>
      <View testID="wide-main" style={s.main}>{main}</View>
      {hasDetail && !detailBeside && !detailResting && (
        <Pressable key="backdrop" testID="wide-detail-backdrop" accessibilityLabel="Close" onPress={onCloseDetail}
          style={[StyleSheet.absoluteFill, s.backdrop]} />
      )}
      {hasDetail && (
        <WideDetailPane key="detail" testID={detailResting ? 'wide-rest' : 'wide-detail'} colors={colors}
          beside={detailBeside} sidebarWidth={sidebarSize.width}>
          {detail}
        </WideDetailPane>
      )}
    </View>
  );
}

/** Reused by standalone detail overlays. A temporary width cap never overwrites the saved preference. */
export function WideDetailPane({ children, testID, colors, beside = false, sidebarWidth = 0 }: {
  children: React.ReactNode; testID: string; colors: WideColors; beside?: boolean; sidebarWidth?: number;
}) {
  const { width } = useWide();
  const size = usePaneWidth(DETAIL, beside ? width - sidebarWidth - MAIN_MIN_WIDTH : width - 200);
  return (
    <View testID={testID} style={[s.detail, !beside && s.detailOver,
      { width: size.width, backgroundColor: colors.surface, borderLeftColor: colors.line }]}>
      {children}
      {Platform.OS === 'web' && <PaneGrip {...size} colors={colors} />}
    </View>
  );
}

function usePaneWidth(pane: Pane, available: number) {
  const [stored, setStored] = useState(() => {
    if (Platform.OS === 'web') {
      try {
        const value = Number(window.localStorage.getItem(pane.key));
        if (Number.isFinite(value) && value >= pane.min && value <= pane.max) return Math.round(value);
      } catch { /* View preferences may be unavailable. */ }
    }
    return pane.initial;
  });
  const max = Math.max(pane.min, Math.min(pane.max, Math.floor(available)));
  const [live, onLive] = useState<number | null>(null);
  const onChange = useCallback((next: number | null) => {
    setStored(next ?? pane.initial);
    try {
      if (next == null) window.localStorage.removeItem(pane.key);
      else window.localStorage.setItem(pane.key, String(next));
    } catch { /* View preferences may be unavailable. */ }
  }, [pane]);
  return { pane, width: Math.min(max, live ?? stored), max, live, onLive, onChange };
}

type GripEvent = { pointerId: number; clientX: number; button: number; currentTarget: any; preventDefault: () => void };

/** On the right, moving the divider left makes the pane wider. Arrow keys follow the divider. */
function PaneGrip({ pane, width, max, live, onLive, onChange, colors }: ReturnType<typeof usePaneWidth> & { colors: WideColors }) {
  const detail = pane === DETAIL;
  const direction = detail ? -1 : 1;
  const label = detail ? 'detail pane' : 'sidebar';
  const drag = useRef<{ id: number; x: number; width: number } | null>(null);
  const [hot, setHot] = useState(false);
  const clamp = (value: number) => Math.max(pane.min, Math.min(max, Math.round(value)));
  const at = (event: GripEvent) => {
    const start = drag.current;
    return start?.id === event.pointerId ? clamp(start.width + direction * (event.clientX - start.x)) : null;
  };
  const end = (event: GripEvent, keep: boolean) => {
    const next = keep ? at(event) : null;
    if (drag.current?.id !== event.pointerId) return;
    if (next !== null && next !== drag.current.width) onChange(next);
    drag.current = null;
    onLive(null);
  };
  const shown = hot || live !== null;
  return React.createElement('div', {
    role: 'separator', 'aria-label': `Resize ${label}`, 'aria-orientation': 'vertical',
    'aria-valuemin': pane.min, 'aria-valuemax': max, 'aria-valuenow': width,
    title: `Drag to resize the ${label}. Double-click to reset.`, tabIndex: 0,
    ...(detail ? { 'data-testid': 'wide-detail-grip' } : { 'data-testid': 'wide-sidebar-grip' }),
    style: { position: 'absolute', top: 0, bottom: 0, [detail ? 'left' : 'right']: 0, width: 8, cursor: 'col-resize',
      touchAction: 'none', userSelect: 'none', display: 'flex', justifyContent: detail ? 'flex-start' : 'flex-end', outline: 'none' },
    onPointerEnter: () => setHot(true), onPointerLeave: () => setHot(false),
    onFocus: () => setHot(true), onBlur: () => setHot(false),
    onPointerDown: (event: GripEvent) => {
      if (event.button !== 0 || drag.current !== null) return;
      // No text selection sweeps across the page while the edge is dragged; focus goes to the grip.
      event.preventDefault();
      event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { id: event.pointerId, x: event.clientX, width };
      onLive(width);
    },
    onPointerMove: (event: GripEvent) => { const next = at(event); if (next !== null) onLive(next); },
    onPointerUp: (event: GripEvent) => end(event, true),
    onPointerCancel: (event: GripEvent) => end(event, false),
    onLostPointerCapture: (event: GripEvent) => end(event, false),
    onDoubleClick: () => onChange(null),
    onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Enter') return;
      event.preventDefault();
      // A divider arrow must not also page the calendar or move a selected row.
      event.stopPropagation();
      onChange(event.key === 'Enter' ? null : clamp(width + direction * (event.key === 'ArrowRight' ? RESIZE_STEP : -RESIZE_STEP)));
    },
  }, React.createElement('span', { 'aria-hidden': true, style: { width: shown ? 2 : 0, height: '100%', background: shown ? colors.accent : colors.line } }));
}

/** The app's name at the top of the sidebar. */
export function SidebarTitle({ title, colors, right }: { title: string; colors: WideColors; right?: React.ReactNode }) {
  return (
    <View style={s.titleRow}>
      <Text style={[s.title, { color: colors.text }]} numberOfLines={1}>{title}</Text>
      {right}
    </View>
  );
}

/** A small heading over a group of sidebar items ("Calendars", "Accounts"). */
export function SidebarLabel({ label, colors }: { label: string; colors: WideColors }) {
  return <Text style={[s.label, { color: colors.dim }]}>{label}</Text>;
}

/** One sidebar row: a section, a folder, an account. `under` is a row under another one (a section under its folder). */
export function SidebarItem({ label, count, under = false, active = false, onPress, colors, testID, leading, trailing }: {
  label: string; count?: string | number | null; under?: boolean; active?: boolean; onPress?: () => void; colors: WideColors;
  testID?: string; leading?: React.ReactNode; trailing?: React.ReactNode;
}) {
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityState={{ selected: active }} onPress={onPress}
      style={({ pressed }) => [s.item, active && { backgroundColor: colors.selected }, pressed && !active && { opacity: 0.7 }]}>
      {leading}
      <Text style={[s.itemText, under && s.itemUnder, { color: active ? colors.selectedText : colors.text }, active && s.itemActive]} numberOfLines={1}>{label}</Text>
      {count != null && count !== '' && <Text style={[s.count, { color: active ? colors.selectedText : colors.dim }]}>{count}</Text>}
      {trailing}
    </Pressable>
  );
}

const s = StyleSheet.create({
  row: { flex: 1, flexDirection: 'row', minHeight: 0 },
  sidebar: { width: SIDEBAR_WIDTH, borderRightWidth: StyleSheet.hairlineWidth },
  sidebarInner: { paddingHorizontal: 10, paddingVertical: 12, gap: 2 },
  // As tall as what it holds. Only a window too short for it and the navigator's least height makes it scroll.
  fixed: { flexGrow: 0, flexShrink: 1 },
  fixedInner: { paddingBottom: 10 },
  navigator: { flexGrow: 1, flexShrink: 0, flexBasis: 0, borderTopWidth: StyleSheet.hairlineWidth },
  // Empty, it gives way to what is above it.
  navigatorFilled: { minHeight: 96 },
  navigatorHead: { alignItems: 'center', paddingHorizontal: 10, paddingTop: 10 },
  navigatorList: { flex: 1, minHeight: 0 },
  navigatorInner: { paddingHorizontal: 10, paddingTop: 10, paddingBottom: 16, gap: 2 },
  main: { flex: 1, minWidth: 0 },
  detail: { borderLeftWidth: StyleSheet.hairlineWidth },
  detailOver: { position: 'absolute', top: 0, right: 0, bottom: 0 },
  backdrop: { backgroundColor: 'rgba(0,0,0,0.25)' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8, paddingTop: 2, paddingBottom: 10 },
  title: { flex: 1, fontSize: SIDEBAR_TEXT.title, fontWeight: '600' },
  label: { fontSize: SIDEBAR_TEXT.small, fontWeight: '500', paddingHorizontal: 8, paddingTop: 14, paddingBottom: 4 },
  // The focus ring goes inside: rows stand 2 apart, so outside it the row below would cover part of it.
  item: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 34, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, outlineOffset: -2 },
  itemText: { flex: 1, minWidth: 0, fontSize: SIDEBAR_TEXT.row, lineHeight: SIDEBAR_TEXT.line },
  itemUnder: { fontSize: SIDEBAR_TEXT.under },
  itemActive: { fontWeight: '600' },
  count: { fontSize: SIDEBAR_TEXT.small, lineHeight: SIDEBAR_TEXT.line, fontVariant: ['tabular-nums'] },
});
