import { RING, ringPad } from '../ring';
import type React from 'react';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { dayLabel, shiftPeriod, type View as PlanView } from '@planmind/core';
import { weekRange } from '../dates';
import { useCtx, type PanelContext } from '../store';
import { T, themed } from '../theme';
import { Box, Btn, Dom, FONT, Txt, focusSoon, isWeb } from '../ui';
import { Icon } from '../icons';
import { ListPicker } from '../picker/ListPicker';
import { DateSheet } from '../components/DateSheet';
import { HALF_WIDTH, HalfSwitch } from './HalfSwitch';
import { Settings } from './Settings';
import { ACCOUNT_MANAGED_FACE, ACCOUNT_MANAGED_LABEL, AccountMenu, TopBarFrame, useAccountManaged, useBarTitleSize, type AccountMenuItem, type TopBarColors } from '../components/SuiteTopBar';
import { signOut, accountHref, webSignOutForm } from '../session';
import { SIGN_OUT } from '@planmind/core';
import { useUi } from '../ui-state';

const MODES: Record<PlanView, string> = { day: 'Daily planner', week: 'Weekly planner', month: 'Monthly planner' };
const BACK_LABEL: Record<PlanView, string> = { day: 'Day', week: 'Week', month: 'Month' };
const CHOOSE: Record<PlanView, string> = { day: 'Choose a date', week: 'Choose a week', month: 'Choose a month' };
export const pillLabel = (view: PlanView, date: string) =>
  view === 'week' ? weekRange(date) : view === 'month' ? dayLabel(date, { month: 'long', year: 'numeric' }) : dayLabel(date, { weekday: 'short', month: 'short', day: 'numeric' });

/** The suite bar's colors from the live palette (re-read on each draw, so a theme switch restyles it). */
const barColors = (): TopBarColors => ({ background: T.bg, surface: T.surface, line: T.line, text: T.text, dim: T.dim, accent: T.accent });

/**
 * The suite's app bar (CalMind's SuiteTopBar.tsx frame: identity, Back, the sidebar button, the status, the picker, the account), and on a
 * phone the date toolbar under it (on the Day's Schedule tab with the AM | PM switch at its right end). The wrapper keeps the page's hooks
 * (header.topbar, data-back) and the safe area; the frame draws the bar.
 */
