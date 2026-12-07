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
import { Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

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
const SIDEBAR_STEP = 16;
export const DETAIL_WIDTH = 380;

export function useWide(): { wide: boolean; detailBeside: boolean; width: number } {
  const { width } = useWindowDimensions();
  return { wide: width >= WIDE_MIN_WIDTH, detailBeside: width >= DETAIL_BESIDE_MIN_WIDTH, width };
}

export function WideFrame({ sidebar, main, detail, detailResting = false, onCloseDetail, colors, testID = 'wide-frame' }: {
  sidebar: React.ReactNode; main: React.ReactNode; detail?: React.ReactNode | null;
  /** Called by the backdrop when the detail pane is open OVER the main pane. */
  onCloseDetail?: () => void; colors: WideColors; testID?: string;
  /** The pane is the screen's resting content (no item open): it is not "the detail" a spec or test looks for. */
  detailResting?: boolean;
}) {
  const { detailBeside, width: windowWidth } = useWide();
  const [stored, setStored] = useSidebarWidth();
  const max = Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, Math.floor(windowWidth * SIDEBAR_MAX_SHARE)));
  // While a drag is under way the sidebar follows the pointer; the width is kept when it ends.
  const [live, setLive] = useState<number | null>(null);
  const sidebarWidth = live ?? Math.min(max, stored);
  const hasDetail = detail != null && detail !== false;
  // The pane keeps ONE place in the tree whether it sits beside the main pane
  // or over it: only its style changes, so crossing 1180 px never remounts
  // the form inside it and never loses what was typed there.
  return (
    <View testID={testID} style={[s.row, { backgroundColor: colors.background }]}>
      <View testID="wide-sidebar" style={[s.sidebar, { width: sidebarWidth, backgroundColor: colors.sidebar, borderRightColor: colors.line }]}>
        <ScrollView contentContainerStyle={s.sidebarInner}
          showsVerticalScrollIndicator={false} showsHorizontalScrollIndicator={false}>{sidebar}</ScrollView>
        {Platform.OS === 'web' && (
          <SidebarGrip width={Math.min(max, stored)} max={max} lineColor={colors.line} activeColor={colors.accent}
            onLive={setLive} onChange={setStored} />
        )}
      </View>
      <View testID="wide-main" style={s.main}>{main}</View>
      {hasDetail && !detailBeside && !detailResting && (
        <Pressable key="backdrop" testID="wide-detail-backdrop" accessibilityLabel="Close" onPress={onCloseDetail}
          style={[StyleSheet.absoluteFill, s.backdrop]} />
      )}
      {hasDetail && (
        <View key="detail" testID={detailResting ? 'wide-rest' : 'wide-detail'}
          style={[s.detail, !detailBeside && s.detailOver, { backgroundColor: colors.surface, borderLeftColor: colors.line }]}>
          {detail}
        </View>
      )}
    </View>
  );
}

function readSidebarWidth(): number {
  if (Platform.OS !== 'web') return SIDEBAR_WIDTH;
  try {
    const value = Number(window.localStorage.getItem(SIDEBAR_KEY));
    return Number.isFinite(value) && value >= SIDEBAR_MIN_WIDTH && value <= SIDEBAR_MAX_WIDTH ? Math.round(value) : SIDEBAR_WIDTH;
  } catch { return SIDEBAR_WIDTH; }
}

/** The sidebar's width, kept by this browser; `null` puts it back to SIDEBAR_WIDTH. */
function useSidebarWidth(): [number, (next: number | null) => void] {
  const [width, setWidth] = useState(readSidebarWidth);
  const set = useCallback((next: number | null) => {
    const value = next == null ? SIDEBAR_WIDTH : Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, Math.round(next)));
    setWidth(value);
    try {
      if (next == null) window.localStorage.removeItem(SIDEBAR_KEY);
      else window.localStorage.setItem(SIDEBAR_KEY, String(value));
    } catch { /* View preferences may be unavailable. */ }
  }, []);
  return [width, set];
}

type GripEvent = { pointerId: number; clientX: number; button: number; currentTarget: any; preventDefault: () => void };

/**
 * Web only: the sidebar's right edge, dragged (or arrowed) to widen it; a double-click or Enter
 * puts it back. The width follows the pointer live and is kept when the drag ends.
 */
