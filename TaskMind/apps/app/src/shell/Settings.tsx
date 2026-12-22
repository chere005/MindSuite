import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { T, themed } from '../theme';
import { Btn, Dom, FONT, Txt, isWeb } from '../ui';
import { Dialog } from '../components/Dialog';
import { LicenseNotices } from '../components/LicenseNotices';

/** Settings, as the scaffold has it: the theme the account library gives, the way to the shared account page, and Done. */
export function Settings({ theme, account, openAccount, close }: { theme: string; account: string | null; openAccount: () => void; close: () => void }) {
  const [licensesOpen, setLicensesOpen] = useState(false);
  if (licensesOpen) return <LicenseNotices app="TaskMind"
    colors={{ background: T.surface, text: T.text, muted: T.dim, border: T.line }} onClose={() => setLicensesOpen(false)} />;
  return (
    <Dialog className="scaffold-settings" labelledBy="settings-title" onClose={close}>
      <View style={s.body}>
        <Txt id="settings-title" heading={2} style={s.title}>Settings</Txt>
        <Txt className="dim" style={s.dim}>{`Theme: ${theme}`}</Txt>
        {account ? (isWeb
          ? <Dom tag="a" href={account} style={{ color: T.accent, fontFamily: FONT, fontSize: 15, display: 'block', margin: '0 0 4px', textDecoration: 'none' }}>Manage account and sign-in</Dom>
          : <Btn role="link" style={s.link} onPress={openAccount}><Txt style={s.linkText}>Manage account and sign-in</Txt></Btn>) : null}
        <Btn style={s.link} onPress={() => setLicensesOpen(true)}><Txt style={s.linkText}>Software licenses</Txt></Btn>
        <Btn className="quiet" label="Done" style={s.quiet} onPress={close}><Txt style={s.quietText}>Done</Txt></Btn>
      </View>
    </Dialog>
  );
}

const s = themed(() => StyleSheet.create({
  body: { padding: 24 },
  title: { fontSize: 22, fontWeight: '500', marginBottom: 12, color: T.text, fontFamily: FONT },
  dim: { color: T.dim, fontSize: 14, lineHeight: 22.4, marginBottom: 14, fontFamily: FONT },
  link: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
  linkText: { color: T.accent, fontSize: 15, fontFamily: FONT },
  quiet: { alignSelf: 'flex-start', marginTop: 20, minHeight: 44, paddingVertical: 10, paddingHorizontal: 20, borderRadius: 999, justifyContent: 'center', backgroundColor: T.accent },
  quietText: { color: T.accentInk, fontSize: 14, fontWeight: '600', fontFamily: FONT },
}));
