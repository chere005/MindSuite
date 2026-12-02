import { SESSION_ENDED, SIGN_IN, SIGN_IN_AGAIN, SIGN_OUT } from '@taskmind/core';
import { isWeb } from '../config';
import { Card, Dim } from './Card';

export type ClosedScreen = 'signedOut' | 'denied' | 'offline';

/**
 * What stands instead of the app. Private content is never on screen when one of these is. On the web each action loads the page again
 * (the site's gate then asks for a sign-in); an installed app signs in through the system browser, or ends its app session.
 */
export function Closed({ screen, onSignIn, onSignOut, onRetry }: { screen: ClosedScreen; onSignIn: () => void; onSignOut: () => void; onRetry: () => void }) {
  if (screen === 'signedOut') return <Card title={SIGN_IN_AGAIN} action={SIGN_IN} onAction={onSignIn}><Dim>{SESSION_ENDED}</Dim></Card>;
  if (screen === 'denied') {
    return <Card title="Members only" action={isWeb ? 'Back to sign-in' : SIGN_OUT} onAction={onSignOut}>
      <Dim>TaskMind is for members of its team. Sign in as a member.</Dim>
    </Card>;
  }
  return <Card title="Unable to open TaskMind" action="Try again" onAction={onRetry}><Dim>Your saved work is preserved. Reconnect and try again.</Dim></Card>;
}
