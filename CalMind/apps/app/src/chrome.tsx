/** App actions in the suite's shared top-bar presentation. */
import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from './Typography';
import * as Clipboard from 'expo-clipboard';
import { logout, sharedAccount } from './api';
import { signInFacts } from './appsignin';
import { openAccountPage } from './appsignin-browser';
import { meetreqBadgeCount, SIGN_OUT } from '@calmind/core';
import { AccountMenu, TopBarFrame, TopBarIconButton, type AccountMenuItem } from './components/SuiteTopBar';
import { DAMAGED_OVER } from './damagedcache';
import { useStore } from './store';
import { themed, T } from './theme';
import { DrawnGlyph } from './ui';
import { Settings } from './screens/Settings';
import { Requests } from './screens/Requests';
import { syncLook } from './components/SyncDot';
import { useToast } from './components/Toast';
import { useNav } from './nav';
import { useWide } from './components/WideFrame';

/**
 * Quick add under a wide section's top bar when it has no dedicated pane.
 */
export const BelowTopBar = React.createContext<React.ReactNode>(null);

/** Each tab's title and the number of controls beside it (the picker), for the phone's one title size. */
const BAR_TABS = [
  { title: 'Reminders', controls: 1 }, { title: 'Calendar', controls: 1 }, { title: 'Add', controls: 0 },
  { title: 'Notes', controls: 1 }, { title: 'Habits', controls: 1 },
];

/** The damaged-lists line already shown: every tab has its own top bar. */
let damagedTold: string | null = null;