export function TopBar({ phone, openDrawer, drawerOpen, topInset }: { phone: boolean; openDrawer: () => void; drawerOpen: boolean; topInset: number }) {
  const ctx = useCtx();
  const status = useCtx(['status']).state.status;
  const [sheet, setSheet] = useState(false);
  const back = ctx.backTo;
  const hidden = ctx.state.sidebar === 'hidden';
  const step = (amount: number) => ctx.go(shiftPeriod(ctx.date, amount, ctx.view));
  const day = ctx.view === 'day', tab = useUi().tab('day');
  const left = <>
    {phone && <Btn id="menu" className="icon-button ms-app-icon mobile-only" label="Open menu" aria={{ controls: 'sidebar', expanded: String(drawerOpen) }} style={s.target} onPress={openDrawer}><Face><Icon name="menu" color={T.dim} /></Face></Btn>}
    {back && <Btn id="back-view" className="back-button ms-app-icon" label={`Back to ${back}`} style={s.target} onPress={() => {
      ctx.goBack();
      // The Back that had the focus is gone: the keyboard goes to the date pill on a phone, the sidebar button on a desktop.
      focusSoon(() => document.getElementById(phone ? 'date-pill' : 'sidebar-toggle'));
    }}>
      <Face><Icon name="left" color={T.dim} /></Face><Txt id="back-label" className="sr-only" style={s.srOnly}>{BACK_LABEL[back]}</Txt>
    </Btn>}
    {!phone && <Btn id="sidebar-toggle" className="icon-button ms-app-icon desktop-only" label={hidden ? 'Show sidebar' : 'Hide sidebar'} title={hidden ? 'Show sidebar' : 'Hide sidebar'}
      aria={{ controls: 'sidebar', expanded: String(!hidden) }} style={s.target} onPress={() => ctx.state.setSidebar(hidden ? 'shown' : 'hidden')}><Face><Icon name="sidebar" color={T.dim} /></Face></Btn>}
  </>;
  // The page's own heading in the frame's title place: "PlanMind" on a phone, the planner's mode on a desktop.
  const heading = <Txt heading={1} className="ms-app-title" style={[s.title, phone && s.titlePhone]} numberOfLines={1}>
    {phone ? <PhoneTitle /> : <Txt id="mode-heading" className="desktop-only" style={s.title}>{MODES[ctx.view]}</Txt>}
  </Txt>;
  const controls = <>
    <Txt id="sync-status" role="status" style={phone || !isWide() ? s.srOnly : s.status} numberOfLines={1}>{status}</Txt>
    <Box id="picker-slot" className="picker-slot" style={s.pickerSlot}><ListPicker /></Box>
  </>;
  return (
    <>
      <Box className={['topbar ms-app-bar', back && 'data-back'].filter(Boolean).join(' ')} role="banner" data={{ back: !!back }} pointerEvents="box-none" style={[s.bar, { paddingTop: topInset }]}>
        <TopBarFrame title={phone ? 'PlanMind' : MODES[ctx.view]} fit={{ left: 1, name: ctx.lists.find(l => l.id === ctx.me)?.name ?? ctx.me, tabs: [{ title: 'PlanMind', controls: 1 }] }} titleNode={heading} left={left} controls={controls} account={<Account ctx={ctx} />} colors={barColors()} />
      </Box>
      {phone && <Box className="phone-toolbar mobile-only" style={s.toolbar}>
        <Box className="phone-nav" style={s.nav}>
          <View style={s.navEnd} />
          <Btn id="pill-prev" className="icon-button" label={`Previous ${ctx.view}`} style={s.icon44} onPress={() => step(-1)}><Icon name="left" color={T.dim} /></Btn>
          <Btn id="date-pill" className="date-pill" label={`${pillLabel(ctx.view, ctx.date)}. ${CHOOSE[ctx.view]}`} aria={{ haspopup: 'dialog' }} style={s.pill} onPress={() => setSheet(true)}>
            <Box style={s.pillFace}><Txt style={s.pillText} numberOfLines={1}>{pillLabel(ctx.view, ctx.date)}</Txt></Box>
          </Btn>
          <Dom tag="input" id="pill-date" className="sr-only" type="date" tabIndex={-1} aria-hidden={true} min="2000-01-01" max="2099-12-31" value={ctx.date}
            onChange={(e: { target: HTMLInputElement }) => { if (e.target.value) { ctx.go(e.target.value, true); } }}
            style={{ position: 'absolute', width: 1, height: 1, padding: 0, margin: -1, overflow: 'hidden', clip: 'rect(0,0,0,0)', border: 0 }} />
          <Btn id="pill-next" className="icon-button" label={`Next ${ctx.view}`} style={s.icon44} onPress={() => step(1)}><Icon name="right" color={T.dim} /></Btn>
          {/* The switch's place is kept on every tab of the Day, so the date stays where it is from tab to tab. */}
          <View style={[s.navEnd, day && s.navSwitch]}>{day && !ctx.choresPage && tab === 'schedule' && <HalfSwitch />}</View>
        </Box>
      </Box>}
      {sheet && <DateSheet close={() => setSheet(false)} />}
    </>
  );
}
/** The phone's heading, at the size the bar chose. Read inside the bar, which provides it. */
function PhoneTitle() {
  const size = useBarTitleSize();
  return <Txt step={size ? 'keep' : undefined} className="mobile-only" style={[s.title, s.titlePhone, s.titleClip, size ? { fontSize: size } : null]}>PlanMind</Txt>;
}
const isWide = () => !isWeb || window.innerWidth > 1100;

/** The 32 px round face of a 44 px target. */
function Face({ children }: { children: React.ReactNode }) {
  return <Box className="ms-app-icon-face" style={s.face}>{children}</Box>;
}

/**
 * The account: the suite's AccountMenu (CalMind's SuiteTopBar.tsx) with Account (the shared sign-in's page), Settings and Sign out. Sign out
 * is the suite's: on web a real CSRF form to the account page (index.php names it on #app) that the row submits; in an app, that app
 * session's revocation. Inside MindSuite Desktop (data-ms-account-managed) the suite owns identity: the pill reads Settings and only
 * Settings is offered.
 */
