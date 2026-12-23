import React, { forwardRef, useCallback } from 'react';
import { Platform, Pressable, StyleSheet, View, type PressableProps, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { FONT, phoneTextStyle, Text, usePhoneText } from './Typography';
import { cls, data } from './web';
import { T, themed } from './theme';

/**
 * The few primitives every screen draws with. Each takes the DOM hooks the e2e suite reads (`className` → a web class, `data` → data-*,
 * `id`), so a screen stays one tag per thing the DOM app drew. On native those hooks are nothing.
 */
export { FONT };
export const isWeb = Platform.OS === 'web';
/** The outline width of ring.ts as a CSS length, for an outline drawn as a box shadow or an SVG stroke: under two device pixels a curve looks broken. */
export const RING_CSS = isWeb ? 'var(--ring, 1px)' : '1px';

type Hooks = { className?: string | false | null; data?: Record<string, string | number | boolean | null | undefined>; id?: string };

export type BtnProps = Omit<PressableProps, 'style' | 'children'> & Hooks & {
  label?: string;
  /** A function of whether a pointer is over it (web hover; never on a phone) draws the DOM app's :hover rules. */
  style?: StyleProp<ViewStyle> | ((hovered: boolean) => StyleProp<ViewStyle>);
  children?: React.ReactNode | ((hovered: boolean) => React.ReactNode);
  /** aria-pressed, aria-expanded, aria-selected, aria-checked, aria-current, aria-controls, aria-haspopup … */
  aria?: Record<string, string | boolean | undefined>;
  title?: string;
  tabIndex?: number;
};

const SPACE_ROLES = new Set(['switch', 'checkbox', 'tab', 'radio', 'menuitemcheckbox', 'menuitemradio']);

/** A <button> on web (role button), a Pressable on native. */
export const Btn = forwardRef<View, BtnProps>(function Btn({ className, data: d, id, label, style, children, aria, title, tabIndex, role, ...rest }, ref) {
  const disabledAria = aria?.disabled;
  // react-native-web drops `title`: it is set on the element itself.
  const withTitle = useCallback((node: View | null) => {
    if (isWeb && node) {
      const el = node as unknown as HTMLElement;
      if (title) { el.setAttribute('title', title); } else { el.removeAttribute('title'); }
      // react-native-web writes aria-disabled as an empty attribute; a control that says it is unavailable says "true", as the DOM app's did.
      if (disabledAria !== undefined) { el.setAttribute('aria-disabled', String(disabledAria)); } else if (!rest.disabled) { el.removeAttribute('aria-disabled'); }
    }
    if (typeof ref === 'function') { ref(node); } else if (ref) { ref.current = node; }
  }, [ref, title, disabledAria, rest.disabled]);
  // react-native-web presses a control on Space only for role button and menuitem; a switch, checkbox, tab or radio takes Space as a button does.
  const spaced = isWeb && !!role && SPACE_ROLES.has(role) && rest.onPress ? { onKeyDown: (e: any) => {
    (rest as { onKeyDown?: (e: unknown) => void }).onKeyDown?.(e);
    const k = e.nativeEvent?.key;
    if ((k === ' ' || k === 'Spacebar') && !e.defaultPrevented && !e.nativeEvent.repeat && !rest.disabled) { e.preventDefault(); rest.onPress?.(e); }
  } } : {};
  const ariaProps: Record<string, unknown> = {};
  if (aria) { for (const [k, v] of Object.entries(aria)) { if (v !== undefined) { ariaProps[`aria-${k}`] = v; } } }
  return (
    <Pressable
      ref={withTitle}
      role={role ?? 'button'}
      aria-label={label}
      {...ariaProps}
      {...(isWeb ? { id, dataSet: data(d ?? {}), title, tabIndex } as object : { testID: id })}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [cls(className), s.btn, typeof style === 'function' ? style(!!hovered && !rest.disabled) : style, pressed && !isWeb ? s.pressed : null, isWeb && rest.disabled ? s.disabledWeb : null] as any}
      {...rest}
      {...spaced}
    >{typeof children === 'function' ? ((state: object) => (children as (h: boolean) => React.ReactNode)(!!(state as { hovered?: boolean }).hovered)) as never : children}</Pressable>
  );
});

/** Words. `tag` is the web element role (heading levels, paragraph). */
export function Txt({ className, data: d, id, style, children, heading, numberOfLines, role, ...rest }: Hooks & {
  style?: StyleProp<TextStyle>; children?: React.ReactNode; heading?: 1 | 2 | 3; numberOfLines?: number; role?: string; 'aria-hidden'?: boolean; 'aria-live'?: 'polite' | 'assertive' | 'off';
  /** Typography's phone size step. */
  step?: 'keep';
  /** A fixed shape's words follow the text setting only so far. */
  maxFontSizeMultiplier?: number;
}) {
  const roleProps = heading ? { role: 'heading', 'aria-level': heading } : role ? { role } : {};
  return <Text {...roleProps as object} {...(isWeb ? { id, dataSet: data(d ?? {}) } as object : { testID: id })} numberOfLines={numberOfLines} style={[cls(className), s.txt, style, heading ? s.heading : null] as any} {...rest}>{children}</Text>;
}

/** A box. */
export const Box = forwardRef<View, Hooks & React.ComponentProps<typeof View>>(function Box({ className, data: d, id, style, ...rest }, ref) {
  return <View ref={ref} {...(isWeb ? { id, dataSet: data(d ?? {}) } as object : { testID: id })} style={[cls(className), style] as any} {...rest} />;
});

/**
 * Web: puts the keyboard on `find()` a moment later (once the next draw has put it on the page), but only while the focus is still where it
 * was now, or nowhere (the element that had it went away): a field focused, a menu opened or a control reached in that moment keeps it.
 */
export function focusSoon(find: () => HTMLElement | null | undefined) {
  if (!isWeb) { return; }
  const was = document.activeElement;
  setTimeout(() => {
    const now = document.activeElement;
    if (now && now !== was && now !== document.body && document.contains(now)) { return; }
    find()?.focus();
  }, 0);
}

/**
 * Web: whether a draw that follows a save may put the keyboard back: only while nothing else has it. The person may have opened a menu or gone to
 * another field while the server answered, and that keeps the focus. `own` is the form the save came from, which may still hold it.
 */
export function focusFree(own?: Node | null) {
  if (!isWeb) { return true; }
  const now = document.activeElement;
  return !now || now === document.body || !!own?.contains(now);
}

/** A web-only DOM element (a date input, a form) where React Native has none; nothing on native. */
export function Dom({ tag, ...props }: { tag: string; [k: string]: unknown }) {
  const phone = usePhoneText();
  if (!isWeb) { return null; }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { unstable_createElement } = require('react-native-web');
  // A raw element does not pass through Typography: a size written in its style takes the phone size here.
  const sized = phone && props.style ? phoneTextStyle(StyleSheet.flatten(props.style as StyleProp<TextStyle>)) : null;
  return unstable_createElement(tag, sized ? { ...props, style: [props.style, sized] } : props);
}

const s = themed(() => StyleSheet.create({
  btn: Platform.select({ web: { cursor: 'pointer' } as ViewStyle, default: {} }),
  pressed: { opacity: 0.6 },
  // A disabled control still takes its own hits, as a disabled <button> does (react-native-web makes it box-none: a press would fall to what lies under).
  disabledWeb: { pointerEvents: 'auto' } as ViewStyle,
  heading: { fontWeight: '500' },
  txt: { color: T.text, fontFamily: FONT },
}));
