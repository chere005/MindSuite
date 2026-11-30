import { expect, test, vi } from 'vitest';

// The web hook rendered without a renderer: useMemo runs its factory, useEffect hands back its clean-up (the unmount).
const hooks = vi.hoisted(() => ({ cleanups: [] as (() => void)[] }));
vi.mock('react', async (orig) => ({
  ...(await orig<object>()),
  useMemo: <T,>(f: () => T) => f(),
  useEffect: (f: () => void | (() => void)) => { const c = f(); if (typeof c === 'function') hooks.cleanups.push(c); },
}));

test('leaving the recipe editor on desktop cancels the read through the bridge', async () => {
  let cancels = 0;
  (globalThis as { mindsuiteDesktop?: unknown }).mindsuiteDesktop = {
    readPage: () => new Promise(() => {}),
    cancelRead: async () => { cancels++; },
  };
  try {
    const { usePageReader } = await import('../src/components/PageReader.web');
    const { reader, element } = usePageReader();
    expect(element).toBeNull();
    void reader!('https://example.com/r');
    expect(hooks.cleanups).toHaveLength(1);
    hooks.cleanups[0]();
    expect(cancels).toBe(1);
  } finally {
    delete (globalThis as { mindsuiteDesktop?: unknown }).mindsuiteDesktop;
  }
});
