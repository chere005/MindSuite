import { Linking } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { openTaskBoard } from '../src/taskBoard';

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  Linking: { openURL: vi.fn() },
}));

const openURL = vi.mocked(Linking.openURL);

afterEach(() => {
  openURL.mockReset();
  vi.unstubAllEnvs();
});

it('opens the existing production board even when the Expo API uses another instance', async () => {
  vi.stubEnv('EXPO_PUBLIC_API_URL', 'https://test.seancheren.com/TaskMind/');
  openURL.mockResolvedValue(undefined);

  await expect(openTaskBoard()).resolves.toBe(true);
  expect(openURL).toHaveBeenCalledExactlyOnceWith('https://seancheren.com/taskmind/');
});

it('reports a browser launch failure and permits another attempt', async () => {
  openURL.mockRejectedValueOnce(new Error('browser unavailable')).mockResolvedValueOnce(undefined);

  await expect(openTaskBoard()).resolves.toBe(false);
  await expect(openTaskBoard()).resolves.toBe(true);
  expect(openURL.mock.calls).toEqual([
    ['https://seancheren.com/taskmind/'],
    ['https://seancheren.com/taskmind/'],
  ]);
});
