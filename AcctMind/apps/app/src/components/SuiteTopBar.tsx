/** Suite presentation only: apps supply their identity, colors and actions. */
import { RING, useRingPx } from '../ring';
import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { FONT, fittedSize, Text, usePhoneText } from '../Typography';
import { fitBarTitle, PILL_NAME_SIZE, TITLE_SIZE, type BarFit } from './barfit';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export type TopBarColors = {
  background: string; surface: string; line: string; text: string; dim: string; accent: string; backdrop?: string;
};
export type AccountMenuItem = {
  key: string; label: string; onPress: () => void | Promise<void>; testID?: string;
  content?: React.ReactNode; leading?: React.ReactNode; trailing?: React.ReactNode; checked?: boolean; disabled?: boolean; keepOpen?: boolean;
};
export const TOP_BAR_HEIGHT = 64;
export const TOP_BAR_TARGET = 44;
export const TOP_BAR_FACE = 32;

/** The size the bar settled on for this app's titles on a phone, for an app that draws its own title element. */
const BarTitleSize = createContext<number | null>(null);
export const useBarTitleSize = () => useContext(BarTitleSize);
/** What the account pill may give its name when the titles need the room. */
const BarNameWidth = createContext<number | null>(null);
/** The account pill's name is cut at this width, by window width. */
const nameWidthFor = (width: number) => (width <= 420 ? 64 : width <= 600 ? 96 : 160);

export function TopBarFrame({ title, titleTestID, titleAfter, titleNode, left, controls, picker, account, colors, fit }: {
  title: string; titleTestID?: string; /** Rendered right after the title, baseline-aligned with it. */ titleAfter?: React.ReactNode;
  /** An app's own title element (a heading carrying the app's hooks) drawn in the title's place, with the title's flex. */ titleNode?: React.ReactNode;
  left?: React.ReactNode; controls?: React.ReactNode;
  picker?: React.ReactNode; account?: React.ReactNode; colors: TopBarColors;
  /** The app's tab titles and what stands beside them: on a phone one title size is chosen for all of them, so none is cut. */
  fit?: BarFit;
}) {
  const phone = usePhoneText();
  const { width, fontScale } = useWindowDimensions();
  // The account button is a fixed shape: its name grows a little and is never squeezed to make room for a larger title.
  const larger = (fontScale || 1) > 1;
  const nameLimit = nameWidthFor(width) * Math.min(Math.max(1, fontScale || 1), NAME_SCALE);
  const titles = phone && fit ? fit.tabs.map((tab) => tab.title) : [];
  const names = phone && fit?.name ? [fit.name] : [];
  const { widths, measurers } = useTextWidths([
    ...titles.map((text) => ({ text, size: TITLE_SIZE, weight: '800' as const })),
    ...names.map((text) => ({ text, size: PILL_NAME_SIZE, weight: '600' as const, cap: NAME_SCALE })),
  ]);
  // A large text setting takes back part of the phone's larger title, as it does of every text.
  const handed = (size: number) => fittedSize(size, PAGE_TITLE, fontScale || 1);
  const fitted = phone && fit && widths
    ? fitBarTitle(width, fit, widths.slice(0, titles.length), names.length ? widths[titles.length]! : null, nameLimit, larger ? nameLimit : undefined, handed)
    : null;
  const titleSize = fitted ? handed(fitted.size) : null;
  const sized = !fitted ? null : titleSize === fitted.size ? titleSizes[fitted.size as keyof typeof titleSizes] : { fontSize: titleSize! };
  const step = fitted ? 'keep' as const : undefined;
  const close = fitted && !fitted.stacked ? { gap: fitted.gap } : null;
  const stacked = !!fitted?.stacked;
  const heading = titleNode ? <View style={s.titleBox}>{titleNode}</View> : titleAfter
    ? <View style={s.titleRow}>
        <Text step={step} testID={titleTestID} style={[s.title, s.titleSolo, { color: colors.text }, sized]} numberOfLines={1}>{title}</Text>
        {titleAfter}
      </View>
    : <Text step={step} testID={titleTestID} style={[s.title, { color: colors.text }, sized]} numberOfLines={1}>{title}</Text>;
  return <BarNameWidth.Provider value={fitted?.nameWidth ?? null}><BarTitleSize.Provider value={titleSize}>
    {measurers}
    {stacked && <View testID="suite-topbar-title" style={[s.stackedTitle, { backgroundColor: colors.background }]}>{heading}</View>}
    <View testID="suite-topbar" style={[s.bar, { backgroundColor: colors.background }, close]}>
      {left}
      {stacked ? <View style={s.titleBox} /> : heading}
      <View style={[s.controls, close]}>
        {controls}
        {picker && <View style={s.target}><View pointerEvents="none" style={[s.ring, s.pickerRing, { backgroundColor: colors.surface, borderColor: colors.line }]} />{picker}</View>}
        {account}
      </View>
    </View>
    <View testID="top-rule" style={[s.rule, { backgroundColor: colors.line }]} />
  </BarTitleSize.Provider></BarNameWidth.Provider>;
}

