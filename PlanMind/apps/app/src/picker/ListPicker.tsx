import { RING, ringPad } from '../ring';
import type React from 'react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Modal, StyleSheet, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { CAPS, pickerColors, pickerRows, switchBase, toggleOverlay, type ColorKey, type PickerRow } from '@planmind/core';
import { tone } from '../colors';
import { Icon } from '../icons';
import { useCtx } from '../store';
import { T, themed } from '../theme';
import { Box, Btn, FONT, RING_CSS, Txt, focusSoon, isWeb } from '../ui';
import { ListManager } from './ListManager';
import { RhythmEditor } from './RhythmEditor';
import { CheckMark } from '../components/CheckMark';

/** The web element behind a ref (react-native-web hands the DOM node). */
const el = (ref: React.RefObject<View | null>) => ref.current as unknown as HTMLElement | null;

/** One color is a disc, several are equal slices from the top (CalMind's PieDot), 16px in the button. */
export function Pie({ colors, size = 16 }: { colors: ColorKey[]; size?: number }) {
  const n = colors.length;
  const point = (turn: number) => `${(12 + 10 * Math.sin(turn * 2 * Math.PI)).toFixed(2)} ${(12 - 10 * Math.cos(turn * 2 * Math.PI)).toFixed(2)}`;
  const hook = (c: ColorKey) => (isWeb ? { className: 'pie-slice', dataSet: { c } } : {}) as object;
  // The ring is an outline on a curve: as wide as every other one (ring.ts), in the units of the 24 unit drawing.
  const ring = isWeb ? `calc(${RING_CSS} * ${24 / size})` : 24 / size;
  return (
    <Box className="pie" aria-hidden style={{ width: size, height: size }}>
    <Svg width={size} height={size} viewBox="0 0 24 24" aria-hidden pointerEvents="none">
      {n === 1
        ? <Circle cx={12} cy={12} r={10} fill={tone(colors[0]).line} {...hook(colors[0]!)} />
        : colors.map((c, i) => <Path key={i} d={`M12 12 L${point(i / n)} A10 10 0 0 1 ${point((i + 1) / n)} Z`} fill={tone(c).line} {...hook(c)} />)}
      <Circle cx={12} cy={12} r={10.5} fill="none" stroke={T.muted} strokeOpacity={0.45} strokeWidth={ring} {...(isWeb ? { className: 'pie-ring' } as object : {})} />
    </Svg>
    </Box>
  );
}

/** A list's color dot (`.swatch`, data-c): 12px, ringed in the line color. */
export function Swatch({ color, size = 12 }: { color: ColorKey; size?: number }) {
  return <Box className="swatch" data={{ c: color }} aria-hidden style={[s.swatch, { width: size + 2, height: size + 2, borderRadius: (size + 2) / 2, backgroundColor: tone(color).line }]} />;
}

/**
 * The round list picker beside the account. Tapping a row makes it the base and keeps the ticked lists; ticking a custom list's box adds
 * it on top of the view. The state lives in ctx.state (it saves the choice a moment after the last change); this draws the button and
 * the menu from core's pickerRows and calls switchBase and toggleOverlay.
 *
 * On a phone the Chores tab switches to the chore list, and the picker becomes a locked house. "The rhythm…" is in the menu on the Day
 * and the Month. "Manage lists…" opens the list manager, a panel of the page under the top bar.
 */