export const ACCOUNT_BUTTON = 'account-button-bar';
function Account({ ctx }: { ctx: PanelContext }) {
  const managed = useAccountManaged();
  const [settings, setSettings] = useState(false);
  const me = ctx.lists.find(l => l.id === ctx.me)?.name ?? ctx.me;
  const account = managed ? null : accountHref();
  const out = isWeb && !managed ? webSignOutForm() : null;
  const items: AccountMenuItem[] = [
    ...(account ? [{ key: 'account', label: 'Account', testID: 'menu-account', onPress: () => openAccount(account) }] : []),
    { key: 'settings', label: 'Settings', testID: 'menu-settings', onPress: () => setSettings(true) },
    ...(managed ? [] : [{ key: 'signout', label: SIGN_OUT, testID: 'menu-signout', onPress: () => {
      const form = isWeb ? document.getElementById('account-signout') as HTMLFormElement | null : null;
      if (form) { form.submit(); } else { signOut(ctx.session.csrf); }
    } }]),
  ];
  // On the web Sign out is the page's real CSRF form: it rides hidden in the menu, and the row submits it.
  const content = isWeb && !managed ? <Dom tag="form" id="account-signout" method="post" action={out?.action} className="logout" hidden style={{ display: 'none' }}>
    <Dom tag="input" name="action" type="hidden" value={out?.op ?? 'logout'} readOnly />
    {out?.next ? <Dom tag="input" name="next" type="hidden" value={out.next} readOnly /> : null}
    <Dom tag="input" name="csrf" type="hidden" value={ctx.session.csrf} readOnly />
  </Dom> : null;
  return (
    <Box className="account account-menu ms-app-user" data={{ where: 'bar' }} style={s.account}>
      <AccountMenu colors={barColors()} username={managed ? ACCOUNT_MANAGED_FACE : me} label={managed ? ACCOUNT_MANAGED_LABEL : me} statusColor={T.accent}
        testID={ACCOUNT_BUTTON} nativeID={ACCOUNT_BUTTON} items={items} content={content} />
      {settings && <Settings close={() => { setSettings(false); focusSoon(() => document.getElementById(ACCOUNT_BUTTON)); }} />}
    </Box>
  );
}
async function openAccount(href: string) {
  if (isWeb) { window.location.href = href; return; }
  const { openBrowserAsync } = await import('expo-web-browser');
  await openBrowserAsync(href);
}

const s = themed(() => StyleSheet.create({
  // The frame draws the bar (64px, its rule, the 10px gap); the wrapper is the page's banner over the panels, with the safe area. Its
  // -1 takes the rule back out of the page's flow, as PlanMind's bar drew that line inside its 64px: the panels keep their boxes (74px down).
  // It is box-none, so that pixel of empty gap over the next row (the phone's date row) never takes a press from it.
  bar: { backgroundColor: T.bg, zIndex: 11, marginBottom: -1 },
  account: { flexDirection: 'row', alignItems: 'center', flexShrink: 0 },
  // A block of its own, so a narrow bar ends the name in the shared ellipsis instead of cutting it mid-letter.
  titleClip: (isWeb ? { display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } : {}) as object,
  title: { fontSize: 24, fontWeight: '800', lineHeight: 28, color: T.text, fontFamily: FONT },
  // A phone's title takes the line its own size needs: a set height under that cuts the letters' tops on iOS.
  titlePhone: { lineHeight: undefined },
  status: { fontSize: 11, color: T.dim, maxWidth: 110 },
  srOnly: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', opacity: 0 },
  pickerSlot: { flexDirection: 'row', alignItems: 'center' },
  target: { height: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  face: { width: 32, height: 32, borderRadius: 16, borderWidth: RING, borderColor: T.line, backgroundColor: T.surface, alignItems: 'center', justifyContent: 'center' },
  icon44: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  // One pixel down: the bar above is opaque to its last pixel, which lies over this row (its marginBottom), and it hid the pill's top line.
  toolbar: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12, minWidth: 0 },
  // Its two ends share what the date leaves, so the date is in the middle; where that is less than the switch needs, it gives way to the left.
  nav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 2, minWidth: 0, width: '100%' },
  navEnd: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, alignItems: 'flex-end' },
  navSwitch: { minWidth: HALF_WIDTH },
  // A 34 px face in a 44 px target, as the bar's round buttons are: its outline clears the bar's line above and the lane names below.
  pill: { minHeight: 44, justifyContent: 'center', maxWidth: '70%', flexShrink: 1, minWidth: 0 },
  pillFace: { minHeight: 34, borderWidth: RING, borderColor: T.line, borderRadius: 999, paddingHorizontal: ringPad(16), justifyContent: 'center', minWidth: 0 },
  pillText: { fontSize: 13, color: T.text },
}));
