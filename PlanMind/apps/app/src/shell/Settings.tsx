import { RING } from '../ring';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View, ScrollView, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCtx } from '../store';
import { THEMES, T, themed, type ThemeName } from '../theme';
import { Box, Btn, Txt, focusSoon, isWeb } from '../ui';
import { Icon } from '../icons';
import { Dialog } from '../components/Dialog';
import { LicenseNotices } from '../components/LicenseNotices';

/**
 * Settings: "Signed in as", the Theme row of four swatches (its page color, ringed by its line color, its accent as a dot; the current one
 * ringed in the text color) and Done. A pick applies at once and is saved as the account's theme; a save that fails puts the theme back
 * and says so here, or in the banner when Settings was closed meanwhile.
 */
export function Settings({ close }: { close: () => void }) {
  const ctx = useCtx(['theme', 'data']);
  const [message, setMessage] = useState('');
  const [licensesOpen, setLicensesOpen] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { focusSoon(() => document.querySelector<HTMLElement>('.themebtn[aria-pressed=true]')); }, []);
  const me = ctx.lists.find(l => l.id === ctx.me)?.name ?? ctx.me;
  const pick = async (name: ThemeName) => {
    if (name === ctx.state.theme) { return; }
    setMessage('');
    const result = await ctx.state.saveTheme(name);
    if (!alive.current) { if (!result.ok) { ctx.report(result.message); } return; }
    setMessage(result.ok ? '' : result.message);
  };
  // It scrolls within a height in points: a percent of its parents does not hold it on iOS.
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  if (licensesOpen) return <LicenseNotices app="PlanMind"
    colors={{ background: T.surface, text: T.text, muted: T.dim, border: T.line }} onClose={() => setLicensesOpen(false)} />;
  return (
    <Dialog className="settings" labelledBy="settings-title" onClose={close}>
      {/* Longer than the screen at a large text setting: it scrolls, and Done stays reachable. */}
      <ScrollView style={[s.scroll, { maxHeight: windowHeight - 2 * Math.max(24, insets.top, insets.bottom) - 2 }]}>
      <View style={s.body}>
        <Txt id="settings-title" className="settings-title" heading={2} style={s.title}>Settings</Txt>
        <Txt className="settings-who" style={s.who}>Signed in as <Txt style={s.strong}>{me}</Txt></Txt>
        <Txt id="settings-theme-label" className="settings-label" style={s.label}>Theme</Txt>
        <Box className="theme-row" role="group" aria-labelledby="settings-theme-label" style={s.row}>
          {(Object.keys(THEMES) as ThemeName[]).map(name => (
            <Btn key={name} className="themebtn" data={{ theme: name }} title={THEMES[name].label} label={THEMES[name].label} aria={{ pressed: String(ctx.state.theme === name) }}
              style={[s.swatch, { backgroundColor: THEMES[name].bg, borderColor: THEMES[name].line }, ctx.state.theme === name && { boxShadow: `0 0 0 2px ${T.text}` } as object, ctx.state.theme === name && !isWeb && { borderWidth: 2, borderColor: T.text }]}
              onPress={() => void pick(name)}>
              <Box className="themedot" style={[s.dot, { backgroundColor: THEMES[name].accent }]} />
            </Btn>
          ))}
        </Box>
        <Txt className="settings-msg" role="status" aria-live="polite" style={s.msg}>{message}</Txt>
        <Btn label="Software licenses" style={s.licenseLink} onPress={() => setLicensesOpen(true)}><Txt style={s.label}>Software licenses</Txt></Btn>
        <View style={s.actions}>
          <Btn className="settings-done" title="Done" label="Done" style={s.done} onPress={close}><Icon name="done" color={T.accent} /></Btn>
        </View>
      </View>
      </ScrollView>
    </Dialog>
  );
}

const s = themed(() => StyleSheet.create({
  scroll: { flexGrow: 0, flexShrink: 1 },
  body: { padding: 20 },
  title: { fontSize: 17, fontWeight: '500', marginBottom: 6, color: T.text },
  who: { fontSize: 13, color: T.dim, marginBottom: 18 },
  strong: { fontWeight: '600', color: T.dim, fontSize: 13 },
  label: { fontSize: 13, color: T.dim, marginBottom: 8, textAlign: 'center' },
  row: { flexDirection: 'row', gap: 10, flexWrap: 'wrap', justifyContent: 'center' },
  swatch: { width: 44, height: 44, borderRadius: 22, borderWidth: RING, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 12, height: 12, borderRadius: 6 },
  msg: { minHeight: 20, marginTop: 12, fontSize: 12, lineHeight: 18, textAlign: 'center', color: T.gold },
  licenseLink: { minHeight: 44, justifyContent: 'center' },
  actions: { flexDirection: 'row', justifyContent: 'center', marginTop: 8 },
  done: { width: 44, height: 44, borderRadius: 22, borderWidth: RING, borderColor: T.line, alignItems: 'center', justifyContent: 'center' },
}));
