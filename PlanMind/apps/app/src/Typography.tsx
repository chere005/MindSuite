import React, { forwardRef } from 'react';
import { Platform, Text as NativeText, TextInput as NativeInput, type TextProps, type TextInputProps } from 'react-native';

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

export type Text = React.ElementRef<typeof NativeText>;
export type TextInput = React.ElementRef<typeof NativeInput>;

export const Text = forwardRef<Text, TextProps>(function Text({ style, ...props }, ref) {
  return <NativeText {...props} ref={ref} style={[family, style]} />;
});

export const TextInput = forwardRef<TextInput, TextInputProps>(function TextInput({ style, ...props }, ref) {
  return <NativeInput {...props} ref={ref} style={[family, style]} />;
});
