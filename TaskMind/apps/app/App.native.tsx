import { useEffect, useRef, useState } from 'react';
import { StatusBar } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { ACCOUNT_NAME, SIGN_IN } from '@taskmind/core';
import { loadCredential } from './src/session';
import { Card, Dim } from './src/shell/Card';
import { openTaskBoard, signInToTaskBoard } from './src/taskBoard';
import { T } from './src/theme';
import { Btn, Txt } from './src/ui';

export default function App() {
  const opening = useRef(false);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    void loadCredential().then(credential => { if (active) setSignedIn(credential !== null); });
    return () => { active = false; };
  }, []);

  const open = async (signIn: boolean) => {
    if (signedIn === null || opening.current) return;
    opening.current = true;
    setBusy(true);
    setError('');
    try {
      let opened: boolean;
      if (signIn) {
        const result = await signInToTaskBoard();
        if (result.kind === 'cancel') return;
        if (result.kind === 'error') { setError(result.message); return; }
        setSignedIn(true);
        opened = result.opened;
      } else {
        opened = await openTaskBoard();
      }
      if (!opened) setError('Couldn’t open TaskMind. Try opening it again.');
    } catch {
      setError('Couldn’t start sign-in. Try again.');
    } finally {
      opening.current = false;
      setBusy(false);
    }
  };

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <SafeAreaView style={{ flex: 1, backgroundColor: T.bg }}>
        <Card title="TaskMind" action={signedIn ? 'Open TaskMind' : SIGN_IN}
          busy={signedIn === null || busy} onAction={() => void open(!signedIn)}
          secondary={signedIn && <Btn id="signin-again" disabled={busy} style={{ minHeight: 44, paddingHorizontal: 16 }}
            onPress={() => void open(true)}><Txt style={{ color: T.dim }}>Sign in again</Txt></Btn>}>
          <Dim>{signedIn ? 'Your team board opens in your browser.' : `Sign in with your ${ACCOUNT_NAME} to open your team board.`}</Dim>
          {error ? <Dim role="alert">{error}</Dim> : null}
        </Card>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
