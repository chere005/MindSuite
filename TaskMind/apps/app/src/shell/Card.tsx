import type React from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { T, themed } from '../theme';
import { Btn, FONT, Txt } from '../ui';
import { Mark } from './Mark';

/** The centered column for screens that stand in for the app, including native sign-in. */
export function Card({ title, children, action, onAction, busy, secondary }: { title: string; children?: React.ReactNode; action: string; onAction: () => void; busy?: boolean; secondary?: React.ReactNode }) {
  const { height } = useWindowDimensions();
  return (
    <View style={s.stage}>
      <View style={[s.card, { marginTop: Math.round(height * 0.13) }]} role="region" aria-labelledby="screen-title">
        <View style={s.mark}><Mark /></View>
        <Txt id="screen-title" heading={1} style={s.h1}>{title}</Txt>
        {children}
        <Btn id="screen-action" style={s.primary} disabled={busy} onPress={onAction}><Txt style={s.primaryText}>{action}</Txt></Btn>
        {secondary}
      </View>
    </View>
  );
}

export function Dim({ children, role }: { children: React.ReactNode; role?: string }) {
  return <Txt role={role} style={s.dim}>{children}</Txt>;
}

const s = themed(() => StyleSheet.create({
  stage: { flex: 1, alignItems: 'center' },
  card: { width: '100%', maxWidth: 350, marginBottom: 30, paddingVertical: 20, paddingHorizontal: 24, alignItems: 'center' },
  mark: { width: 72, height: 72, borderRadius: 16, overflow: 'hidden', marginBottom: 22 },
  h1: { fontSize: 31, letterSpacing: -0.8, fontWeight: '500', marginBottom: 10, color: T.text, textAlign: 'center', fontFamily: FONT },
  dim: { color: T.dim, fontSize: 14, lineHeight: 22.4, textAlign: 'center', marginBottom: 14, fontFamily: FONT },
  primary: { minHeight: 44, paddingVertical: 10, paddingHorizontal: 20, borderRadius: 999, backgroundColor: T.accent, alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: T.accentInk, fontWeight: '600', fontSize: 14, fontFamily: FONT },
}));
