/**
 * Small pieces the MealMind flows share: the tick box, the calm "you have it"
 * green, and the phone sheet that wraps a pane-ready component.
 *
 * PANE-READY means a component renders INLINE and owns no Modal: ShoppingReview,
 * DoneShopping, PantryItem and CookView are all plain views that take their
 * data and callbacks as props. `PhoneSheet` is the phone's wrapper — the same
 * card-over-backdrop pattern ShareModal and the scan sheet use — and a desktop
 * pane mounts the component without it.
 */
import { RING } from '../ring';
import { type ReactNode } from 'react';
import { Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
import { CIRCLE_STROKE } from '@mind/core/checkcircle';
import { CheckMark } from './CheckMark';
import { useMark } from '../listlayout';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { themed, T, THEMES_LIGHT, currentTheme } from '../theme';
import { WebHitSlop } from '../ui';

/** A calm success green that reads on both the dark and the light page. Not
 *  the theme accent: on Sage & Cream that is brown, which says "warning". */
export const okColor = (): string => (THEMES_LIGHT.includes(currentTheme()) ? '#2f7d4f' : '#5fcf9c');

/**
 * Every round mark in the app: the suite's check circle (listlayout.ts), centred in the `room` its row keeps for it, so a
 * row's words and its target stand where they did whatever the circle's size.
 */
export function PickCircle({ on, room, raise = 0 }: { on: boolean; room: number; raise?: number }) {
  const { size, ring, tick } = useMark('circle');
  return (
    <View style={[s.circle, { width: size, height: size, borderRadius: size / 2, borderWidth: ring, margin: (room - size) / 2, transform: [{ translateY: raise }] }, on && s.boxOn]}>
      {on && <CheckMark size={tick} stroke={CIRCLE_STROKE} color={T.accentInk} />}
    </View>
  );
}

export function TickBox({ on, onPress, label, testID, round = false, list }: {
  on: boolean; onPress: () => void; label: string; testID?: string; round?: boolean;
  /**
   * On a list page (listlayout.ts): a smaller drawing, lifted to the middle of the capitals beside it, its sides what
   * the page needs, and a target of its own that reaches as far as the large box's did.
   */
  list?: { size: number; raise: number; left: number; right: number; slop: { top: number; bottom: number; left: number; right: number } };
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="checkbox"
      aria-checked={on}
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={list?.slop ?? 8}
      style={list ? { paddingLeft: list.left, paddingRight: list.right } : s.boxWrap}
    >
      {!list ? <WebHitSlop slop={8} /> : Platform.OS === 'web' && (
        <View style={{ position: 'absolute', top: -list.slop.top, bottom: -list.slop.bottom, left: -list.slop.left, right: -list.slop.right }} />
      )}
      {round ? <PickCircle on={on} room={list?.size ?? 22} raise={list?.raise} /> : (
        <View style={[s.box, on && s.boxOn,
          list && { width: list.size, height: list.size, borderRadius: list.size * 0.28, transform: [{ translateY: list.raise }] }]}>
          {on && <CheckMark size={list ? list.size - 3 : 13} color={T.accentInk} />}
        </View>
      )}
    </Pressable>
  );
}

/** The phone's wrapper: a centred card over a dimmed page, or (`full`) the
 *  whole screen. Tapping the backdrop closes a card; a full screen has its
 *  own Close. */
export function PhoneSheet({ onClose, full = false, children }: { onClose: () => void; full?: boolean; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  if (full) {
    return (
      <Modal animationType="slide" onRequestClose={onClose}>
        <View style={[s.fullPage, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>{children}</View>
      </Modal>
    );
  }
  return (
    <Modal transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={s.backdrop} onPress={onClose}>
        <Pressable style={s.card} onPress={() => {}}>{children}</Pressable>
      </Pressable>
    </Modal>
  );
}

export const s = themed(() => StyleSheet.create({
  boxWrap: { paddingRight: 10, paddingLeft: 2 },
  box: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: T.muted, alignItems: 'center', justifyContent: 'center' },
  circle: { borderColor: T.muted, alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: T.accent, borderColor: T.accent },
  backdrop: { flex: 1, backgroundColor: '#000a', alignItems: 'center', justifyContent: 'center', padding: 14 },
  card: { width: '100%', maxWidth: 480, maxHeight: '92%', backgroundColor: T.surface, borderWidth: RING, borderColor: T.line, borderRadius: 16, overflow: 'hidden' },
  fullPage: { flex: 1, backgroundColor: T.bg },
}));
