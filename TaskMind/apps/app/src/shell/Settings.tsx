import { StyleSheet, View } from 'react-native';
import { T, themed } from '../theme';
import { Btn, Dom, FONT, Txt, isWeb } from '../ui';
import { Dialog } from '../components/Dialog';

/** Settings, as the scaffold has it: the theme the account library gives, the way to the shared account page, and Done. */
export function Settings({ theme, account, openAccount, close }: { theme: string; account: string | null; openAccount: () => void; close: () => void }) {
  return (
    <Dialog className="scaffold-settings" labelledBy="settings-title" onClose={close}>
      <View style={s.body}>
        <Txt id="settings-title" heading={2} style={s.title}>Settings</Txt>
        <Txt className="dim" style={s.dim}>{`Theme: ${theme}`}</Txt>
        {account ? (isWeb
          ? <Dom tag="a" href={account} style={{ color: T.accent, fontFamily: FONT, fontSize: 15, display: 'block', margin: '0 0 4px' }}>Manage account and sign-in</Dom>
          : <Btn role="link" style={s.link} onPress={openAccount}><Txt style={s.linkText}>Manage account and sign-in</Txt></Btn>) : null}
        <Btn className="quiet" label="Done" style={s.quiet} onPress={close}><Txt style={s.quietText}>Done</Txt></Btn>
      </View>
    </Dialog>
  );
}

const s = themed(() => StyleSheet.create({
  body: { padding: 24 },
  title: { fontSize: 22, fontWeight: '700', marginBottom: 12, color: T.text, fontFamily: FONT },
  dim: { color: T.dim, fontSize: 14, lineHeight: 22.4, marginBottom: 14, fontFamily: FONT },
  link: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
  linkText: { color: T.accent, fontSize: 15, fontFamily: FONT },
  quiet: { alignSelf: 'flex-start', marginTop: 20, minHeight: 44, paddingVertical: 10, paddingHorizontal: 20, borderWidth: 1, borderColor: T.line, borderRadius: 8, justifyContent: 'center' },
  quietText: { color: T.dim, fontSize: 14, fontFamily: FONT },
}));
