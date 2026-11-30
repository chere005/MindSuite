import { expect, test, vi } from 'vitest';

// The hook rendered without a renderer: React's hooks stood in by a one-component harness, the WebView by a marker.
const hooks = vi.hoisted(() => {
  const state: unknown[] = [];
  const refs: { current: unknown }[] = [];
  let si = 0; let ri = 0;
  return {
    state, refs,
    reset: () => { si = 0; ri = 0; },
    useState: <T,>(init: T) => {
      const i = si++;
      if (!(i in state)) state[i] = init;
      return [state[i] as T, (v: T) => { state[i] = v; }] as const;
    },
    useRef: <T,>(init: T) => { const i = ri++; refs[i] ??= { current: init }; return refs[i] as { current: T }; },
  };
});
vi.mock('react', async (orig) => ({ ...(await orig<object>()), useState: hooks.useState, useRef: hooks.useRef, useEffect: () => {} }));
vi.mock('react-native', () => ({ View: 'View', StyleSheet: { create: <T,>(x: T) => x } }));
vi.mock('react-native-webview', () => ({ WebView: 'WebView' }));

test('the mounted WebView carries the whitelist that keeps Linking out, and the http(s)-only callback', async () => {
  const { usePageReader } = await import('../src/components/PageReader');
  const render = () => { hooks.reset(); return usePageReader(); };
  const first = render();
  expect(first.element).toBeNull();
  void first.reader!('https://example.com/r').catch(() => {});
  const { element } = render();
  type Node = { type: unknown; props: Record<string, unknown> & { children?: Node } };
  const web = (element as Node).props.children as Node;
  expect(web.type).toBe('WebView');
  expect(web.props.originWhitelist).toEqual(['*']);
  const may = web.props.onShouldStartLoadWithRequest as (r: { url: string }) => boolean;
  expect(may({ url: 'tel:1' })).toBe(false);
  expect(may({ url: 'itms-apps://x' })).toBe(false);
  expect(may({ url: 'https://example.com/next' })).toBe(true);
  expect(web.props).toMatchObject({ incognito: true, setSupportMultipleWindows: false, source: { uri: 'https://example.com/r' } });
});
