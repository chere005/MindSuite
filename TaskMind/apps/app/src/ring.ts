/**
 * The width of every outline in the app.
 *
 * An outline under two device pixels wide draws its straight edges on whole
 * pixels at full strength and its curves spread over neighbours at part
 * strength, so a rounded corner looks thinner than the rest and stair-stepped.
 * One CSS pixel is two device pixels or more on a phone or a Retina screen,
 * and exactly one on Windows at 100% to 175% scale, which is where the owner
 * kept finding pixelated corners (2026-12-22).
 *
 * So on the web the width is a CSS variable: 1px from 200% scale up, 2px below
 * it. It follows the screen, the browser's zoom and a window dragged to another
 * monitor with no code running. Native screens are all 2x or more.
 *
 * Use RING for the border of anything with a border radius, in every state: a
 * selected state changes the colour, never the width, so nothing moves.
 * The app's round check (roundcorners.round.ts) measures the result at every
 * display scale (AgentSuite rounded.md).
 *
 * Pad an outlined box with ringPad(n), so it keeps one size at every scale.
 * Code that adds up heights by hand takes useRingPx(), never a literal 1.
 */
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

const THIN = '(max-resolution:1.99dppx)';
const RULE = `:root{--ring:1px}@media ${THIN}{:root{--ring:2px}}`;

if (Platform.OS === 'web' && typeof document !== 'undefined' && !document.getElementById('mind-ring')) {
  const style = document.createElement('style');
  style.id = 'mind-ring';
  style.textContent = RULE;
  document.head.appendChild(style);
}

/** React Native's types want a number; on the web the style sheet takes the variable as it is. */
export const RING = (Platform.OS === 'web' ? 'var(--ring, 1px)' : 1) as number;

/** Padding beside a RING border, less what the border takes beyond 1px: the box is the size a 1px border made it. */
export const ringPad = (n: number) => (Platform.OS === 'web' ? `calc(${n + 1}px - var(--ring, 1px))` : n) as number;

const query = () => (Platform.OS === 'web' && typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(THIN) : null);

/** RING as a number of layout pixels, kept current when the window moves to another screen or is zoomed. */
export function useRingPx(): number {
  const [px, setPx] = useState(() => (query()?.matches ? 2 : 1));
  useEffect(() => {
    const q = query();
    if (!q) return;
    const read = () => setPx(q.matches ? 2 : 1);
    read();
    q.addEventListener?.('change', read);
    return () => q.removeEventListener?.('change', read);
  }, []);
  return px;
}
