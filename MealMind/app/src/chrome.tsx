/** App actions in the suite's shared top-bar presentation. */
import React, { useEffect, useState } from 'react';
import { useWindowDimensions } from 'react-native';
import { Text } from './Typography';
import * as Clipboard from 'expo-clipboard';
import { SIGN_OUT } from '@calmind/core';
import { logout, sharedAccount } from './api';
import { signInFacts } from './appsignin';
import { openAccountPage } from './appsignin-browser';
import { AccountMenu, TopBarFrame, TopBarIconButton, useBarTitleSize, type AccountMenuItem } from './components/SuiteTopBar';
import { DAMAGED_OVER } from './damagedcache';
import { useStore } from './store';
import { T } from './theme';
import { DrawnGlyph } from './ui';
import { Settings } from './screens/Settings';
import { syncLook } from './components/SyncDot';
import { useToast } from './components/Toast';
import { TAB_LABEL, useNav } from './nav';
import { useWide } from './components/WideFrame';

/** Each tab's title and the number of controls beside it (the picker), for the phone's one title size. Meal Planning wraps
    onto two lines, so its longest word is what has to fit. */
const BAR_TABS = [
  { title: TAB_LABEL.notes, controls: 1 }, { title: 'Planning', controls: 1 },
  { title: TAB_LABEL.shopping, controls: 0 }, { title: TAB_LABEL.pantry, controls: 0 },
];

/** The bar is a fixed height: two lines of a title follow the text setting only as far as they fit in it. */
const TWO_LINES = 62;

/** The wrapping title takes the bar's size too. It is read inside the bar, which provides it. */
function WrappedTitle({ title }: { title: string }) {
  const { width, fontScale } = useWindowDimensions();
  const barSize = useBarTitleSize();
  return <Text step={barSize ? 'keep' : undefined} numberOfLines={2} adjustsFontSizeToFit={!barSize || fontScale > 1} maxFontSizeMultiplier={barSize && title.includes(' ') ? Math.max(1, TWO_LINES / (2 * 1.26 * barSize)) : undefined} style={{ color: T.text, fontSize: barSize ?? (width < 350 ? 16 : 24), lineHeight: barSize ? undefined : width < 350 ? 19 : 26, fontWeight: '600' }}>{title}</Text>;
}

/** The damaged-lists line already shown: every tab has its own top bar. */
let damagedTold: string | null = null;

export function TopBar({ title, wrapTitle, controls, picker, copyMarkdown, showCompleted, onToggleCompleted }: {
  title: string;
  wrapTitle?: boolean;
  controls?: React.ReactNode;
  /** The folder pie: the 32px ring left of the username, as CalMind's. */
  picker?: React.ReactNode;
  copyMarkdown?: () => string;
  showCompleted?: boolean;
  onToggleCompleted?: () => void;
}) {
  const nav = useNav();
  const { wide } = useWide();
  const { session, signOut, beforeSignOut, damagedNote, undoLastDelete, syncState, persistFailed, refusedLabels, refusedWhy, sharedTrouble, localMode, openSignIn } = useStore();
  const publicAccount = session?.publicAccount === true;
  const [sharedSeen, setSharedSeen] = useState(false);
  const shared = !publicAccount && (sharedSeen || sharedAccount(session?.token) || session?.suite === true);
  useEffect(() => {
    if (shared || publicAccount || !session) return;
    let live = true;
    void signInFacts(session.serverUrl).then((f) => { if (live && f.kind === 'answer' && f.shared) setSharedSeen(true); });
    return () => { live = false; };
  }, [session?.serverUrl, shared, publicAccount]);
  const [settingsOpen, setSettingsOpen] = useState(false);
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
  // Local mode (account-optional builds, no account): no account page and no
  // sign-out; Sign in instead.
  const items: AccountMenuItem[] = localMode
    ? [{ key: 'signin', label: 'Sign in to sync and share', testID: 'menu-signin', onPress: openSignIn },
      ...accountItems.filter((i) => i.key !== 'account' && i.key !== 'signout')]
    : accountItems;
  return <>
    <TopBarFrame title={title} colors={colors}
      fit={{ left: 1, name: localMode ? 'Local' : session?.username, tabs: BAR_TABS }}
      titleNode={wrapTitle ? (
        <WrappedTitle title={title} />
      ) : undefined}
      left={wide ? undefined : <TopBarIconButton colors={colors} label="Back" testID="nav-back" disabled={!nav.canBack} onPress={nav.goBack}><DrawnGlyph glyph="‹" size={17.6} color={T.dim} /></TopBarIconButton>}
      controls={controls} picker={picker}
      account={<AccountMenu colors={colors} username={localMode ? 'Local' : session?.username} statusColor={look.color} statusLabel={look.text}
        label={`${localMode ? 'Local' : session?.username ?? ''} — account menu. ${look.text}`}
        items={items} />}
    />
    {settingsOpen && <Settings onClose={() => setSettingsOpen(false)} />}
  </>;
}
