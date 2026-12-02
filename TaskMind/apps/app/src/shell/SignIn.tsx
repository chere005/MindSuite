import { useState } from 'react';
import { ACCOUNT_NAME, SIGN_IN } from '@taskmind/core';
import { signInNative } from '../session';
import { Card, Dim } from './Card';

/**
 * The installed app's sign-in: one Sign in that opens the suite's own page in the system browser (no username or password field here:
 * an app never takes a password). The web build never shows this; its page sits behind the site's gate.
 */
export function SignIn({ message, done }: { message?: string; done: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(message ?? '');
  const go = async () => {
    setBusy(true); setError('');
    const r = await signInNative();
    setBusy(false);
    if (r.kind === 'ok') { done(); } else if (r.kind === 'error') { setError(r.message); }
  };
  return (
    <Card title="TaskMind" action={SIGN_IN} busy={busy} onAction={() => void go()}>
      <Dim>{`Your team's tasks. Sign in with your ${ACCOUNT_NAME}.`}</Dim>
      {error ? <Dim role="alert">{error}</Dim> : null}
    </Card>
  );
}
