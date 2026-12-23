import React, { useLayoutEffect, useRef } from 'react';
import { StyleSheet, View, type LayoutChangeEvent, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { phoneTextStyle, Text, usePhoneText } from '../../Typography';
import { isWeb } from '../../ui';
import { cls, data } from '../../web';

/**
 * The schedule's small platform seams. `Tag` draws a web element of a given tag where the e2e suite asks for one (a `span` hour label,
 * an `i` grip) with React Native styles; on native it is a View, or a Text for words. `useRect` gives an element's box in window
 * coordinates synchronously while a drag runs: on web from the element itself (the same frame as a pointer's clientX/Y), on native from
 * the last measureInWindow (taken on every layout and again when a drag starts).
 */
type Hooks = { className?: string | false | null; data?: Record<string, string | number | boolean | null | undefined> };
export function Tag({ tag, text, className, data: d, style, children, ...rest }: Hooks & { tag: string; text?: boolean; style?: StyleProp<ViewStyle | TextStyle>; children?: React.ReactNode; [k: string]: unknown }) {
  const phone = usePhoneText();
  if (isWeb) {
    // A raw element does not pass through Typography: its words take the phone size here.
    const sized = phone && text ? phoneTextStyle(StyleSheet.flatten(style as StyleProp<TextStyle>)) : null;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { unstable_createElement } = require('react-native-web');
    return unstable_createElement(tag, { ...rest, dataSet: data(d ?? {}), style: [cls(className), style, sized], children });
  }
  return text ? <Text style={style as StyleProp<TextStyle>} {...rest}>{children}</Text> : <View style={style as StyleProp<ViewStyle>} {...rest}>{children}</View>;
}

export type Rect = { left: number; top: number; width: number; height: number; right: number; bottom: number };
const rect = (left: number, top: number, width: number, height: number): Rect => ({ left, top, width, height, right: left + width, bottom: top + height });

/** The DOM node behind a React Native ref on web (null on native). */
export const nodeOf = (ref: React.RefObject<unknown>): HTMLElement | null => isWeb ? (ref.current as HTMLElement | null) : null;

export function useRect<T = View>() {
  const ref = useRef<T>(null);
  const last = useRef<Rect | null>(null);
  const measure = () => {
    const node = ref.current as unknown as View | null;
    node?.measureInWindow?.((x, y, w, h) => { last.current = rect(x, y, w, h); });
  };
  return {
    ref,
    onLayout: (_e?: LayoutChangeEvent) => { if (!isWeb) { measure(); } },
    /** The box now (web), or as last measured (native). */
    get(): Rect | null {
      if (isWeb) {
        const el = ref.current as unknown as HTMLElement | null;
        if (!el?.getBoundingClientRect) { return null; }
        const b = el.getBoundingClientRect();
        return rect(b.left, b.top, b.width, b.height);
      }
      return last.current;
    },
    refresh: measure,
  };
}

/** Sets a CSS custom property on a web element (the e2e suite reads --lines and --shift from the element's own style), nothing on native. */
export function cssVar(ref: React.RefObject<unknown>, name: string, value: string | null) {
  const el = nodeOf(ref);
  if (!el?.style) { return; }
  if (value === null) { el.style.removeProperty(name); } else if (el.style.getPropertyValue(name) !== value) { el.style.setProperty(name, value); }
}

/** Keeps CSS custom properties and attributes (title, which React Native Web does not forward) on a web element in line after every draw. */
export function useDomBits(ref: React.RefObject<unknown>, vars: Record<string, string | null>, attrs: Record<string, string | null> = {}) {
  useLayoutEffect(() => {
    const el = nodeOf(ref);
    if (!el?.style) { return; }
    for (const [name, value] of Object.entries(vars)) { cssVar(ref, name, value); }
    for (const [name, value] of Object.entries(attrs)) { if (value === null) { el.removeAttribute(name); } else if (el.getAttribute(name) !== value) { el.setAttribute(name, value); } }
  });
}
