import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ROLE_LABELS, SIGN_OUT, displayName, type Session } from '@taskmind/core';
import { ACCOUNT_MANAGED_FACE, ACCOUNT_MANAGED_LABEL, AccountMenu, TopBarFrame, useAccountManaged, type AccountMenuItem, type TopBarColors } from '../components/SuiteTopBar';
import { T, themed } from '../theme';
import { Dom, FONT, Txt, isWeb } from '../ui';
import { accountHref, signOut } from '../session';
import { signOutPlan } from '../signout';
import { Settings } from './Settings';

/** The web build's hooks on the suite bar (SuiteTopBar's testIDs are data-testid on the web): the e2e suite finds the bar by them. */
export const BAR_ID = 'userBtn';
const TITLE_ID = 'tm-title';

const colors = (): TopBarColors => ({ background: T.bg, surface: T.surface, line: T.line, text: T.text, dim: T.dim, accent: T.accent });

/** The account page: this tab on the web, the system browser in an installed app. */
async function openAccount(href: string) {
  if (isWeb) { window.location.href = href; return; }
  const { openBrowserAsync } = await import('expo-web-browser');
  await openBrowserAsync(href);
}

/** The web build focuses the account button again when a dialog it opened closes. */
function focusAccount() {
  if (isWeb) setTimeout(() => document.querySelector<HTMLElement>(`[data-testid="${BAR_ID}"]`)?.focus(), 0);
}

/**
 * Signed in as a team member: the suite's top bar (TaskMind, the account pill with Account, Settings and Sign out) over the card that
 * says who is in. The workspace views mount here once the data store exists.
 */
export function Shell({ session }: { session: Session }) {
  const insets = useSafeAreaInsets();
  const [settings, setSettings] = useState(false);
  const name = displayName(session.name, session.me);
  // Inside MindSuite Desktop the suite owns who is signed in: the pill reads Settings and offers only the app's own settings.
  const managed = useAccountManaged();
  const account = managed ? null : accountHref();
  // The suite bar draws its title as words; on the web the title is the page's first heading, as it always was.
  useEffect(() => {
    if (!isWeb) return;
    const title = document.querySelector(`[data-testid="${TITLE_ID}"]`);
    title?.setAttribute('role', 'heading'); title?.setAttribute('aria-level', '1');
    document.title = 'TaskMind';
  });
  const items: AccountMenuItem[] = [
    ...(account ? [{ key: 'account', label: 'Account', testID: 'menu-account', onPress: () => openAccount(account) }] : []),
    { key: 'settings', label: 'Settings', testID: 'menu-settings', onPress: () => setSettings(true) },
    ...(managed ? [] : [{ key: 'signout', label: SIGN_OUT, testID: 'menu-signout', onPress: () => signOut(session.csrf) }]),
  ];
  // On the web Sign out is the page's real CSRF form (index.php names where it posts): it rides in the menu, and the row submits it.
  const plan = isWeb && !managed ? signOutPlan(session.csrf, document.getElementById('app')?.dataset) : null;
  const form = plan ? <Dom tag="form" id="tm-signout" className="sign-out" method="post" action={plan.action} hidden style={{ display: 'none' }}>
    {plan.fields.map(([field, value]) => <Dom key={field} tag="input" type="hidden" name={field} value={value} readOnly />)}
  </Dom> : null;
  return (
    <View style={s.root}>
      <View style={{ paddingTop: insets.top, backgroundColor: T.bg }}>
        <TopBarFrame title="TaskMind" titleTestID={TITLE_ID} colors={colors()}
          account={<AccountMenu colors={colors()} username={managed ? ACCOUNT_MANAGED_FACE : name}
            label={managed ? ACCOUNT_MANAGED_LABEL : name} statusColor={T.accent} testID={BAR_ID} items={items} content={form} />} />
      </View>
      <ScrollView contentContainerStyle={s.stage}>
        <View style={s.card}>
          <Txt style={s.who}>Signed in as <Txt style={s.strong}>{name}</Txt> <Txt className="role" style={s.role}>{ROLE_LABELS[session.role]}</Txt></Txt>
          <Txt style={s.dim}>Projects, tasks and the board open here when the team workspace arrives.</Txt>
        </View>
      </ScrollView>
      {settings && <Settings theme={session.theme} account={account} openAccount={() => { if (account) void openAccount(account); }}
        close={() => { setSettings(false); focusAccount(); }} />}
    </View>
  );
}

const s = themed(() => StyleSheet.create({
  root: { flex: 1 },
  stage: { alignItems: 'center', paddingHorizontal: 16 },
  card: { width: '100%', maxWidth: 350, marginTop: 40, paddingVertical: 20, paddingHorizontal: 24, alignItems: 'center' },
  who: { marginTop: 14, marginBottom: 6, fontSize: 15, lineHeight: 24, color: T.text, textAlign: 'center', fontFamily: FONT },
  strong: { fontWeight: '700', color: T.text, fontSize: 15 },
  role: { marginLeft: 4, paddingVertical: 2, paddingHorizontal: 9, borderRadius: 999, backgroundColor: T.accentSoft, color: T.text, fontSize: 12, fontWeight: '600', overflow: 'hidden' },
  dim: { color: T.dim, fontSize: 14, lineHeight: 22.4, textAlign: 'center', fontFamily: FONT },
}));