/**
 * How wide each string is drawn, at the current text size setting. The web asks a canvas, so no copy of a title is put on the
 * page; a phone app lays the strings out unseen. `widths` is null until all are known.
 */
function useTextWidths(items: { text: string; size: number; weight: '600' | '800'; cap?: number }[]): { widths: number[] | null; measurers: React.ReactNode } {
  const web = Platform.OS === 'web' && typeof document !== 'undefined';
  const [, setFontsReady] = useState(false);
  const [laid, setLaid] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!web) return;
    let open = true;
    void Promise.all(['600', '800'].map((weight) => document.fonts?.load(`${weight} 20px ${FONT}`)))
      .then(() => { if (open) setFontsReady(true); }, () => {});
    return () => { open = false; };
  }, [web]);
  if (!items.length) return { widths: null, measurers: null };
  if (web) {
    const pen = document.createElement('canvas').getContext('2d');
    return { measurers: null, widths: pen ? items.map((item) => { pen.font = `${item.weight} ${item.size}px ${FONT}`; return pen.measureText(item.text).width; }) : null };
  }
  const key = (item: (typeof items)[number]) => `${item.weight} ${item.size} ${item.text}`;
  return {
    widths: items.every((item) => laid[key(item)] !== undefined) ? items.map((item) => laid[key(item)]!) : null,
    measurers: <View style={s.measure} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {items.map((item) => <Text key={key(item)} step="keep" maxFontSizeMultiplier={item.cap} numberOfLines={1} style={{ fontSize: item.size, fontWeight: item.weight }}
        onLayout={(e) => { const w = e.nativeEvent.layout.width; setLaid((now) => (now[key(item)] === w ? now : { ...now, [key(item)]: w })); }}>{item.text}</Text>)}
    </View>,
  };
}

/** A real 44px target on web and native around the common 32px face. */
export function TopBarIconButton({ colors, label, onPress, testID, children, active = false, disabled = false }: {
  colors: TopBarColors; label: string; onPress: () => void; testID?: string; children: React.ReactNode; active?: boolean; disabled?: boolean;
}) {
  return <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }}
    disabled={disabled} onPress={onPress}
    style={({ pressed }) => [s.target, disabled ? s.disabled : pressed && s.pressed]}>
    <View style={[s.ring, { backgroundColor: colors.surface, borderColor: active ? colors.accent : colors.line }]}>{children}</View>
  </Pressable>;
}

/**
 * Whether a containing suite (MindSuite Desktop) owns identity: it marks the page's root `data-ms-account-managed="true"`. The app then
 * drops its Account and Sign out rows, keeps Settings, and the pill reads ACCOUNT_MANAGED_FACE (named ACCOUNT_MANAGED_LABEL).
 * Presentation only: the marker never grants identity or permissions. Always false outside the web.
 */
