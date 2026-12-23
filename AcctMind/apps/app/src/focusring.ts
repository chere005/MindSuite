/**
 * The keyboard's focus ring, on the web.
 *
 * A browser's own ring (`outline: auto`) is drawn over the control's edge, and
 * on a rounded control its curve comes out thinner than its straight edges at
 * any display scale below 200%: the pixelated corner the owner kept finding on
 * Windows (2026-12-22, see ring.ts). So the ring is a solid line two CSS
 * pixels wide:
 *
 *   - over the edge of a square control, where the browser drew it, so a row
 *     that fills a menu or a field that fills a card still shows all of it;
 *   - just outside a rounded one, where its curve is whole;
 *   - over the edge of a menu's row, rounded or not: outside it, the ring would
 *     touch the menu's own outline.
 *
 * In the accent colour, as the suite's other apps draw theirs: the browser's
 * own colour for a solid ring is near black outside macOS and cannot be seen
 * on this page. CSS cannot ask whether a control is rounded, so the control
 * is marked as it takes focus. Zero specificity: a control's own ring still
 * wins.
 */
import { Platform } from 'react-native';
import { T } from './theme';

const ROUND = 'data-focus-round';
const RULE = `:where(:focus-visible){outline:2px solid ${T.accent};outline-offset:-2px}`
  + `:where([${ROUND}]:focus-visible){outline-offset:1px}`
  + ':where([role=menuitem]:focus-visible){outline-offset:-2px}';

if (Platform.OS === 'web' && typeof document !== 'undefined' && !document.getElementById('acctmind-focus')) {
  const style = document.createElement('style');
  style.id = 'acctmind-focus';
  style.textContent = RULE;
  document.head.appendChild(style);
  document.addEventListener('focusin', (event) => {
    const el = event.target;
    if (!(el instanceof HTMLElement)) return;
    const s = getComputedStyle(el);
    const round = [s.borderTopLeftRadius, s.borderTopRightRadius, s.borderBottomRightRadius, s.borderBottomLeftRadius].some((r) => parseFloat(r) > 0);
    el.toggleAttribute(ROUND, round);
  }, true);
}
