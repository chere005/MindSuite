/**
 * The phone's APNs registration with the server (server/lib/push.php push_register): the token iOS gave this app
 * install, which the server uses to wake it with a background push when another device changes the account's store, so
 * the home-screen widget and the watch follow a change made in MindSuite within seconds, not at iOS's refresh whim.
 *
 * Registered again when anything that identifies it changed (account, server, token, APNs environment) and daily, so
 * the server never ages out a device still in use.
 */
export type PushEnv = 'sandbox' | 'production';

export type PushIdentity = { user: string; server: string; token: string; env: PushEnv };
export type PushRegistration = PushIdentity & { at: number };

export const PUSH_REREGISTER_MS = 86_400_000;

export function pushRegistrationDue(last: PushRegistration | null, cur: PushIdentity, now: number): boolean {
  if (!last || typeof last.at !== 'number') return true;
  if (last.user !== cur.user || last.server !== cur.server || last.token !== cur.token || last.env !== cur.env) return true;
  return now - last.at >= PUSH_REREGISTER_MS;
}
