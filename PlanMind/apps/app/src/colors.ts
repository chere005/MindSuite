import { COLOR_HUES, COLOR_KEYS, tint, type ColorKey } from '@planmind/core';
import { T, THEMES, THEMES_LIGHT, applyTheme, currentTheme, type ThemeName } from './theme';

/**
 * A color key's three tints in the open theme, mixed from its hue with the theme's surface and text (core tint): `bg` fills a
 * cell, `fg` is its words, `line` its edge and its circle. A component never names a color of its own: it asks tone(key), and
 * marks the element with dataSet c=<key> on web (e2e reads it). Recomputed when the theme changes (theme.ts generation).
 */
export type Tone = { bg: string; fg: string; line: string };
let cache: { theme: ThemeName; tones: Record<ColorKey, Tone> } | null = null;
export function tone(key: ColorKey | null | undefined): Tone {
  if (!key || !COLOR_KEYS.includes(key)) { return { bg: T.surface2, fg: T.text, line: T.line }; }
  if (!cache || cache.theme !== currentTheme()) {
    const tones = {} as Record<ColorKey, Tone>;
    for (const k of COLOR_KEYS) { tones[k] = tint(COLOR_HUES[k], T.surface, T.text); }
    cache = { theme: currentTheme(), tones };
  }
  return cache.tones[key];
}
export const isLight = () => THEMES_LIGHT.includes(currentTheme());
/** The mark on a done circle, which is filled solid with its owner's ring color. */
export const onLine = () => (isLight() ? T.text : T.bg);

/**
 * Applies a theme (an unknown name is Midnight). On web it also writes the palette as CSS variables on the page (--bg, --surface, ...,
 * --c-<key>-bg|fg|line) as the old DOM app did: the few web-only rules in the page's CSS (selection, scrollbars) read them, and so do the
 * e2e contrast checks. Returns the theme applied.
 */
export function setTheme(value: string): ThemeName {
  const name = Object.hasOwn(THEMES, value) ? value as ThemeName : 'midnight';
  applyTheme(name);
  if (typeof document !== 'undefined') {
    const theme = THEMES[name], style = document.documentElement.style;
    for (const [key, color] of Object.entries(theme)) {
      if (key !== 'label') { style.setProperty('--' + key.replace(/[A-Z0-9]/g, m => '-' + m.toLowerCase()), color); }
    }
    for (const key of COLOR_KEYS) {
      const t = tint(COLOR_HUES[key], theme.surface, theme.text);
      style.setProperty(`--c-${key}-bg`, t.bg); style.setProperty(`--c-${key}-fg`, t.fg); style.setProperty(`--c-${key}-line`, t.line);
    }
    const light = THEMES_LIGHT.includes(name);
    style.colorScheme = light ? 'light' : 'dark';
    document.documentElement.dataset.theme = name;
  }
  return name;
}