export const ACCOUNT_MANAGED_FACE = 'Settings';
export const ACCOUNT_MANAGED_LABEL = 'App settings';
export function useAccountManaged(): boolean {
  const read = () => Platform.OS === 'web' && typeof document !== 'undefined'
    && document.documentElement.getAttribute('data-ms-account-managed') === 'true';
  const [managed, setManaged] = useState(read);
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    const watch = new MutationObserver(() => setManaged(read()));
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-ms-account-managed'] });
    setManaged(read());
    return () => watch.disconnect();
  }, []);
  return managed;
}

type Anchor = { x: number; y: number; w: number; h: number };
type Measurable = { measureInWindow?: (cb: (x: number, y: number, w: number, h: number) => void) => void; focus?: () => void };

export function AccountMenu({ colors, username, label, statusColor, statusLabel, badge, trigger, items,
  testID = 'topbar-sync', nativeID, backdropTestID, open: controlledOpen, onOpenChange, content }: {
  colors: TopBarColors; username?: string; label?: string; statusColor?: string; statusLabel?: string;
  badge?: React.ReactNode; trigger?: React.ReactNode; items: AccountMenuItem[];
  /** The trigger's hooks: testID (data-testid on the web; its face, name and chevron get `<testID>-face|-name|-chevron`), nativeID (the web id). */
  testID?: string; nativeID?: string; backdropTestID?: string;
  open?: boolean; onOpenChange?: (open: boolean) => void;
  content?: React.ReactNode | ((close: () => void) => React.ReactNode);
}) {
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const triggerRef = useRef<View>(null);
  const menuRef = useRef<View>(null);
  const [ownOpen, setOwnOpen] = useState(false);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const [menuHeight, setMenuHeight] = useState(0);
  const initialFocus = useRef<'first' | 'last'>('first');
  const open = controlledOpen ?? ownOpen;
  const setOpen = (value: boolean) => { setOwnOpen(value); onOpenChange?.(value); };
  const close = (restoreFocus = true) => {
    setOpen(false);
    if (restoreFocus && Platform.OS === 'web') setTimeout(() => (triggerRef.current as unknown as Measurable | null)?.focus?.(), 0);
  };
  const measure = (done?: () => void) => {
    const node = triggerRef.current as unknown as Measurable | null;
    if (node?.measureInWindow) node.measureInWindow((x, y, w, h) => { setAnchor({ x, y, w, h }); done?.(); });
    else { setAnchor(null); done?.(); }
  };
  const openMenu = (focus: 'first' | 'last' = 'first') => { initialFocus.current = focus; measure(() => setOpen(true)); };
  const webTriggerProps = Platform.OS === 'web' ? {
    'aria-haspopup': 'menu' as const,
    'aria-expanded': open,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); openMenu(e.key === 'ArrowUp' ? 'last' : 'first'); }
    },
  } : {};
  // Re-anchor if the viewport changes while the menu is open.
  useEffect(() => { if (open) measure(); }, [open, window.width, window.height]);
  const itemKeys = items.map((item) => item.key).join('|');
  useEffect(() => {
    if (!open || Platform.OS !== 'web' || typeof document === 'undefined') return;
    const root = () => menuRef.current as unknown as HTMLElement | null;
    const visible = (node: HTMLElement) => node.getClientRects().length > 0;
    const rows = () => Array.from(root()?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])') ?? []).filter(visible);
    const focusable = () => Array.from(root()?.querySelectorAll<HTMLElement>('[tabindex="0"], button:not(:disabled), input:not(:disabled), select:not(:disabled)') ?? []).filter(visible);
    const timer = setTimeout(() => {
      if (root()?.contains(document.activeElement)) return;
      const choices = rows();
      (choices[initialFocus.current === 'last' ? choices.length - 1 : 0] ?? focusable()[0])?.focus();
    }, 0);
    const keydown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
        const active = document.activeElement as HTMLElement | null;
        // Embedded settings controls keep their own text, date and selection keys.
        if (active && (active.matches('input, textarea, select') || active.isContentEditable
          || (root()?.contains(active) && !active.closest('[role="menuitem"]')))) return;
        const choices = rows();
        if (!choices.length) return;
        e.preventDefault();
        const index = choices.indexOf(document.activeElement as HTMLElement);
        const next = e.key === 'Home' ? 0 : e.key === 'End' ? choices.length - 1
          : e.key === 'ArrowDown' ? (index + 1) % choices.length : index < 0 ? choices.length - 1 : (index - 1 + choices.length) % choices.length;
        choices[next]?.focus();
      } else if (e.key === 'Tab') {
        const choices = focusable();
        if (!choices.length) { e.preventDefault(); return; }
        const index = choices.indexOf(document.activeElement as HTMLElement);
        if ((e.shiftKey && index <= 0) || (!e.shiftKey && (index < 0 || index === choices.length - 1))) {
          e.preventDefault(); choices[e.shiftKey ? choices.length - 1 : 0]?.focus();
        }
      }
    };
    document.addEventListener('keydown', keydown);
    return () => { clearTimeout(timer); document.removeEventListener('keydown', keydown); };
  }, [open, itemKeys]);
  const edgeLeft = insets.left + 8;
  const edgeRight = window.width - insets.right - 8;
  // A larger text setting widens the menu with it, so no word is broken or cut. At the default size nothing changes.
  const scale = Math.max(1, window.fontScale || 1);
  const width = Math.min(216 * scale, Math.max(0, edgeRight - edgeLeft));
  const phone = usePhoneText();
  const usernameWidth = useContext(BarNameWidth) ?? nameWidthFor(window.width) * Math.min(scale, NAME_SCALE);
  const ringPx = useRingPx();
  // Under larger text the menu starts below its button and scrolls, instead of rising over the top bar.
  const under = scale > 1 && anchor ? anchor.y + anchor.h + 6 : insets.top + 8;
  const maxHeight = Math.max(0, window.height - under - insets.bottom - 8);
  const contentHeight = Math.max(0, maxHeight - 2 * ringPx);
  const height = Math.min(menuHeight || items.length * 44 + 10, maxHeight);
  const left = Math.max(edgeLeft, Math.min((anchor ? anchor.x + anchor.w : edgeRight) - width, edgeRight - width));
  const top = Math.max(under, Math.min(anchor ? anchor.y + anchor.h + 6 : insets.top + 60, window.height - insets.bottom - 8 - height));
  return <>
    <Pressable ref={triggerRef} testID={testID} nativeID={nativeID} accessibilityRole="button" {...webTriggerProps}
      accessibilityLabel={label ?? `${username ?? 'Settings'} — account menu.${statusLabel ? ` ${statusLabel}` : ''}`}
      accessibilityState={{ expanded: open }} onPress={() => openMenu()} style={({ pressed }) => [s.accountTarget, pressed && s.pressed]}>
      <View testID={`${testID}-face`} style={[trigger ? s.ring : s.accountFace, { backgroundColor: colors.surface, borderColor: statusColor ?? colors.line }]}>
        {trigger ?? <><Text testID={`${testID}-name`} maxFontSizeMultiplier={NAME_SCALE} numberOfLines={1} style={[s.username, { color: colors.text, maxWidth: usernameWidth }]}>{username}</Text>
          <View testID={`${testID}-chevron`} style={[s.chevron, { borderColor: colors.dim }]} /></>}
        {badge}
      </View>
    </Pressable>
    {open && <Modal transparent animationType="fade" onRequestClose={() => close()}>
      <View style={[s.backdrop, { backgroundColor: colors.backdrop ?? (Platform.OS === 'web' ? 'transparent' : '#0007') }]}>
        <Pressable testID={backdropTestID} accessibilityRole="button" accessibilityLabel="Close account menu" style={StyleSheet.absoluteFill} onPress={() => close()} />
        <View ref={menuRef} testID="suite-account-menu" accessibilityRole="menu" style={[s.menu, { top, left, width, maxHeight, backgroundColor: colors.surface, borderColor: colors.line }]}
          onLayout={(e) => setMenuHeight(e.nativeEvent.layout.height)}>
          <ScrollView style={{ maxHeight: contentHeight }} contentContainerStyle={s.menuContent} keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false} showsHorizontalScrollIndicator={false}>
            {items.map((item) => <React.Fragment key={item.key}><Pressable testID={item.testID} disabled={item.disabled}
              accessibilityRole="menuitem"
              accessibilityLabel={item.checked === undefined ? item.label : `${item.label}, ${item.checked ? 'checked' : 'not checked'}`}
              accessibilityState={{ disabled: item.disabled }}
              onPress={() => { if (!item.keepOpen) close(false); void item.onPress(); }}
              style={({ pressed }) => [s.menuRow, phone && s.menuRowPhone, item.disabled && s.disabled, pressed && { backgroundColor: colors.background }]}>
              {item.checked !== undefined && <Text step="body" style={[s.check, { color: item.checked ? colors.accent : colors.dim }]}>{item.checked ? '☑' : '☐'}</Text>}
              {item.leading}
              <Text step="body" style={[s.menuText, { color: colors.text }]}>{item.label}</Text>
              {item.trailing}
            </Pressable>{item.content}</React.Fragment>)}
            {typeof content === 'function' ? content(close) : content}
          </ScrollView>
        </View>
      </View>
    </Modal>}
  </>;
}

