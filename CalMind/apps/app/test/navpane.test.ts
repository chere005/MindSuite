/** What the sidebar's navigator remembers on this device (components/navpane.ts). */
import { expect, it, vi } from 'vitest';

const subscribed: unknown[] = [];
vi.mock('react', () => ({ useSyncExternalStore: (subscribe: (f: () => void) => () => void, read: () => unknown) => { subscribed.push(subscribe); return read(); } }));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: { getItem: async () => null, setItem: async () => {} } }));

const { useKeptIds } = await import('../src/components/navpane');

it('a set keeps one subscription through every render, and each set has its own', () => {
  useKeptIds('a');
  useKeptIds('b');
  useKeptIds('a');
  const [a, b, again] = subscribed;
  expect(again).toBe(a);
  expect(b).not.toBe(a);
});
