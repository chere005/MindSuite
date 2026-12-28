/**
 * The rainbow menu, as every picker that shows and hides things draws it: the
 * pie button by the username, and the list it opens: All, then a row for each
 * folder or calendar with a tick box and its colour, and under them the rows
 * that open a manage window. What the ticks mean is the caller's
 * (FolderPick, CalendarPick); its boxes are the only way to show or hide one
 * thing on a computer, so each has a name, a state and answers Space.
 */
import { RING, ringPad } from '../ring';
import { useEffect, useRef, type ReactNode } from 'react';
import { Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../Typography';
import { themed, T } from '../theme';
import { Backdrop, fadeIn, MODAL_FADE, pickHit, PopupCard, Scroll, useEscape, WebHitSlop } from '../ui';
import { openManage, type ManageWhat } from './managestore';
import { PieDot } from './PieDot';
import { focusLater, keepFocus } from './windowfocus';

export type ManageRow = { what: ManageWhat; label: string; testID: string };

export function PickMenu({ testID, label, pie, open, setOpen, manage, children }: {
  testID: string;
  label: string;
  pie: { rainbow: boolean; colors: string[] };
  open: boolean;
  setOpen: (open: boolean) => void;
  manage: ManageRow[];
  children: ReactNode;
}) {
  return (
    <>
      <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} aria-expanded={open} style={pickHit} onPress={() => setOpen(true)} hitSlop={8}>
        <PieDot {...pie} size={16} />
      </Pressable>
      {open && <Menu close={() => setOpen(false)} from={testID} manage={manage}>{children}</Menu>}
    </>
  );
}

function Menu({ close, from, manage, children }: { close: () => void; from: string; manage: ManageRow[]; children: ReactNode }) {
  const card = useRef<View | null>(null);
  useEscape(true, card, close);
  useEffect(() => {
    const el = card.current as unknown as HTMLElement | null;
    const drop = Platform.OS === 'web' && el ? keepFocus(el) : undefined;
    // Its button may be another screen's by then (FolderPick's openMenus), which the Modal's own hand-back cannot find.
    return () => { drop?.(); focusLater(from); };
  }, [from]);
  return (
    <Modal transparent animationType={MODAL_FADE} onRequestClose={close}>
      <View style={[s.backdrop, fadeIn]}>
        <Backdrop onPress={close} />
        <PopupCard ref={card} style={s.menu}>
          <Scroll>{children}</Scroll>
          <View style={s.manage}>
            {manage.map((m) => (
              <Pressable key={m.what} testID={m.testID} accessibilityRole="button" style={[s.row, s.ringIn]} onPress={() => { close(); openManage(m.what, from); }}>
                <Text step="body" style={s.manageText}>{m.label}</Text>
              </Pressable>
            ))}
          </View>
        </PopupCard>
      </View>
    </Modal>
  );
}

/** One row: its box shows or hides it, the name shows it alone. */
export function PickRow({ testID, name, box, only, mark, chip, onPress }: {
  /** The name's. */
  testID?: string;
  name: string;
  /** A PickBox. */
  box: ReactNode;
  /** It is what is being shown, alone or as All. */
  only: boolean;
  /** Its colour, or the pie of All. */
  mark: string | ReactNode;
  chip?: ReactNode;
  onPress: () => void;
}) {
  return (
    <View style={s.row}>
      {box}
      <Pressable testID={testID} accessibilityRole="button" style={s.rowMain} onPress={onPress}>
        {typeof mark === 'string' ? <View style={[s.dot, { backgroundColor: mark }]} /> : mark}
        <Text style={[s.rowText, only && s.rowActive]}>{name}</Text>
        {chip}
      </Pressable>
    </View>
  );
}

export function PickBox({ testID, label, on, onPress }: { testID?: string; label: string; on: boolean; onPress: () => void }) {
  // React Native Web handles Space for buttons but skips role="checkbox" (ReminderCheck.tsx).
  const space = Platform.OS === 'web' ? {
    onKeyDown(event: React.KeyboardEvent) {
      if (event.key !== ' ') return;
      event.preventDefault();
      if (!event.repeat) onPress();
    },
  } : {};
  return (
    <Pressable {...space} testID={testID} accessibilityRole="checkbox" accessibilityLabel={label} aria-checked={on} hitSlop={8} onPress={onPress}>
      <WebHitSlop />
      <Text style={[s.box, on && s.boxOn]}>{on ? '☑' : '☐'}</Text>
    </Pressable>
  );
}

export const PickGroup = ({ name }: { name: string }) => <Text step="small" style={s.groupHead}>{name}</Text>;
/** Whose a shared one is. */
export const PartnerChip = ({ name }: { name: string | null }) => <Text style={s.partnerChip}>{name}</Text>;
/** Where a subscribed calendar comes from. */
export const SourceChip = ({ name }: { name: string }) => <Text style={s.subChip}>{name}</Text>;

const s = themed(() => StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: '#0009', alignItems: 'center', justifyContent: 'center', padding: 24 },
  menu: { width: '100%', maxWidth: 340, maxHeight: '70%', backgroundColor: T.surface, borderWidth: RING, borderColor: T.line, borderRadius: 14, paddingVertical: ringPad(6) },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 11 },
  // The menu's edge would cut a focus ring drawn outside a row that runs its whole width.
  ringIn: { outlineOffset: -2 },
  rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  dot: { width: 12, height: 12, borderRadius: 6 },
  // minWidth: a name with no spaces wraps too.
  rowText: { color: T.text, fontSize: 15, flex: 1, minWidth: 0 },
  rowActive: { color: T.accent, fontWeight: '600' },
  box: { color: T.muted, fontSize: 16 },
  boxOn: { color: T.accent },
  partnerChip: { color: '#c4b5fd', backgroundColor: '#3b3355', fontSize: 12, fontWeight: '600', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, overflow: 'hidden', marginLeft: 'auto' },
  subChip: { color: T.dim, borderWidth: RING, borderColor: T.line, fontSize: 11, fontWeight: '600', paddingHorizontal: ringPad(7), paddingVertical: ringPad(2), borderRadius: 999, overflow: 'hidden', marginLeft: 'auto' },
  groupHead: { color: T.muted, fontSize: 11, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5, paddingHorizontal: 12, paddingTop: 10 },
  manage: { borderTopWidth: 1, borderTopColor: T.lineSoft, marginTop: 4 },
  manageText: { color: T.dim, fontSize: 14 },
}));
