import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { SESSION_ENDED, screenFor, type Session } from '@taskmind/core';
import { createApi } from './src/api';
import { createReleaseWatch } from './src/release';
import { createWatch, WATCH_INTERVAL_MS } from './src/watch';
import { appHidden, lifecycle } from './src/lifecycle';
import { setTheme } from './src/colors';
import { onThemeChange, T } from './src/theme';
import { isWeb } from './src/config';
import { cookieHeader, forgetCredential, loadCredential, signOut, whenSignedOut } from './src/session';
import { Shell } from './src/shell/Shell';
import { SignIn } from './src/shell/SignIn';
import { Closed, type ClosedScreen } from './src/shell/Closed';

type Phase = { kind: 'loading' } | { kind: 'signin'; message?: string } | { kind: 'open'; session: Session } | { kind: 'closed'; screen: ClosedScreen; csrf?: string };

/**
 * The boot: one GET of the session decides the screen (core screenFor: only a well-formed member session opens the app; a failed read is
 * never an empty app). While open, the session watch asks again once a minute while the app is in sight: a session that ended or a member
 * who left the team closes the view at once, and the web page loads a new release when the host serves one. Nothing is stored in the
 * browser; an installed app keeps only its app credential, in the platform's secure store.
 */
export default function App() {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [, setThemeGen] = useState(0); // a theme switch re-renders the tree (the themed() style sheets re-read the palette)
  useEffect(() => onThemeChange(() => setThemeGen(g => g + 1)), []);
  const stop = useRef<() => void>(() => {});

  const open = useCallback(async () => {
    stop.current(); stop.current = () => {};
    setPhase({ kind: 'loading' });
    if (!isWeb && !(await loadCredential())) { setPhase({ kind: 'signin' }); return; }
    const release = createReleaseWatch();
    const api = createApi({ release: release.see, cookie: cookieHeader });
    const first = await api.session();
    const screen = screenFor(first);
    if (screen !== 'signedIn') {
      // An installed app whose app session ended forgets it and asks for a sign-in again.
      if (!isWeb && screen === 'signedOut') { await forgetCredential(); setPhase({ kind: 'signin', message: SESSION_ENDED }); return; }
      setPhase({ kind: 'closed', screen }); return;
    }
    // screenFor answers signedIn only for a reply whose body is a well-formed session.
    const session = first!.body as Session;
    setTheme(session.theme);
    setPhase({ kind: 'open', session });
    let ended = false;
    const watch = createWatch({
      load: api.session, release, hidden: appHidden,
      closed: closedScreen => {
        ended = true; stop.current();
        if (!isWeb && closedScreen === 'signedOut') { void forgetCredential().then(() => setPhase({ kind: 'signin', message: SESSION_ENDED })); return; }
        setPhase({ kind: 'closed', screen: closedScreen, csrf: session.csrf });
      },
      reload: () => { if (isWeb) { location.reload(); } else { void open(); } },
    });
    const timer = setInterval(() => void watch.tick(), WATCH_INTERVAL_MS);
    const off = lifecycle({ visible: () => void watch.tick(), hidden: () => {}, online: () => void watch.tick() });
    stop.current = () => { clearInterval(timer); off(); };
    if (ended) stop.current();
  }, []);
  useEffect(() => { whenSignedOut(() => { stop.current(); setPhase({ kind: 'signin' }); }); void open(); return () => stop.current(); }, [open]);

  const reloadPage = () => { location.href = './'; };
  let body: React.ReactNode;
  if (phase.kind === 'loading') { body = <View style={s.center}><ActivityIndicator color={T.accent} /></View>; }
  else if (phase.kind === 'signin') { body = <SignIn message={phase.message} done={() => void open()} />; }
  else if (phase.kind === 'closed') {
    const csrf = phase.csrf;
    body = <Closed screen={phase.screen}
      onSignIn={isWeb ? reloadPage : () => setPhase({ kind: 'signin' })}
      onSignOut={isWeb ? reloadPage : () => { if (csrf) { signOut(csrf); } else { void forgetCredential().then(() => setPhase({ kind: 'signin' })); } }}
      onRetry={isWeb ? reloadPage : () => void open()} />;
  } else { body = <Shell session={phase.session} />; }
  return (
    <SafeAreaProvider>
      <SafeAreaView edges={['left', 'right', 'bottom']} style={[s.root, { backgroundColor: T.bg }]}>{body}</SafeAreaView>
    </SafeAreaProvider>
  );
}

const s = StyleSheet.create({
  root: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
