import React, { createContext, forwardRef, useContext, type ReactNode } from 'react';
import {
  Platform, StyleSheet, Text as NativeText, TextInput as NativeInput, useWindowDimensions, type TextProps as NativeTextProps,
  type TextInputProps as NativeInputProps, type TextStyle,
} from 'react-native';

if (typeof __DEV__ !== 'undefined' && __DEV__ && Platform.OS === 'web' && typeof document !== 'undefined') {
  const href = '/__suite_fonts/suite.css';
  if (!document.querySelector(`link[href="${href}"]`)) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    document.head.appendChild(link);
  }
}

// Keep the platform components, scaling, refs and nested rich-text inheritance.
export const FONT = Platform.OS === 'web' ? '"Source Sans 3", sans-serif' : 'Source Sans 3';
const family = { fontFamily: FONT };
/** A phone's larger text widens a field's own minimum; it must still give way in a row, so what stands beside it stays whole. */
const yields = StyleSheet.create({ field: { minWidth: 0 } }).field;

/*
 * A phone's sized styles are registered, one for each set of values: a fresh object on every render would be written into the
 * page as an inline style. The sizes are still the unscaled ones, so the text size setting acts on them as on any other.
 */
const sheet = new Map<string, TextStyle>();
function registered(values: TextStyle): TextStyle {
  const key = JSON.stringify(values);
  let style = sheet.get(key);
  if (!style) sheet.set(key, style = StyleSheet.create({ sized: values }).sized);
  return style;
}

/*
 * Text sizes on a phone layout (the owner, 2026-12-23): the sizes screens were written with are wide-layout sizes, and on a
 * phone every explicit fontSize is mapped to one of the steps below, its lineHeight growing by the same ratio. A wide layout is
 * left exactly as written. An element whose role needs another step says so where it is used, with `step`.
 */
export const PHONE_STEPS = { title: 28, heading: 20, body: 18, small: 15, min: 13 } as const;
/** 'keep' leaves a size as written on a phone too: an icon drawn as text, or a size a person chose. */
export type TextStep = keyof typeof PHONE_STEPS | 'keep';

/** The phone size for a size written for a wide layout. Headings from 18 to 22 all become one size; nothing else shrinks. */
export function phoneSize(size: number): number {
  if (size < 12) return PHONE_STEPS.min;
  if (size < 15) return PHONE_STEPS.small;
  if (size < 18) return PHONE_STEPS.body;
  if (size < 23) return PHONE_STEPS.heading;
  return Math.max(size, PHONE_STEPS.title);
}

/** The size an input gets: what is typed reads as body text, never as a hint. */
export function phoneInputSize(size = 14): number {
  return size >= 14 && size < 18 ? PHONE_STEPS.body : phoneSize(size);
}

/*
 * The phone's larger sizes are a gain for text near its usual setting. The device's text setting multiplies them again, so
 * past 1.2 the gain is given back as the setting grows: text is drawn at max(mapped * 1.2, written * scale), which is never
 * under the wide layout's size at that setting, never over the phone size at 1.2 unless the wide one already is, and never
 * gets smaller as the setting grows. Up to 1.2 nothing is changed.
 */
const GAIN_UP_TO = 1.2;
/** The least line for a size, as a part of it, where a size is brought down: iOS cuts the letters' tops under it. */
const LEAST_LINE = 1.26;

/**
 * The size to hand React Native, which multiplies it by the text setting `scale` (no further than the element's `most`,
 * its maxFontSizeMultiplier, when it has one). `mapped` is the phone's size and `written` the one it was mapped from.
 */
export function fittedSize(mapped: number, written: number, scale: number, most?: number | null): number {
  const applied = most && most >= 1 ? Math.min(scale, most) : scale;
  if (applied <= GAIN_UP_TO || mapped <= written) return mapped;
  return Math.round(Math.max(mapped * GAIN_UP_TO, written * applied) / applied * 1000) / 1000;
}

/** What a phone layout changes in a text style: nothing, or its fontSize (with the lineHeight that goes with it). */
export function phoneTextStyle(style: TextStyle | undefined, step?: TextStep, input = false, scale = 1, most?: number | null): TextStyle | null {
  if (step === 'keep') return null;
  // Small all-capital headings lose their capitals and spacing: at a phone's sizes the words are read, not shouted.
  const plain: TextStyle | null = style?.textTransform === 'uppercase' ? { textTransform: 'none', letterSpacing: 0 } : null;
  const written = style?.fontSize;
  // A Text with no size of its own inherits the one around it, as before; an input has none to inherit.
  if (written === undefined && !step && !input) return plain && registered(plain);
  const mapped = step ? PHONE_STEPS[step] : input ? phoneInputSize(written) : phoneSize(written!);
  const base = written ?? 14;
  const size = fittedSize(mapped, base, scale, most);
  const line = style?.lineHeight;
  // Brought all the way down to the written size, a written line may still be too short for its letters.
  if (size === written && (size === mapped || line === undefined)) return plain && registered(plain);
  if (line === undefined) return registered({ ...plain, fontSize: size });
  const height = Math.round(line * size / base);
  return registered({ ...plain, fontSize: size, lineHeight: size < mapped ? Math.max(height, Math.ceil(size * LEAST_LINE)) : height });
}

const Phone = createContext(false);
/** The device's text setting, read once where the layout is decided and handed down, so a change redraws every Text. */
const Scale = createContext(1);

function PhoneProvider({ value, children }: { value: boolean; children: ReactNode }) {
  const scale = useWindowDimensions().fontScale || 1;
  return <Phone.Provider value={value}><Scale.Provider value={value ? scale : 1}>{children}</Scale.Provider></Phone.Provider>;
}

/** True on a phone layout. Each app provides the decision its own layout makes; without one the sizes are as written. */
export const PhoneText = { Provider: PhoneProvider };
export const usePhoneText = () => useContext(Phone);
/** The text setting on a phone layout; 1 on a wide one, which keeps its sizes. */
export const useTextScale = () => useContext(Scale);
/** For a size used outside a style, as in text measured in code: the size to write for a written one, as Text would. */
export function useTextSize(): (size: number, step?: TextStep, most?: number) => number {
  const phone = useContext(Phone);
  const scale = useContext(Scale);
  return (size, step, most) => !phone || step === 'keep' ? size : fittedSize(step ? PHONE_STEPS[step] : phoneSize(size), size, scale, most);
}

export type Text = React.ElementRef<typeof NativeText>;
export type TextInput = React.ElementRef<typeof NativeInput>;
export type TextProps = NativeTextProps & { step?: TextStep };
export type TextInputProps = NativeInputProps & { step?: TextStep };

export const Text = forwardRef<Text, TextProps>(function Text({ style, step, ...props }, ref) {
  const phone = useContext(Phone);
  const scale = useContext(Scale);
  const sized = phone ? phoneTextStyle(StyleSheet.flatten(style), step, false, props.allowFontScaling === false ? 1 : scale, props.maxFontSizeMultiplier) : null;
  return <NativeText {...props} ref={ref} style={sized ? [family, style, sized] : [family, style]} />;
});

export const TextInput = forwardRef<TextInput, TextInputProps>(function TextInput({ style, step, ...props }, ref) {
  const phone = useContext(Phone);
  const scale = useContext(Scale);
  const sized = phone ? phoneTextStyle(StyleSheet.flatten(style), step, true, props.allowFontScaling === false ? 1 : scale, props.maxFontSizeMultiplier) : null;
  return <NativeInput {...props} ref={ref} style={sized ? [family, yields, style, sized] : [family, style]} />;
});
