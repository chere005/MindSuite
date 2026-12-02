import { describe, expect, test } from 'vitest';
import * as core from '../src/index';
import { ACCOUNT_NAME, SESSION_ENDED, SIGN_IN, SIGN_IN_AGAIN, SIGN_OUT } from '../src/signin';

describe('the suite sign-in words', () => {
  test('one vocabulary: Sign in / Sign out, one ended-session line, the MindSuite account', () => {
    expect([SIGN_IN, SIGN_OUT, SIGN_IN_AGAIN, SESSION_ENDED, ACCOUNT_NAME])
      .toEqual(['Sign in', 'Sign out', 'Sign in again', 'Your session has ended.', 'MindSuite account']);
  });
  test('no word says log in or log out', () => {
    for (const w of [SIGN_IN, SIGN_OUT, SIGN_IN_AGAIN, SESSION_ENDED]) expect(w).not.toMatch(/log ?(in|out)/i);
  });
  test('the package index carries them', () => {
    expect(core.SIGN_OUT).toBe(SIGN_OUT);
    expect(core.SESSION_ENDED).toBe(SESSION_ENDED);
  });
});
