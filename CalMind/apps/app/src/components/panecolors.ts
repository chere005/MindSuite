/**
 * The Calendar's right pane is a column of cards on a recessed well, and the
 * edges between them have to read at a glance in every theme. The theme's own
 * tokens are too close together for that (surface and bg differ by 7% in
 * Midnight; line sits 1.3:1 off surface), so the pane derives its own four
 * greys from the live palette:
 *
 *   pane   the well: darker than the page in a dark theme, a shade down from
 *          it in a light one
 *   card   the surface of a card: lifted off the well
 *   edge   a card's border: 2:1 or better against both well and card
 *   rule   the thinner line under a card's header
 *
 * Derived, not hard-coded, so the four themes (and any added later) get the
 * same relationships. e2e/panecards.spec.ts reads the colours the page really
 * paints and holds the contrast ratios, in a dark and a light theme.
 */
import { T } from '../theme';

type Rgb = [number, number, number];

const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const hex = (c: Rgb) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

/** `a` moved `t` of the way to `b`. */
export function mixHex(a: string, b: string, t: number): string {
  const x = rgb(a);
  const y = rgb(b);
  return hex(x.map((v, i) => v + (y[i]! - v) * t) as Rgb);
}

/** WCAG relative luminance. */
export function luminance(color: string): number {
  const [r, g, b] = rgb(color).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio, 1 to 21. */
export function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

export type PaneColors = { pane: string; card: string; head: string; edge: string; rule: string };

export function paneColors(t: Pick<typeof T, 'bg' | 'surface' | 'text'> = T): PaneColors {
  const dark = luminance(t.bg) < 0.4;
  const pane = dark ? mixHex(t.bg, '#000000', 0.55) : mixHex(t.bg, t.text, 0.16);
  const card = dark ? t.surface : mixHex(t.bg, '#ffffff', 0.5);
  return {
    pane,
    card,
    head: mixHex(card, t.text, dark ? 0.05 : 0.04),
    edge: mixHex(card, t.text, dark ? 0.3 : 0.55),
    rule: mixHex(card, t.text, dark ? 0.16 : 0.22),
  };
}
