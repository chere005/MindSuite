import { useRef, useState } from 'react';
import { StatusBar } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Card, Dim } from './src/shell/Card';
import { openTaskBoard } from './src/taskBoard';
import { T } from './src/theme';

export default function App() {
  const opening = useRef(false);
  const [state, setState] = useState<'ready' | 'opening' | 'failed'>('ready');

  const open = async () => {
    if (opening.current) return;
    opening.current = true;
    setState('opening');
    const opened = await openTaskBoard();
    opening.current = false;
    setState(opened ? 'ready' : 'failed');
  };

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <SafeAreaView style={{ flex: 1, backgroundColor: T.bg }}>
        <Card title="TaskMind" action={state === 'failed' ? 'Try again' : 'Open TaskMind'}
          busy={state === 'opening'} onAction={() => void open()}>
          <Dim>Your team board opens in your browser.</Dim>
          {state === 'failed' && <Dim role="alert">Couldn’t open TaskMind.</Dim>}
        </Card>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
