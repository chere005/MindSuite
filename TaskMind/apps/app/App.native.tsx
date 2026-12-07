import { useEffect, useRef, useState } from 'react';
import { Linking, StatusBar, type NativeSyntheticEvent, type ViewProps } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { ACCOUNT_NAME, SIGN_IN } from '@taskmind/core';
import { requireNativeViewManager } from 'expo-modules-core';
import { accountHref, forgetCredential, loadCredential, signInNative, type Credential } from './src/session';
import { Card, Dim } from './src/shell/Card';
import { boardAtLaunch, taskBoardSession, type TaskBoardSession } from './src/taskBoard';
import { T } from './src/theme';
import { Btn, Txt } from './src/ui';

type BoardEvent = NativeSyntheticEvent<{ kind: 'account' | 'error' | 'signedOut' }>;
const NativeBoard = requireNativeViewManager<ViewProps & {
  board: TaskBoardSession;
  onBoardState: (event: BoardEvent) => void;
}>('TaskBoard');

export default function App() {
  const opening = useRef(false);
  const [credential, setCredential] = useState<Credential | null | undefined>(undefined);
  const [board, setBoard] = useState<TaskBoardSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const signedIn = credential != null;

  useEffect(() => {
    let active = true;
    void boardAtLaunch().then(({ credential: saved, board: opened }) => {
      if (!active) return;
      setCredential(saved);
      if (opened) setBoard(opened);
    });
    return () => { active = false; };
  }, []);

  const open = async (signIn: boolean) => {
    if (credential === undefined || opening.current) return;
    opening.current = true;
    setBusy(true);
    setError('');
    try {
      let session = credential;
      if (signIn) {
        const result = await signInNative();
        if (result.kind === 'cancel') return;
        if (result.kind === 'error') { setError(result.message); return; }
        session = await loadCredential();
        setCredential(session);
      }
      const destination = session && taskBoardSession(session);
      if (!destination) {
        setError('Couldn’t open the TaskMind board for this session.');
        return;
      }
      setBoard(destination);
    } catch {
      setError('Couldn’t start sign-in. Try again.');
    } finally {
      opening.current = false;
      setBusy(false);
    }
  };

  const onBoardState = async ({ nativeEvent: { kind } }: BoardEvent) => {
    if (kind === 'account') {
      const url = accountHref();
      if (url) await Linking.openURL(url).catch(() => {
        setBoard(null);
        setError('Couldn’t open account settings.');
      });
      return;
    }
    setBoard(null);
    if (kind === 'error') {
      setError('Couldn’t open TaskMind. Try opening it again.');
      return;
    }
    setCredential(undefined);
    try {
      await forgetCredential();
      setError('Sign in again to continue.');
    } catch {
      setError('Couldn’t clear the saved session. Sign in again to continue.');
    } finally {
      setCredential(null);
    }
  };

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <SafeAreaView style={{ flex: 1, backgroundColor: T.bg }}>
        {board ? <NativeBoard style={{ flex: 1 }} board={board} onBoardState={onBoardState} /> : <Card title="TaskMind" action={signedIn ? 'Open TaskMind' : SIGN_IN}
          busy={credential === undefined || busy} onAction={() => void open(!signedIn)}
          secondary={signedIn && <Btn id="signin-again" disabled={busy} style={{ minHeight: 44, paddingHorizontal: 16 }}
            onPress={() => void open(true)}><Txt style={{ color: T.dim }}>Sign in again</Txt></Btn>}>
          {!signedIn && <Dim>{`Sign in with your ${ACCOUNT_NAME} to open your team board.`}</Dim>}
          {error ? <Dim role="alert">{error}</Dim> : null}
        </Card>}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
