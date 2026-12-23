/**
 * The dropdown — prod's select, one look everywhere: a bordered pill showing
 * the current choice with a ⌄, opening a scrollable menu. An option may carry
 * a `color` — a calendar's colour, or a section's parent-folder colour (the owner,
 * 2026-09-15): the pill and the menu row then wear a dot of it, and the pill's
 * border tints to match, so the destination reads as the thing it files into.
 * The `gold` variant is the fallback tint where no colour is supplied.
 */
import { RING, ringPad } from '../ring';
import { useRef, useState } from 'react';
import { Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../Typography';
import { Chevron } from './Chevron';
import { Scroll } from '../ui';
import { themed, T } from '../theme';

export type DropdownOption = { id: string; label: string; color?: string; testID?: string };

export function Dropdown({
  value,
  options,
  onPick,
  gold = false,
  placeholder = '—',
  testID,
  deferSelection = false,
}: {
  value: string | null;
  options: DropdownOption[];
  onPick: (id: string) => void;
  gold?: boolean;
  placeholder?: string;
  testID?: string;
  /** Finish dismissing the iOS menu before opening another modal. */
  deferSelection?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const pendingPick = useRef<string | null>(null);
  const currentOpt = options.find((o) => o.id === value);
  const current = currentOpt?.label ?? placeholder;
  const curColor = currentOpt?.color;
  return (
    <>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        style={[s.pill, gold && s.pillGold, curColor ? { borderColor: curColor } : null]}
        onPress={() => setOpen(true)}
      >
        {curColor ? <View style={[s.dot, { backgroundColor: curColor }]} /> : null}
        <Text step="small" style={[s.text, gold && s.textGold]} numberOfLines={1}>
          {current}
        </Text>
        <Chevron open color={gold ? T.gold : undefined} />
      </Pressable>
        {(open || Platform.OS !== 'web') && <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}
          onDismiss={() => {
            const id = pendingPick.current;
            pendingPick.current = null;
            if (id !== null) onPick(id);
          }}>
          <Pressable accessible={false} style={s.backdrop} onPress={() => setOpen(false)}>
            <Pressable accessible={false} style={s.menu} onPress={() => {}}>
              <Scroll>
                {options.map((o) => (
                  <Pressable
                    key={o.id}
                    testID={o.testID}
                    accessibilityRole="button"
                    accessibilityLabel={o.label}
                    style={s.row}
                    onPress={() => {
                      if (deferSelection && Platform.OS === 'ios') pendingPick.current = o.id;
                      else onPick(o.id);
                      setOpen(false);
                    }}
                  >
                    {o.color ? <View style={[s.dot, { backgroundColor: o.color }]} /> : null}
                    <Text style={[s.rowText, o.id === value && s.rowActive]}>{o.label}</Text>
                  </Pressable>
                ))}
              </Scroll>
            </Pressable>
          </Pressable>
        </Modal>}
    </>
  );
}

const s = themed(() => StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: RING,
    borderColor: T.line,
    borderRadius: 999,
    paddingHorizontal: ringPad(14),
    paddingVertical: ringPad(8),
    backgroundColor: T.surface,
    maxWidth: 220,
  },
  pillGold: { borderColor: T.gold },
  dot: { width: 10, height: 10, borderRadius: 5 },
  text: { color: T.text, fontSize: 15, fontWeight: '600', flexShrink: 1 },
  textGold: { color: T.gold },
  backdrop: { flex: 1, backgroundColor: '#0009', alignItems: 'center', justifyContent: 'center', padding: 24 },
  menu: {
    width: '100%',
    maxWidth: 340,
    maxHeight: '70%',
    backgroundColor: T.surface,
    borderWidth: RING,
    borderColor: T.line,
    borderRadius: 14,
    paddingVertical: ringPad(6),
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 11 },
  rowText: { color: T.text, fontSize: 15, flexShrink: 1 },
  rowActive: { color: T.accent, fontWeight: '600' },
}));
