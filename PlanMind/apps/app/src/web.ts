import { Platform } from 'react-native';

/**
 * The web build's DOM hooks. PlanMind's Playwright suite (e2e/) finds the page by the same ids, class names, roles and data-*
 * attributes the old DOM app drew, so the React Native components carry them: on web a class name rides in the style array as a
 * react-native-web `$$css` style (it becomes the element's class), `dataSet` becomes data-* attributes and `id` the element id.
 * On native both are nothing. Class names are hooks for tests and for the few web-only rules in web.css, never the look:
 * the look is the StyleSheet beside each component, the same on every platform.
 *
 *   <View style={[cls('day-ev', editing && 'day-editing'), s.ev]} dataSet={{ id: e.id, c: color }} />
 */
const web = Platform.OS === 'web';
type Falsy = false | null | undefined | 0 | '';
export type Cls = { $$css: true; [name: string]: string | true } | undefined;
export function cls(...names: Array<string | Falsy>): any {
  if (!web) { return undefined; }
  const out: { [k: string]: string | true } = { $$css: true };
  let any = false;
  // One key per class: react-native-web's styleq joins the values of every $$css object, and a later object's same key overrides.
  for (const n of names) { if (n) { for (const one of n.split(' ')) { if (one) { out['pm:' + one] = one; any = true; } } } }
  return any ? out : undefined;
}
/** data-* attributes (web only): values are strings, and a null/undefined/false one is left out. */
export function data(values: Record<string, string | number | boolean | null | undefined>): Record<string, string> | undefined {
  if (!web) { return undefined; }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(values)) { if (v !== null && v !== undefined && v !== false) { out[k] = v === true ? '' : String(v); } }
  return out;
}
/** Whether a field's submit came from Enter being held down (a repeat of the press, not a new one). */
export const heldKey = (e: { nativeEvent: object }): boolean => !!(e.nativeEvent as Partial<KeyboardEvent>).repeat;
export const isWebPlatform = web;