export function TopBar({ title, titleAfter, controls, picker, copyMarkdown, showCompleted, onToggleCompleted }: {
  title: string;
  titleAfter?: React.ReactNode;
  controls?: React.ReactNode;
  picker?: React.ReactNode;
  copyMarkdown?: () => string;
  showCompleted?: boolean;
  onToggleCompleted?: () => void;
}) {
  const nav = useNav();
  const { wide } = useWide();
  const below = React.useContext(BelowTopBar);
  const { recs, session, signOut, beforeSignOut, damagedNote, undoLastDelete, syncState, persistFailed, refusedLabels, refusedWhy, sharedTrouble, localMode, openSignIn } = useStore();
  const publicAccount = session?.publicAccount === true;
  const requests = useMemo(() => publicAccount ? 0 : meetreqBadgeCount(recs), [recs, publicAccount]);
  const [sharedSeen, setSharedSeen] = useState(false);
  const shared = !publicAccount && (sharedSeen || sharedAccount(session?.token) || session?.suite === true);
  useEffect(() => {
    if (shared || publicAccount || !session) return;
    let live = true;
    void signInFacts(session.serverUrl).then((f) => { if (live && f.kind === 'answer' && f.shared) setSharedSeen(true); });
    return () => { live = false; };
  }, [session?.serverUrl, shared, publicAccount]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [requestsOpen, setRequestsOpen] = useState(false);
  const toast = useToast();
  // Said once when it happens or grows; Settings keeps it on screen, and says there when it is over.
  useEffect(() => {
    if (!damagedNote) damagedTold = null;
    if (!damagedNote || damagedNote === damagedTold || damagedNote === DAMAGED_OVER) return;
    damagedTold = damagedNote;
    toast(damagedNote, 6_000);
  }, [damagedNote, toast]);
  const look = syncLook(syncState, persistFailed, refusedLabels, refusedWhy, sharedTrouble, localMode);
  const colors = { background: T.bg, surface: T.surface, line: T.line, text: T.text, dim: T.dim, accent: T.accent };
  const accountItems: AccountMenuItem[] = [
    ...(shared ? [{ key: 'account', label: 'Account', testID: 'menu-account', onPress: () => {
      if (session) void openAccountPage(session.serverUrl).catch((e: unknown) => toast(e instanceof Error ? e.message : 'Could not open the account page.'));
    } }] : []),
    { key: 'settings', label: 'Settings', onPress: () => setSettingsOpen(true) },
    { key: 'search', label: 'Search', testID: 'menu-search', onPress: nav.openSearch },
    { key: 'requests', label: 'Requests', testID: 'menu-requests', onPress: () => setRequestsOpen(true), trailing: requests > 0 ? <View testID="menu-requests-badge" style={s.menuBadge}><Text maxFontSizeMultiplier={1.2} style={s.badgeText}>{requests > 99 ? '99+' : requests}</Text></View> : undefined },
    { key: 'undo', label: 'Undo last delete', testID: 'undo-delete', onPress: () => {
      const back = undoLastDelete();
      toast(back === null ? 'Nothing to undo' : `Restored “${back}”`, 2600);
    } },
    ...(copyMarkdown ? [{ key: 'markdown', label: 'Copy as Markdown', testID: 'menu-copymd', onPress: () => {
      void Clipboard.setStringAsync(copyMarkdown()).then(() => toast('Copied as Markdown')).catch(() => toast('Could not copy'));
    } }] : []),
    ...(onToggleCompleted ? [{ key: 'completed', label: 'Show completed', testID: 'menu-completed', checked: !!showCompleted, onPress: onToggleCompleted }] : []),
    { key: 'signout', label: SIGN_OUT, onPress: async () => {
      // Edits only this window holds are named first; pressed again soon after, it leaves without them.
      const lost = await beforeSignOut();
      if (lost) { toast(lost, 6_000); return; }
      if (session) void logout(session);
      await signOut();
    } },
  ];
  // Local mode (account-optional builds, no account): no account page, no
  // meeting requests (the server writes those), no sign-out; Sign in instead.
  const items: AccountMenuItem[] = localMode
    ? [{ key: 'signin', label: 'Sign in to sync and share', testID: 'menu-signin', onPress: openSignIn },
      ...accountItems.filter((i) => i.key !== 'account' && i.key !== 'requests' && i.key !== 'signout')]
    : publicAccount ? accountItems.filter((i) => i.key !== 'requests') : accountItems;
  return <>
    <TopBarFrame title={title} titleAfter={titleAfter} colors={colors}
      fit={{ left: 1, name: localMode ? 'Local' : session?.username, tabs: BAR_TABS }}
      left={wide ? undefined : <TopBarIconButton colors={colors} label="Back" testID="nav-back" onPress={nav.goBack}><DrawnGlyph glyph="‹" size={17.6} color={T.dim} /></TopBarIconButton>}
      controls={controls} picker={picker}
      account={<AccountMenu colors={colors} username={localMode ? 'Local' : session?.username} statusColor={look.color} statusLabel={look.text}
        label={`${localMode ? 'Local' : session?.username ?? ''} — account menu. ${look.text}` + (requests > 0 ? ` ${requests} new meeting request${requests === 1 ? '' : 's'}.` : '')}
        badge={requests > 0 ? <View testID="who-badge" style={[s.badge, !wide && s.badgePhone]} pointerEvents="none"><Text maxFontSizeMultiplier={1.2} style={s.badgeText}>{requests > 99 ? '99+' : requests}</Text></View> : undefined} items={items} />}
    />
    {wide && below}
    {settingsOpen && <Settings onClose={() => setSettingsOpen(false)} />}
    {requestsOpen && !localMode && !publicAccount && <Requests onClose={() => setRequestsOpen(false)} />}
  </>;
}

const s = themed(() => StyleSheet.create({
  badge: { position: 'absolute', top: -5, right: -6, minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 4,
    backgroundColor: T.overdue, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: T.bg },
  // A phone's count is 13: the circle grows round it.
  badgePhone: { minWidth: 20, height: 20, borderRadius: 10 },
  badgeText: { color: T.bg, fontSize: 10, fontWeight: '600' },
  menuBadge: { minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 5, backgroundColor: T.overdue, alignItems: 'center', justifyContent: 'center' },
}));
