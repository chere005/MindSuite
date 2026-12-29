import { randomUUID } from 'expo-crypto';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('expo-crypto', () => ({
  randomUUID: vi.fn(() => '00000000-0000-4000-8000-000000000000'),
}));
vi.mock('react-native', async (importOriginal) => {
  const { Platform, ...rest } = await importOriginal<typeof import('react-native')>();
  return { ...rest, Platform: { ...Platform, OS: 'android' }, StyleSheet: { create: <T,>(styles: T) => styles } };
});
vi.mock('../src/icons', () => ({ Icon: () => null }));
vi.mock('../src/components/CheckMark', () => ({ CheckMark: () => null }));
vi.mock('../src/shell/Shell', () => ({ shellStyles: {} }));

afterEach(() => vi.unstubAllGlobals());

it('initializes the Day to-do draft without a browser crypto global', async () => {
  vi.stubGlobal('crypto', undefined);

  const { unsentAdd } = await import('../src/panels/day/edits');
  await import('../src/panels/day/TodoSection');

  expect(unsentAdd()).toBe(false);
  expect(randomUUID).toHaveBeenCalledOnce();
});
