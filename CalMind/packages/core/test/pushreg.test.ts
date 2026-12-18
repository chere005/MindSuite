/**
 * When the phone (re)registers its APNs token with the server (src/pushreg.ts), so a change made elsewhere wakes it.
 */
import { describe, it, expect } from 'vitest';
import { PUSH_REREGISTER_MS, pushRegistrationDue, type PushRegistration } from '../src/pushreg';

const tok = 'a'.repeat(64);
const cur = { user: 'alex', server: 'https://example.test/calmind/api/index.php', token: tok, env: 'sandbox' as const };

describe('push registration', () => {
  it('registers when nothing was, or when the account, server, token or environment changed', () => {
    expect(pushRegistrationDue(null, cur, 0)).toBe(true);
    const last: PushRegistration = { ...cur, at: 1_000 };
    expect(pushRegistrationDue(last, cur, 2_000)).toBe(false);
    expect(pushRegistrationDue(last, { ...cur, user: 'other' }, 2_000)).toBe(true);
    expect(pushRegistrationDue(last, { ...cur, server: 'https://elsewhere.test/api' }, 2_000)).toBe(true);
    expect(pushRegistrationDue(last, { ...cur, token: 'b'.repeat(64) }, 2_000)).toBe(true);
    expect(pushRegistrationDue(last, { ...cur, env: 'production' }, 2_000)).toBe(true);
  });

  it('re-registers daily, so the server keeps the device (it drops one silent for 60 days)', () => {
    const last: PushRegistration = { ...cur, at: 0 };
    expect(pushRegistrationDue(last, cur, PUSH_REREGISTER_MS - 1)).toBe(false);
    expect(pushRegistrationDue(last, cur, PUSH_REREGISTER_MS)).toBe(true);
    expect(PUSH_REREGISTER_MS).toBeLessThan(60 * 86_400_000);
  });

  it('a stored record that does not read is treated as none', () => {
    expect(pushRegistrationDue({ junk: true } as unknown as PushRegistration, cur, 0)).toBe(true);
  });
});