function SidebarGrip({ width, max, lineColor, activeColor, onLive, onChange }: {
  width: number; max: number; lineColor: string; activeColor: string;
  onLive: (value: number | null) => void; onChange: (next: number | null) => void;
}) {
  const drag = useRef<{ id: number; x: number; width: number } | null>(null);
  const [live, setLiveHere] = useState<number | null>(null);
  const setLive = (value: number | null) => { setLiveHere(value); onLive(value); };
  const [hot, setHot] = useState(false);
  const clamp = (value: number) => Math.max(SIDEBAR_MIN_WIDTH, Math.min(max, Math.round(value)));
  const at = (event: GripEvent) => {
    const start = drag.current;
    return start?.id === event.pointerId ? clamp(start.width + event.clientX - start.x) : null;
  };
  const end = (event: GripEvent, keep: boolean) => {
    const next = keep ? at(event) : null;
    if (drag.current?.id !== event.pointerId) return;
    drag.current = null;
    setLive(null);
    if (next !== null && next !== width) onChange(next);
  };
  const shown = hot || live !== null;
  return React.createElement('div', {
    role: 'separator', 'aria-label': 'Resize sidebar', 'aria-orientation': 'vertical',
    'aria-valuemin': SIDEBAR_MIN_WIDTH, 'aria-valuemax': max, 'aria-valuenow': live ?? width,
    title: 'Drag to resize the sidebar. Double-click to reset.', tabIndex: 0, 'data-testid': 'wide-sidebar-grip',
    style: { position: 'absolute', top: 0, bottom: 0, right: 0, width: 8, cursor: 'col-resize',
      touchAction: 'none', userSelect: 'none', display: 'flex', justifyContent: 'flex-end', outline: 'none' },
    onPointerEnter: () => setHot(true), onPointerLeave: () => setHot(false),
    onFocus: () => setHot(true), onBlur: () => setHot(false),
    onPointerDown: (event: GripEvent) => {
      if (event.button !== 0 || drag.current !== null) return;
      // No text selection sweeps across the page while the edge is dragged; focus goes to the grip.
      event.preventDefault();
      event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { id: event.pointerId, x: event.clientX, width };
      setLive(width);
    },
    onPointerMove: (event: GripEvent) => { const next = at(event); if (next !== null) setLive(next); },
    onPointerUp: (event: GripEvent) => end(event, true),
    onPointerCancel: (event: GripEvent) => end(event, false),
    onDoubleClick: () => onChange(null),
    onKeyDown: (event: { key: string; preventDefault: () => void }) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Enter') return;
      event.preventDefault();
      onChange(event.key === 'Enter' ? null : clamp(width + (event.key === 'ArrowRight' ? SIDEBAR_STEP : -SIDEBAR_STEP)));
    },
  }, React.createElement('span', { 'aria-hidden': true, style: { width: shown ? 2 : 0, height: '100%', background: shown ? activeColor : lineColor } }));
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

/** One sidebar row: a section, a folder, an account. */
export function SidebarItem({ label, count, active = false, onPress, colors, testID, leading, trailing }: {
  label: string; count?: string | number | null; active?: boolean; onPress?: () => void; colors: WideColors;
  testID?: string; leading?: React.ReactNode; trailing?: React.ReactNode;
}) {
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityState={{ selected: active }} onPress={onPress}
      style={({ pressed }) => [s.item, active && { backgroundColor: colors.selected }, pressed && !active && { opacity: 0.7 }]}>
      {leading}
      <Text style={[s.itemText, { color: active ? colors.selectedText : colors.text }, active && s.itemActive]} numberOfLines={1}>{label}</Text>
      {count != null && count !== '' && <Text style={[s.count, { color: active ? colors.selectedText : colors.dim }]}>{count}</Text>}
      {trailing}
    </Pressable>
  );
}

const s = StyleSheet.create({
  row: { flex: 1, flexDirection: 'row', minHeight: 0 },
  sidebar: { width: SIDEBAR_WIDTH, borderRightWidth: StyleSheet.hairlineWidth },
  sidebarInner: { paddingHorizontal: 10, paddingVertical: 12, gap: 2 },
  main: { flex: 1, minWidth: 0 },
  detail: { width: DETAIL_WIDTH, borderLeftWidth: StyleSheet.hairlineWidth },
  detailOver: { position: 'absolute', top: 0, right: 0, bottom: 0 },
  backdrop: { backgroundColor: 'rgba(0,0,0,0.25)' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8, paddingTop: 2, paddingBottom: 10 },
  title: { flex: 1, fontSize: 18, fontWeight: '600' },
  label: { fontSize: 12, fontWeight: '500', paddingHorizontal: 8, paddingTop: 14, paddingBottom: 4 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 32, paddingHorizontal: 8, paddingVertical: 6, borderRadius: 6 },
  itemText: { flex: 1, fontSize: 14 },
  itemActive: { fontWeight: '600' },
  count: { fontSize: 13, fontVariant: ['tabular-nums'] },
});
