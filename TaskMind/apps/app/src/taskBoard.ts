import { nativeAppLocation } from './config';
import { checkCredential, type Credential } from './session';

export type TaskBoardSession = { url: string; cookieName: string; token: string };

/** The site's app gate already accepts this credential at the legacy board's exact path. */
export function taskBoardSession(credential: Credential): TaskBoardSession | null {
  const { origin, prefix, path } = nativeAppLocation();
  if (!origin.startsWith('https://') || credential.origin !== origin || path !== `${prefix}/TaskMind/` || !checkCredential(credential, path)) return null;

  return { url: `${origin}${prefix}/taskmind/`, cookieName: credential.cookie, token: credential.token };
}
