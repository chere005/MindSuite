/**
 * The dropdown — prod's select, one look everywhere: a bordered pill showing
 * the current choice with a ⌄, opening a scrollable menu. An option may carry
 * a `color` — a calendar's colour, or a section's parent-folder colour (the owner,
 * 2026-09-15): the pill and the menu row then wear a dot of it, and the pill's
 * border tints to match, so the destination reads as the thing it files into.
 * The `gold` variant is the fallback tint where no colour is supplied.
 */
import { RING, ringPad } from '../ring';
import { useEffect, useRef, useState } from 'react';
import { Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../Typography';
import { Chevron } from './Chevron';
import { Backdrop, fadeIn, MODAL_FADE, PopupCard, Scroll, useEscape } from '../ui';
import { themed, T } from '../theme';

/** `tag` is a gold word at the right end of its row in the menu. */
export type DropdownOption = { id: string; label: string; color?: string; testID?: string; tag?: string };

export function Dropdown({
  value,
  options,
  onPick,
  gold = false,
  placeholder = '—',
  testID,
  deferSelection = false,
  label,
  keyed = false,
  roomy = false,
  footer,
}: {
  value: string | null;
  options: DropdownOption[];
  onPick: (id: string) => void;
  gold?: boolean;
  placeholder?: string;
  testID?: string;
  /** Finish dismissing the iOS menu before opening another modal. */
  deferSelection?: boolean;
  /** What is being chosen, said before the choice by a screen reader. */
  label?: string;
  /**
   * For the keyboard: the menu answers Escape from its first frame, opens on its current row, which is filled, and hands
   * the focus back to the pill.
   */
  keyed?: boolean;
  /** The pill may take all the width it is given, and a gold one stays gold beside a coloured dot. */
  roomy?: boolean;
  /** A last row under the options, that is not one of them. */
  footer?: { label: string; testID?: string; onPress: () => void };
}) {
  const [open, setOpen] = useState(false);
  const pill = useRef<View | null>(null);
  const currentRow = useRef<View | null>(null);
  const wasOpen = useRef(false);
  const footerWaits = useRef(false);
  const menu = useRef<View | null>(null);
  useEscape(open && keyed, menu, () => setOpen(false));
  useEffect(() => {
    if (!keyed || Platform.OS !== 'web') return;
    if (!open && wasOpen.current) (pill.current as unknown as HTMLElement | null)?.focus({ preventScroll: true });
    wasOpen.current = open;
    const row = currentRow.current as unknown as HTMLElement | null;
    const card = menu.current as unknown as HTMLElement | null;
    if (!open || !row || !card) return;
    row.focus();
    // In another window, that window's focus trap takes the focus back, and this menu's then gives it to the first row.
    // Until a key or a press says otherwise it belongs to the current one.
    const back = (ev: FocusEvent) => { if (ev.target !== row) row.focus(); };
    const stop = () => {
      card.removeEventListener('focusin', back);
      for (const t of ['keydown', 'pointerdown']) document.removeEventListener(t, stop, true);
      clearTimeout(late);
    };
    card.addEventListener('focusin', back);
    for (const t of ['keydown', 'pointerdown']) document.addEventListener(t, stop, true);
    // A screen reader moves the focus with neither.
    const late = setTimeout(stop, 1000);
    return stop;
  }, [open, keyed]);
  // The row that had the focus was taken off the list, by a sync: the one that is current now has it.
  useEffect(() => {
    if (open && keyed && Platform.OS === 'web' && document.activeElement === document.body) (currentRow.current as unknown as HTMLElement | null)?.focus();
  }, [value, options.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const pendingPick = useRef<string | null>(null);
  const currentOpt = options.find((o) => o.id === value);
  const current = currentOpt?.label ?? placeholder;
  const curColor = currentOpt?.color;
  return (
    <>
      <Pressable
        testID={testID}
        ref={pill}
        accessibilityRole="button"
        accessibilityLabel={label !== undefined ? `${label}: ${current}` : undefined}
        aria-expanded={keyed ? open : undefined}
        style={[s.pill, gold && s.pillGold, curColor && !(gold && roomy) ? { borderColor: curColor } : null, roomy && s.pillRoomy]}
        onPress={() => setOpen(true)}
      >
        {curColor ? <View style={[s.dot, { backgroundColor: curColor }]} /> : null}
        <Text step="small" style={[s.text, gold && s.textGold]} numberOfLines={1}>
          {current}
        </Text>
        {/* Beside a cut-off name the arrow would give up its own width too. */}
        {keyed ? <View style={s.arrow}><Chevron open color={gold ? T.gold : undefined} /></View> : <Chevron open color={gold ? T.gold : undefined} />}
      </Pressable>
        {(open || Platform.OS !== 'web') && <Modal visible={open} transparent animationType={keyed ? MODAL_FADE : 'fade'} onRequestClose={() => setOpen(false)}
          onDismiss={() => {
            const id = pendingPick.current;
            pendingPick.current = null;
            if (id !== null) onPick(id);
            if (footerWaits.current) { footerWaits.current = false; footer?.onPress(); }
          }}>
          <View style={[s.backdrop, keyed && fadeIn]}>
            <Backdrop onPress={() => setOpen(false)} />
            <PopupCard ref={menu} style={s.menu}>
              <Scroll>
                {options.map((o) => (
                  <Pressable
                    key={o.id}
                    testID={o.testID}
                    accessibilityRole="button"
                    ref={o.id === value ? currentRow : undefined}
                    accessibilityLabel={o.tag ? `${o.label}, ${o.tag}` : o.label}
                    aria-current={keyed && o.id === value ? 'true' : undefined}
                    style={[s.row, keyed && s.rowKeyed, keyed && o.id === value && s.rowOn]}
                    onPress={() => {
                      if (deferSelection && Platform.OS === 'ios') pendingPick.current = o.id;
                      else onPick(o.id);
                      setOpen(false);
                    }}
                  >
                    {o.color ? <View style={[s.dot, { backgroundColor: o.color }]} /> : null}
                    <Text style={[s.rowText, o.id === value && s.rowActive]}>{o.label}</Text>
                    {o.tag !== undefined && <Text style={s.tag}>{o.tag}</Text>}
                  </Pressable>
                ))}
              </Scroll>
              {footer && (
                <Pressable testID={footer.testID} accessibilityRole="button" style={[s.row, s.rowKeyed, s.footer]} onPress={() => {
                  // iOS shows no second Modal while this one is still leaving.
                  if (Platform.OS === 'ios') footerWaits.current = true;
                  else footer.onPress();
                  setOpen(false);
                }}>
                  <Text style={[s.rowText, s.footerText]}>{footer.label}</Text>
                </Pressable>
              )}
            </PopupCard>
          </View>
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
  arrow: { flexShrink: 0 },
  pillRoomy: { maxWidth: '100%' },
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
  // minWidth: a name with no spaces wraps too, and leaves the tag its place.
  rowText: { color: T.text, fontSize: 15, flexShrink: 1, minWidth: 0 },
  rowActive: { color: T.accent, fontWeight: '600' },
  // The focus ring goes inside: the menu cuts what is outside its rows.
  rowKeyed: { outlineOffset: -2 },
  rowOn: { backgroundColor: T.accentSoft },
  tag: { color: T.gold, fontSize: 13, fontWeight: '600', marginLeft: 'auto', flexShrink: 0 },
  footer: { borderTopWidth: 1, borderTopColor: T.lineSoft, marginTop: 4 },
  footerText: { color: T.dim },
}));
