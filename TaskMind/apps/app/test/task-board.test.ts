import { setItemAsync } from 'expo-secure-store';
import { openAuthSessionAsync, WebBrowserResultType } from 'expo-web-browser';
import { afterEach, expect, it, vi } from 'vitest';
import { forgetCredential, loadCredential, signInNative } from '../src/session';
import { boardAtLaunch, taskBoardSession } from '../src/taskBoard';

vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('expo-crypto', () => ({ getRandomBytes: (length: number) => new Uint8Array(length).fill(1) }));
vi.mock('expo-secure-store', () => {
  let saved: string | null = null;
  return {
    getItemAsync: async () => saved,
    setItemAsync: async (_key: string, value: string) => { saved = value; },
    deleteItemAsync: async () => { saved = null; },
  };
});
vi.mock('expo-web-browser', () => ({ openAuthSessionAsync: vi.fn(), WebBrowserResultType: { CANCEL: 'cancel' } }));

const openAuth = vi.mocked(openAuthSessionAsync);
const code = 'a'.repeat(64);
const token = 'b'.repeat(64);
const cookie = 'MSSESS_TEST_APP_taskmind';

afterEach(async () => {
  await forgetCredential();
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each([
  [undefined, '/TaskMind/', 'https://seancheren.com/taskmind/'],
  ['https://test.seancheren.com/TaskMind/', '/TaskMind/', 'https://test.seancheren.com/taskmind/'],
  ['https://dev.seancheren.com/TaskMind/', '/TaskMind/', 'https://dev.seancheren.com/taskmind/'],
  ['https://test.example.test:8872/test/TaskMind/', '/test/TaskMind/', 'https://test.example.test:8872/test/taskmind/'],
])('maps the configured credential scope to its existing board without adding a URL secret (%s)', (appUrl, path, url) => {
  vi.stubEnv('EXPO_PUBLIC_API_URL', appUrl);
  expect(taskBoardSession({ cookie, token, path, origin: new URL(url).origin })).toEqual({ url, cookieName: cookie, token });
});

it('refuses a plaintext or unsupported board instance', () => {
  vi.stubEnv('EXPO_PUBLIC_API_URL', 'http://127.0.0.1:8872/TaskMind/');
  expect(taskBoardSession({ cookie, token, path: '/TaskMind/', origin: 'http://127.0.0.1:8872' })).toBeNull();
  vi.stubEnv('EXPO_PUBLIC_API_URL', 'https://test.example.test/other/TaskMind/');
  expect(taskBoardSession({ cookie, token, path: '/other/TaskMind/', origin: 'https://test.example.test' })).toBeNull();
});

it('refuses an app, path, origin or token from a different credential', () => {
  const origin = 'https://test.example.test';
  const credential = { cookie, token, origin, path: '/test/TaskMind/' };
  vi.stubEnv('EXPO_PUBLIC_API_URL', `${origin}/test/TaskMind/`);
  expect(taskBoardSession({ ...credential, path: '/TaskMind/' })).toBeNull();
  expect(taskBoardSession({ ...credential, cookie: 'MSSESS_TEST_APP_planmind' })).toBeNull();
  expect(taskBoardSession({ ...credential, token: '' })).toBeNull();
  expect(taskBoardSession({ ...credential, origin: 'https://seancheren.com' })).toBeNull();
});

it('keeps a pre-upgrade credential only on its original official instance', async () => {
  const path = '/TaskMind/';
  const origin = 'https://test.seancheren.com';
  await setItemAsync('taskmind.credential', JSON.stringify({ cookie, token, path }));
  vi.stubEnv('EXPO_PUBLIC_API_URL', `${origin}${path}`);
  await expect(loadCredential()).resolves.toEqual({ cookie, token, path, origin });
  vi.stubEnv('EXPO_PUBLIC_API_URL', `https://seancheren.com${path}`);
  await expect(loadCredential()).resolves.toBeNull();
});

it('reuses the successful system-browser PKCE session when opening the legacy native board', async () => {
  const origin = 'https://localhost:9443';
  vi.stubEnv('EXPO_PUBLIC_API_URL', `${origin}/test/TaskMind/`);
  openAuth.mockImplementation(async (url, redirect) => {
    const request = new URL(url);
    expect(`${request.origin}${request.pathname}`).toBe(`${origin}/test/account/app/`);
    expect(request.searchParams.get('app')).toBe('taskmind');
    expect(request.searchParams.get('code_challenge_method')).toBe('S256');
    return { type: 'success', url: `${redirect}?code=${code}&state=${request.searchParams.get('state')}` };
  });
  const fetch = vi.fn().mockResolvedValue({
    ok: true, status: 200,
    json: async () => ({ ok: true, app: 'taskmind', path: '/test/TaskMind/', cookie, token }),
  });
  vi.stubGlobal('fetch', fetch);

  await expect(signInNative()).resolves.toEqual({ kind: 'ok' });
  expect(openAuth).toHaveBeenCalledExactlyOnceWith(expect.any(String), 'com.seancheren.taskmind:/signin', { preferEphemeralSession: false });
  expect(fetch).toHaveBeenCalledExactlyOnceWith(`${origin}/test/account/app/session.php`, expect.objectContaining({ credentials: 'omit' }));
  const credential = await loadCredential();
  expect(credential && taskBoardSession(credential)).toEqual({ url: `${origin}/test/taskmind/`, cookieName: cookie, token });
  vi.stubEnv('EXPO_PUBLIC_API_URL', 'https://test.example.test/test/TaskMind/');
  await expect(loadCredential()).resolves.toBeNull();
});

it('does not redeem or provision a board session when the system sign-in is canceled', async () => {
  vi.stubEnv('EXPO_PUBLIC_API_URL', 'https://test.example.test/TaskMind/');
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  openAuth.mockResolvedValue({ type: WebBrowserResultType.CANCEL });

  await expect(signInNative()).resolves.toEqual({ kind: 'cancel' });
  expect(fetch).not.toHaveBeenCalled();
  await expect(loadCredential()).resolves.toBeNull();
});

it('opens the board at launch when a usable credential is saved, and waits for sign-in when none is', async () => {
  const origin = 'https://test.seancheren.com';
  vi.stubEnv('EXPO_PUBLIC_API_URL', `${origin}/TaskMind/`);
  await expect(boardAtLaunch()).resolves.toEqual({ credential: null, board: null });
  await setItemAsync('taskmind.credential', JSON.stringify({ cookie, token, path: '/TaskMind/', origin }));
  await expect(boardAtLaunch()).resolves.toEqual({
    credential: { cookie, token, path: '/TaskMind/', origin },
    board: { url: `${origin}/taskmind/`, cookieName: cookie, token },
  });
});