export function ListPicker() {
  const ctx = useCtx();
  const [open, setOpenState] = useState(false);
  const [limitHint, setLimitHint] = useState(false);
  const [manager, setManager] = useState(false);
  const [rhythm, setRhythm] = useState(false);
  const picker = useRef<View>(null), button = useRef<View>(null), menu = useRef<View>(null);
  /** Whether the keyboard was in the menu at the last draw: a row that went away hands the focus to the chosen row. */
  const focusIn = useRef(false);
  const locked = ctx.choresPage;
  const rows = pickerRows(ctx.lists, ctx.selection);
  const full = rows.some(row => row.checkDisabled);
  const hint = limitHint && full;

  const focusButton = () => focusSoon(() => el(button) as HTMLElement | null);
  const setOpen = (next: boolean, focusBack = false) => {
    setOpenState(next);
    if (next) { setLimitHint(false); }
    else if (focusBack) { focusButton(); }
  };

  // Opening puts the keyboard on the chosen row.
  useEffect(() => {
    if (!isWeb || !open) { return; }
    const box = el(menu);
    (box?.querySelector<HTMLElement>('.picker-row.selected .picker-select') ?? box?.querySelector<HTMLElement>('.picker-select'))?.focus();
  }, [open]);
  // If the focused row disappeared (a list deleted elsewhere), hand focus to the chosen row.
  useLayoutEffect(() => {
    if (!isWeb || !open) { return; }
    const box = el(menu);
    if (focusIn.current && box && !box.contains(document.activeElement) && (document.activeElement === document.body || !document.activeElement)) {
      (box.querySelector<HTMLElement>('.picker-row.selected .picker-select') ?? box.querySelector<HTMLElement>('.picker-select'))?.focus();
    }
  });
  // The phone's Chores page locks the button: an open menu closes, and the focus it had goes back to the button.
  // Whether the menu held the focus is read while it is still on the page: the draw that locks the button takes the menu away before any effect.
  const menuHadFocus = useRef(false);
  if (isWeb && locked && open && !menuHadFocus.current) { menuHadFocus.current = !!el(menu)?.contains(document.activeElement); }
  useEffect(() => {
    if (!locked || !open) { menuHadFocus.current = false; return; }
    const had = menuHadFocus.current;
    menuHadFocus.current = false;
    setOpen(false, had);
  }, [locked]); // eslint-disable-line react-hooks/exhaustive-deps

  // Outside the picker closes it, whether the pointer or the keyboard got there; Escape closes it and gives the button the focus; the
  // arrow keys walk the rows and the two links.
  useEffect(() => {
    if (!isWeb || !open) { return; }
    const root = el(picker), box = el(menu);
    const away = (e: PointerEvent) => { if (root && !root.contains(e.target as Node) && !(box?.contains(e.target as Node))) { setOpen(false); } };
    const out = (e: FocusEvent) => { const to = e.relatedTarget as Node | null; if (to && root && !root.contains(to) && !(box?.contains(to))) { setOpen(false); } };
    const track = () => { focusIn.current = !!box?.contains(document.activeElement); };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false, true); return; }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key) || !box) { return; }
      const items = Array.from(box.querySelectorAll<HTMLElement>('.picker-select, .picker-manage, .picker-rhythm'));
      const at = items.indexOf((e.target as HTMLElement).closest<HTMLElement>('.picker-select, .picker-manage, .picker-rhythm')!);
      if (at < 0) { return; }
      e.preventDefault();
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[next]!.focus();
    };
    document.addEventListener('pointerdown', away, true);
    root?.addEventListener('focusout', out);
    box?.addEventListener('focusout', out);
    box?.addEventListener('focusin', track);
    box?.addEventListener('focusout', track);
    box?.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      root?.removeEventListener('focusout', out);
      box?.removeEventListener('focusout', out);
      box?.removeEventListener('focusin', track);
      box?.removeEventListener('focusout', track);
      box?.removeEventListener('keydown', key);
      focusIn.current = false;
    };
  }, [open]);

  const names = [...rows.filter(row => row.selected), ...rows.filter(row => row.kind === 'custom' && row.checked && !row.selected)].map(row => row.label);
  const firstCustom = rows.findIndex(row => row.kind === 'custom');

  const choose = (row: PickerRow) => { ctx.setSelection(switchBase(ctx.selection, row.id, ctx.lists)); setOpen(false, true); };
  const tick = (row: PickerRow) => {
    const { selection, rejected } = toggleOverlay(ctx.selection, row.id, ctx.lists);
    setLimitHint(rejected === 'overlay_limit');
    ctx.setSelection(selection);
  };

  const rowView = (row: PickerRow) => {
    const color = row.kind === 'both' ? ctx.settings.bothColor : row.color!;
    return (
      <Box key={row.id} role="listitem" className={row.selected ? 'picker-row selected' : 'picker-row'} data={{ kind: row.kind }} style={[s.row, row.selected && s.rowSelected]}>
        <Btn className="picker-select" data={{ id: row.id }} aria={{ current: row.selected ? 'true' : undefined }} style={(hovered: boolean) => [s.select, hovered && !row.selected && s.hover]} onPress={() => choose(row)}>
          <Swatch color={color} />
          <Txt className="picker-label" style={s.label} numberOfLines={1}>{row.label}</Txt>
        </Btn>
        {row.canCheck
          ? <CheckBox row={row} onToggle={() => tick(row)} />
          : row.checked && !row.selected
            ? <><Box className="picker-mark" aria-hidden style={s.mark}><Icon name="check" size={16} strokeWidth={1.8} color={T.muted} /></Box><Txt className="sr-only" style={s.srOnly}>shown</Txt></>
            : null}
      </Box>
    );
  };

  const phone = ctx.phone;
  const topbarBottom = isWeb && phone ? (document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 64) : 64;
  const menuView = open && !locked ? (
    <Box ref={menu} id="picker-menu" className="picker-menu" role="group" aria-label="Lists" style={[s.menu, phone && [s.menuPhone, { top: topbarBottom + 4 }]]}>
      <Box role="list" className="picker-rows">
        {rows.flatMap((row, i) => i === firstCustom ? [<Box key="divider" role="listitem" className="picker-divider" aria-hidden style={s.divider} />, rowView(row)] : [rowView(row)])}
      </Box>
      <Txt className="picker-hint" role="status" style={hint ? s.hint : s.hintEmpty}>{hint ? `Up to ${CAPS.maxOverlays} extra lists` : ''}</Txt>
      <Btn className="picker-manage" style={(hovered: boolean) => [s.link, s.manage, ctx.view === 'week' && s.linkLast, hovered && s.hover]}
        onPress={() => { setOpen(false); setRhythm(false); setManager(true); }}>
        {(hovered: boolean) => <Txt style={[s.linkText, hovered && { color: T.text }]}>Manage lists…</Txt>}
      </Btn>
      {ctx.view !== 'week' && <Btn className="picker-rhythm" style={(hovered: boolean) => [s.link, s.linkLast, hovered && s.hover]}
        onPress={() => { setOpen(false); setManager(false); setRhythm(true); }}>
        {(hovered: boolean) => <Txt style={[s.linkText, hovered && { color: T.text }]}>The rhythm…</Txt>}
      </Btn>}
    </Box>
  ) : null;

  return (
    <Box ref={picker} className="picker" style={s.picker}>
      <Btn ref={button} id="picker-button" className="picker-button" data={{ chores: locked, locked }}
        label={locked ? 'Chores' : `Lists: ${names.join(' + ')}`}
        aria={locked ? { disabled: 'true' } : { expanded: String(open), controls: 'picker-menu' }}
        style={[s.button, locked && s.buttonLocked]} onPress={() => { if (!locked) { setOpen(!open); } }}>
        {(hovered: boolean) => (
          <Box className="picker-button-face" style={[s.face, (hovered || open) && !locked && s.faceOn, locked && s.faceLocked]}>
            {locked
              ? <Box className="picker-house" style={s.house}><Icon name="chores" size={14} color={T.dim} /></Box>
              : <Pie colors={pickerColors(ctx.selection, ctx.lists, ctx.settings)} />}
          </Box>
        )}
      </Btn>
      {menuView && (isWeb ? menuView : <Modal transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <View style={StyleSheet.absoluteFill}><Btn label="Close lists menu" style={StyleSheet.absoluteFill} onPress={() => setOpen(false)} />{menuView}</View>
      </Modal>)}
      {manager && <ListManager close={() => { setManager(false); focusButton(); }} />}
      {rhythm && <RhythmEditor close={() => { setRhythm(false); focusButton(); }} />}
    </Box>
  );
}

