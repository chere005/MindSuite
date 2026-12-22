import { useState } from 'react';
import { ActivityIndicator, Image, StyleSheet, View } from 'react-native';
import { T, themed } from '../theme';
import { Btn, FONT, Txt } from '../ui';
import { signInNative } from '../session';
import { ACCOUNT_NAME, SIGN_IN } from '@planmind/core';

const LOGO = require('../../assets/icon.png');

/**
 * The installed app's sign-in: one Sign in (the suite's shared words, @mind/core/signin) that opens the suite's own page in the system browser (no username or
 * password field here: a wrapper never takes a password). The web build never shows this; its page sits behind the site's gate.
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
    <View style={s.page}>
      <Image source={LOGO} style={s.logo} />
      <Txt heading={1} style={s.h1}>PlanMind</Txt>
      <Txt style={s.dim}>Your shared planner. Sign in with your {ACCOUNT_NAME}. It opens in your browser, where your saved passwords and passkeys work.</Txt>
      {error ? <Txt role="alert" style={s.error}>{error}</Txt> : null}
      <Btn id="signin" style={s.primary} onPress={() => void go()} disabled={busy}>
        {busy ? <ActivityIndicator color={T.accentInk} /> : <Txt style={s.primaryText}>{SIGN_IN}</Txt>}
      </Btn>
    </View>
  );
}

const s = themed(() => StyleSheet.create({
  page: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: T.bg },
  logo: { width: 72, height: 72, borderRadius: 16, marginBottom: 22 },
  h1: { fontSize: 31, fontWeight: '500', letterSpacing: -0.8, marginBottom: 10, color: T.text, fontFamily: FONT },
  dim: { color: T.dim, fontSize: 14, lineHeight: 22, textAlign: 'center', maxWidth: 320 },
  error: { color: '#f29090', fontSize: 13, marginTop: 16, textAlign: 'center' },
  primary: { marginTop: 28, minHeight: 44, minWidth: 240, paddingHorizontal: 20, borderRadius: 999, backgroundColor: T.accent, alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: T.accentInk, fontWeight: '600', fontSize: 15 },
}));
