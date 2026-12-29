import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View, useWindowDimensions } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { setPeople, type Session } from '@planmind/core';
import { createApi } from './src/api';
import { createState, type AppState } from './src/state';
import { createReleaseWatch } from './src/release';
import { parsePlace, type Place } from './src/place';
import { lifecycle, appHidden } from './src/lifecycle';
import { makeContext, PlanProvider, PHONE_MAX, type PanelContext } from './src/store';
import { PhoneText } from './src/Typography';
import { setTheme } from './src/colors';
import { onThemeChange, T } from './src/theme';
import { Shell, Closed, announce } from './src/shell/Shell';
import { SignIn } from './src/shell/SignIn';
import { cookieHeader, forgetCredential, loadCredential, whenSignedOut } from './src/session';
import { isWeb } from './src/config';
import { ui } from './src/ui-state';
import { keepUnsent, type Unsent } from './src/panels/unsent';

type Phase = { kind: 'loading' } | { kind: 'signin'; message?: string } | { kind: 'open'; ctx: PanelContext } | { kind: 'closed' } | { kind: 'unavailable' };

/** A page that reloaded itself for a new release left where the person was in the hash: read once and cleared. */
function takePlace(): Place | null {
  if (!isWeb || !location.hash) { return null; }
  const place = parsePlace(location.hash);
  try { history.replaceState(null, '', location.pathname + location.search); } catch { /* read once per load anyway */ }
  return place;
}

export default function App() {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [, setThemeGen] = useState(0); // a theme switch re-renders the tree (the themed() style sheets re-read the palette) without remounting it
  useEffect(() => onThemeChange(() => setThemeGen(g => g + 1)), []);
  // The sizes of a phone's text go with the phone layout: the same width decision the shell makes.
  const phone = useWindowDimensions().width <= PHONE_MAX;

  const stopUnsent = useRef<() => void>(() => {});
  const open = useCallback(async () => {
    setPhase({ kind: 'loading' });
    if (!isWeb && !(await loadCredential())) { setPhase({ kind: 'signin' }); return; }
    let csrf = '', state: AppState | undefined, unsent: Unsent | undefined, closed = false;
    const release = createReleaseWatch();
    const api = createApi({
      csrf: () => csrf, release: release.see, cookie: cookieHeader,
      signedOut: () => {
        closed = true;
        // What was typed is kept for the next sign-in before the view is emptied.
        unsent?.stop();
        if (state) { state.close(); }
        if (isWeb) { setPhase({ kind: 'closed' }); } else { void forgetCredential().then(() => setPhase({ kind: 'signin', message: 'Sign in again: your session ended.' })); }
      },
    });
    try {
      const first = await api.load() as Session;
      csrf = first.csrf;
      setPeople(first.people);
      const place = takePlace();
      if (place?.tab) { ui.setTab(place.view, place.tab); }
      state = createState(first, {
        load: api.load, send: api.send, setTheme: api.setTheme, calmind: api.calmind, setCalmind: api.setCalmind, markCalmind: api.markCalmind, setBothColor: api.setBothColor,
        hidden: appHidden, release, lifecycle,
      }, place ?? undefined);
      const st = state;
      setTheme(st.theme);
      st.subscribe(change => {
        if (change === 'theme') { setTheme(st.theme); }
        if (change === 'closed' && isWeb) { setPhase({ kind: 'closed' }); }
      });
      const ctx = makeContext(st, announce);
      unsent = await keepUnsent(ctx, first.draftKey);
      if (closed) { unsent.stop(); return; }
      stopUnsent.current = unsent.stop;
      setPhase({ kind: 'open', ctx });
    } catch {
      if (!closed) { setPhase({ kind: 'unavailable' }); }
    }
  }, []);
  useEffect(() => { whenSignedOut(() => { stopUnsent.current(); setPhase({ kind: 'signin' }); }); void open(); }, [open]);

  let body: React.ReactNode;
  if (phase.kind === 'loading') { body = <View style={s.center}><ActivityIndicator color={T.accent} /></View>; }
  else if (phase.kind === 'signin') { body = <SignIn message={phase.message} done={() => void open()} />; }
  else if (phase.kind === 'closed' || phase.kind === 'unavailable') {
    body = <Closed kind={phase.kind} onRetry={() => { if (isWeb) { location.href = './'; } else { void open(); } }} />;
  } else { body = <PlanProvider ctx={phase.ctx}><Shell /></PlanProvider>; }
  return (
    <PhoneText.Provider value={phone}>
      <SafeAreaProvider>
        <SafeAreaView edges={['left', 'right']} style={[s.root, { backgroundColor: T.bg }]}>{body}</SafeAreaView>
      </SafeAreaProvider>
    </PhoneText.Provider>
  );
}

const s = StyleSheet.create({
  root: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
