import { RING } from '../ring';
import type React from 'react';
import { useEffect, useRef } from 'react';
import { Modal, Platform, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { T, themed } from '../theme';
import { Box, focusSoon } from '../ui';
import { toBody } from './portal';

/**
 * A modal window (the DOM app's <dialog>.showModal()): role dialog, aria-modal, named by `labelledBy`; a press on the backdrop or Escape
 * closes it; the keyboard stays inside it while it is open and goes back where it was when it closes. On web it is a fixed layer over
 * the page; on native an RN Modal. `className` is its web hook (settings, date-sheet, …); `place` puts it in the middle or at the bottom.
 */
export function Dialog({ labelledBy, label, className, onClose, children, style, place = 'center', id }: {
  labelledBy?: string; label?: string; className?: string; onClose: () => void; children: React.ReactNode; style?: StyleProp<ViewStyle>; place?: 'center' | 'bottom'; id?: string;
}) {
  const box = useRef<View>(null);
  const close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    if (Platform.OS !== 'web') { return; }
    const before = document.activeElement as HTMLElement | null;
    const el = box.current as unknown as HTMLElement | null;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close.current(); return; }
      if (e.key === 'Tab' && el) {
        const all = Array.from(el.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"]), [role=button]:not([tabindex="-1"])')).filter(x => x.getClientRects().length && !x.hasAttribute('disabled'));
        if (!all.length) { return; }
        const first = all[0]!, last = all.at(-1)!;
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('keydown', key, true); if (before && document.contains(before)) { focusSoon(() => before as HTMLElement); } };
  }, []);
  const body = (
    <View style={[s.layer, place === 'bottom' && s.bottom]} pointerEvents="box-none">
      <Pressable style={s.backdrop} onPress={() => close.current()} aria-hidden {...(Platform.OS === 'web' ? { tabIndex: -1 } as object : {})} />
      <Box ref={box} id={id} className={className} role="dialog" aria-modal aria-labelledby={labelledBy} aria-label={label} style={[s.box, place === 'bottom' && s.boxBottom, style]}>
        {children}
      </Box>
    </View>
  );
  if (Platform.OS === 'web') { return toBody(<View style={s.fixed}>{body}</View>); }
  return <Modal transparent animationType="fade" onRequestClose={() => close.current()} supportedOrientations={['portrait', 'landscape']}>{body}</Modal>;
}

const s = themed(() => StyleSheet.create({
  fixed: { position: 'fixed' as 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 100 },
  layer: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  bottom: { justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.6)' },
  box: { width: 340, maxWidth: '92%', backgroundColor: T.surface, borderWidth: RING, borderColor: T.line, borderRadius: 12 },
  boxBottom: { width: '100%', maxWidth: '100%', borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
}));