/** The page title's size in a wide layout, which the phone's sizes stand in for. */
const PAGE_TITLE = 24;

/** How far the account button's name follows the text size setting. */
const NAME_SCALE = 1.2;

/** The sizes barfit.ts chooses between, registered so the page carries no inline size. */
const titleSizes = StyleSheet.create({ 28: { fontSize: 28 }, 24: { fontSize: 24 }, 20: { fontSize: 20 } });
const s = StyleSheet.create({
  bar: { height: TOP_BAR_HEIGHT, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1, minWidth: 0, fontSize: 24, fontWeight: '800' },
  titleRow: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'baseline', gap: 12 },
  titleSolo: { flexGrow: 0, flexShrink: 0, flexBasis: 'auto' },
  titleBox: { flex: 1, minWidth: 0, justifyContent: 'center' },
  // A title too long to stand beside the controls: its own line, above them.
  stackedTitle: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 8 },
  controls: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0 },
  target: { width: TOP_BAR_TARGET, height: TOP_BAR_TARGET, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  ring: { width: TOP_BAR_FACE, height: TOP_BAR_FACE, borderRadius: 16, borderWidth: RING, alignItems: 'center', justifyContent: 'center' },
  pickerRing: { position: 'absolute' },
  rule: { height: StyleSheet.hairlineWidth, marginBottom: 10 },
  // Room for any title on one line, seen by nobody.
  measure: { position: 'absolute', left: 0, top: 0, width: 1000, opacity: 0, alignItems: 'flex-start' },
  accountTarget: { minWidth: 44, height: 44, justifyContent: 'center', alignItems: 'center', flexShrink: 0 },
  accountFace: { minWidth: 32, height: 32, borderRadius: 16, borderWidth: 2, paddingHorizontal: 10, gap: 7, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  username: { fontSize: 14, fontWeight: '600', flexShrink: 1 },
  chevron: { width: 7, height: 7, borderBottomWidth: 1.5, borderRightWidth: 1.5, transform: [{ translateY: -2 }, { rotate: '45deg' }] },
  backdrop: { flex: 1 },
  menu: { position: 'absolute', borderWidth: RING, borderRadius: 12, overflow: 'hidden' },
  menuContent: { padding: 4 },
  menuRow: { minHeight: 44, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 8, flexDirection: 'row', alignItems: 'center', gap: 8 },
  // A phone's 18pt row keeps the 44 height; at larger text settings it still grows.
  menuRowPhone: { paddingVertical: 8 },
  menuText: { fontSize: 14, fontWeight: '600', flex: 1 },
  check: { fontSize: 17 },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.45 },
});