/**
 * A custom list's box: role checkbox, aria-disabled (not disabled) at the overlay limit so a press still lands and the menu can say why.
 * On web a plain focusable element (a Pressable would overwrite aria-disabled), Space and Enter tick it; on native a Pressable.
 */
function CheckBox({ row, onToggle }: { row: PickerRow; onToggle: () => void }) {
  const look = [s.box, row.checked && s.boxOn, row.checkDisabled && s.boxOff];
  const tickMark = row.checked ? <CheckMark size={12} color={T.accentInk} /> : null;
  if (!isWeb) {
    return <Btn role="checkbox" label={`Show ${row.label}`} aria={{ checked: String(row.checked), disabled: row.checkDisabled ? 'true' : undefined }} style={look} hitSlop={12} onPress={onToggle}>{tickMark}</Btn>;
  }
  return (
    <Box role="checkbox" className="picker-box" data={{ id: row.id }} aria-label={`Show ${row.label}`} aria-checked={row.checked} aria-disabled={row.checkDisabled || undefined}
      {...{ tabIndex: 0, onClick: onToggle, onKeyDown: (e: { nativeEvent: KeyboardEvent; preventDefault(): void }) => { if (e.nativeEvent.key === ' ' || e.nativeEvent.key === 'Enter') { e.preventDefault(); onToggle(); } } } as object}
      style={[look, s.boxWeb]}>
      <View style={s.boxHit} />
      {tickMark}
    </Box>
  );
}

