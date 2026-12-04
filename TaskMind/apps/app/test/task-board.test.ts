import { setItemAsync } from 'expo-secure-store';
import { openAuthSessionAsync, WebBrowserResultType } from 'expo-web-browser';
import { Linking } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { forgetCredential } from '../src/session';
import { openTaskBoard, signInToTaskBoard } from '../src/taskBoard';

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  Linking: { openURL: vi.fn() },
}));
vi.mock('expo-crypto', () => ({ getRandomBytes: (length: number) => new Uint8Array(length).fill(1) }));
vi.mock('expo-secure-store', () => ({ setItemAsync: vi.fn(), deleteItemAsync: vi.fn() }));
vi.mock('expo-web-browser', () => ({ openAuthSessionAsync: vi.fn(), WebBrowserResultType: { CANCEL: 'cancel' } }));

const openURL = vi.mocked(Linking.openURL);
const openAuth = vi.mocked(openAuthSessionAsync);
const store = vi.mocked(setItemAsync);
const code = 'a'.repeat(64);
const token = 'b'.repeat(64);

afterEach(async () => {
  await forgetCredential();
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each([
  [undefined, 'https://seancheren.com/taskmind/'],
  ['https://test.seancheren.com/TaskMind/', 'https://test.seancheren.com/taskmind/'],
  ['https://dev.seancheren.com/TaskMind/', 'https://dev.seancheren.com/taskmind/'],
  ['http://127.0.0.1:8872/test/TaskMind/', 'http://127.0.0.1:8872/test/taskmind/'],
])('opens the legacy board for the configured app instance %s', async (appUrl, boardUrl) => {
  vi.stubEnv('EXPO_PUBLIC_API_URL', appUrl);
  openURL.mockResolvedValue(undefined);

  await expect(openTaskBoard()).resolves.toBe(true);
  expect(openURL).toHaveBeenCalledExactlyOnceWith(boardUrl);
});

function approveSignIn() {
  vi.stubEnv('EXPO_PUBLIC_API_URL', 'http://127.0.0.1:8872/test/TaskMind/');
  openAuth.mockImplementation(async (url, redirect) => {
    const request = new URL(url);
    expect(`${request.origin}${request.pathname}`).toBe('http://127.0.0.1:8872/test/account/app/');
    expect(request.searchParams.get('app')).toBe('taskmind');
    expect(request.searchParams.get('code_challenge_method')).toBe('S256');
    expect(redirect).toBe('com.seancheren.taskmind:/signin');
    return { type: 'success', url: `${redirect}?code=${code}&state=${request.searchParams.get('state')}` };
  });
  const fetch = vi.fn().mockResolvedValue({
    ok: true, status: 200,
    json: async () => ({ ok: true, app: 'taskmind', path: '/test/TaskMind/', cookie: 'MSSESS_TEST_APP_taskmind', token }),
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

it('uses the system sign-in before opening the existing board without a credential in its URL', async () => {
  const fetch = approveSignIn();
  openURL.mockResolvedValue(undefined);

  await expect(signInToTaskBoard()).resolves.toEqual({ kind: 'ok', opened: true });
  expect(openAuth).toHaveBeenCalledWith(expect.any(String), 'com.seancheren.taskmind:/signin', { preferEphemeralSession: false });
  expect(fetch).toHaveBeenCalledExactlyOnceWith('http://127.0.0.1:8872/test/account/app/session.php', expect.objectContaining({ credentials: 'omit' }));
  expect(store).toHaveBeenCalledExactlyOnceWith('taskmind.credential', JSON.stringify({ cookie: 'MSSESS_TEST_APP_taskmind', token, path: '/test/TaskMind/' }));
  expect(openURL).toHaveBeenCalledExactlyOnceWith('http://127.0.0.1:8872/test/taskmind/');
});

it('does not redeem or open the board when the system sign-in is canceled', async () => {
  vi.stubEnv('EXPO_PUBLIC_API_URL', 'http://127.0.0.1:8872/TaskMind/');
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  openAuth.mockResolvedValue({ type: WebBrowserResultType.CANCEL });

  await expect(signInToTaskBoard()).resolves.toEqual({ kind: 'cancel' });
  expect(fetch).not.toHaveBeenCalled();
  expect(openURL).not.toHaveBeenCalled();
});

it('can retry a rejected browser handoff without another sign-in', async () => {
  approveSignIn();
  openURL.mockRejectedValueOnce(new Error('browser unavailable')).mockResolvedValueOnce(undefined);

  await expect(signInToTaskBoard()).resolves.toEqual({ kind: 'ok', opened: false });
  await expect(openTaskBoard()).resolves.toBe(true);
  expect(openAuth).toHaveBeenCalledTimes(1);
  expect(openURL.mock.calls).toEqual([
    ['http://127.0.0.1:8872/test/taskmind/'],
    ['http://127.0.0.1:8872/test/taskmind/'],
  ]);
});
