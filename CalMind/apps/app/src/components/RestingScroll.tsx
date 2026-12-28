/**
 * The scroll of the right pane's resting card (the selected day, Today,
 * Recently edited), with the two things its rows need from it:
 *
 *   - Opening an item can cut the card (panecards.ts). The opened item's row,
 *     if the card has one, is scrolled into view then, and again whenever the
 *     card's room or content changes while the item is open. Between those the
 *     scroll is the reader's.
 *   - Its rows open things, so a double-click on one selects no words.
 *
 * A row says which record it is with `ref={paneRow(id)}`; a read-only item
 * names its row itself (ReadOnlyView's `row`).
 */
import type React from 'react';
import { useCallback, useEffect, useRef } from 'react';
import { StyleSheet, type ScrollView, type View } from 'react-native';
import { Scroll } from '../ui';
import { useDetail } from './DetailPane';
import { rowOffset } from './panecards';

// One pane at a time, so one set of rows (as restpane.ts holds one card).
const rows = new Map<string, View>();
export const paneRow = (id: string) => (el: View | null) => { if (el) rows.set(id, el); else rows.delete(id); };

export function RestingScroll({ style, onContentSizeChange, ...props }: Omit<React.ComponentProps<typeof Scroll>, 'ref' | 'onLayout' | 'onScroll'>) {
  const { item } = useDetail();
  const open = item?.type === 'edit' ? item.props.rec?.id : item?.view.row;
  const scroll = useRef(null as ScrollView | null);
  const view = useRef(0);
  const offset = useRef(0);
  const reveal = useCallback(() => {
    const row = open === undefined ? undefined : rows.get(open);
    // On the ref in react-native and react-native-web alike; missing from the types.
    const inner = (scroll.current as unknown as { getInnerViewRef?: () => View | null } | null)?.getInnerViewRef?.();
    if (!row || !inner) return;
    row.measureLayout(inner, (_x, top, _w, height) => {
      const y = rowOffset({ top, height, view: view.current, offset: offset.current });
      if (y !== null) scroll.current?.scrollTo({ y, animated: false });
    }, () => {});
  }, [open]);
  useEffect(reveal, [reveal]);
  return (
    <Scroll
      {...props}
      ref={scroll}
      style={[s.scroll, style]}
      scrollEventThrottle={16}
      onScroll={(e) => { offset.current = e.nativeEvent.contentOffset.y; }}
      onLayout={(e) => { view.current = e.nativeEvent.layout.height; reveal(); }}
      onContentSizeChange={(w, h) => { onContentSizeChange?.(w, h); reveal(); }}
    />
  );
}

const s = StyleSheet.create({ scroll: { flexGrow: 0, flexShrink: 1, userSelect: 'none' } });