const s = themed(() => StyleSheet.create({
  picker: { position: 'relative', flexDirection: 'row', alignItems: 'center' },
  button: { width: 44, height: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  buttonLocked: isWeb ? { cursor: 'default' } as object : {},
  face: { width: 32, height: 32, borderWidth: RING, borderColor: T.line, borderRadius: '50%' as unknown as number, backgroundColor: T.surface, alignItems: 'center', justifyContent: 'center' },
  faceOn: { backgroundColor: T.surface2 },
  faceLocked: { borderColor: T.line, backgroundColor: T.surface2 },
  house: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  swatch: { borderWidth: RING, borderColor: T.line, flexShrink: 0 },
  menu: { position: 'absolute', top: 52, right: 0, zIndex: 20, width: 300, maxWidth: isWeb ? 'calc(100vw - 24px)' as unknown as number : 360, padding: ringPad(6), backgroundColor: T.surface, borderWidth: RING, borderColor: T.line, borderRadius: 16,
    shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 32, shadowOffset: { width: 0, height: 12 }, elevation: 12 },
  menuPhone: { position: (isWeb ? 'fixed' : 'absolute') as 'absolute', left: 12, right: 12, width: 'auto' as unknown as number, maxWidth: '100%' },
  row: { flexDirection: 'row', alignItems: 'center', borderRadius: 16, position: 'relative', overflow: 'hidden' },
  rowSelected: { backgroundColor: T.accentSoft },
  select: { flexDirection: 'row', alignItems: 'center', gap: 11, flex: 1, minWidth: 0, minHeight: 44, paddingHorizontal: 10, borderRadius: 16 },
  hover: { backgroundColor: T.surface2 },
  label: { flexShrink: 1, minWidth: 0, fontSize: 14, color: T.text, fontFamily: FONT },
  divider: { height: 1, marginVertical: 6, marginHorizontal: 8, backgroundColor: T.lineSoft },
  mark: { width: 20, marginHorizontal: 12, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  box: { width: 20, height: 20, marginHorizontal: 12, borderWidth: 2, borderColor: T.muted, borderRadius: 6, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  boxOn: { backgroundColor: T.accent, borderColor: T.accent },
  boxWeb: { position: 'relative', cursor: 'pointer' } as object,
  boxHit: { position: 'absolute', top: -12, left: -12, right: -12, bottom: -12 },
  boxOff: { opacity: 0.4, ...(isWeb ? { cursor: 'not-allowed' } as object : {}) },
  hint: { marginTop: 2, marginBottom: 6, marginHorizontal: 10, fontSize: 12, color: T.gold },
  hintEmpty: { margin: 0, height: 0, fontSize: 12 },
  link: { width: '100%', minHeight: 44, paddingHorizontal: 10, justifyContent: 'center', alignItems: 'flex-start' },
  manage: { marginTop: 4, borderTopWidth: 1, borderTopColor: T.lineSoft },
  linkLast: { borderBottomLeftRadius: 16, borderBottomRightRadius: 16 },
  linkText: { fontSize: 13, color: T.dim, fontFamily: FONT },
  srOnly: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', opacity: 0 },
}));
