import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { dayLabel, shiftPeriod, type View as PlanView } from '@planmind/core';
import { weekRange } from '../dates';
import { useCtx, type PanelContext } from '../store';
import { T, themed } from '../theme';
import { Box, Btn, Dom, FONT, Txt, isWeb } from '../ui';
import { Icon } from '../icons';
import { ListPicker } from '../picker/ListPicker';
import { DateSheet } from '../components/DateSheet';
import { Settings } from './Settings';
import { signOut, accountHref } from '../session';

const MODES: Record<PlanView, string> = { day: 'Daily planner', week: 'Weekly planner', month: 'Monthly planner' };
const BACK_LABEL: Record<PlanView, string> = { day: 'Day', week: 'Week', month: 'Month' };
const CHOOSE: Record<PlanView, string> = { day: 'Choose a date', week: 'Choose a week', month: 'Choose a month' };
export const pillLabel = (view: PlanView, date: string) =>
  view === 'week' ? weekRange(date) : view === 'month' ? dayLabel(date, { month: 'long', year: 'numeric' }) : dayLabel(date, { weekday: 'short', month: 'short', day: 'numeric' });

/** The suite's app bar (identity, Back, the sidebar button, the status, the picker, the account), and on a phone the date toolbar under it. */
export function TopBar({ phone, openDrawer, drawerOpen, topInset }: { phone: boolean; openDrawer: () => void; drawerOpen: boolean; topInset: number }) {
  const ctx = useCtx();
  const status = useCtx(['status']).state.status;
  const [sheet, setSheet] = useState(false);
  const back = ctx.backTo;
  const hidden = ctx.state.sidebar === 'hidden';
  const step = (amount: number) => ctx.go(shiftPeriod(ctx.date, amount, ctx.view));
  return (
    <>
      <Box className={['topbar ms-app-bar', back && 'data-back'].filter(Boolean).join(' ')} role="banner" data={{ back: !!back }} style={[s.bar, { paddingTop: topInset, minHeight: 64 + topInset }]}>
        <View style={[s.brand, phone && { flex: 1 }]}>
          {phone && <Btn id="menu" className="icon-button ms-app-icon mobile-only" label="Open menu" aria={{ controls: 'sidebar', expanded: String(drawerOpen) }} style={s.target} onPress={openDrawer}><Face><Icon name="menu" color={T.dim} /></Face></Btn>}
          {back && <Btn id="back-view" className="back-button ms-app-icon" label={`Back to ${back}`} style={s.target} onPress={() => ctx.goBack()}>
            <Face><Icon name="left" color={T.dim} /></Face><Txt id="back-label" className="sr-only" style={s.srOnly}>{BACK_LABEL[back]}</Txt>
          </Btn>}
          {!phone && <Btn id="sidebar-toggle" className="icon-button ms-app-icon desktop-only" label={hidden ? 'Show sidebar' : 'Hide sidebar'} title={hidden ? 'Show sidebar' : 'Hide sidebar'}
            aria={{ controls: 'sidebar', expanded: String(!hidden) }} style={s.target} onPress={() => ctx.state.setSidebar(hidden ? 'shown' : 'hidden')}><Face><Icon name="sidebar" color={T.dim} /></Face></Btn>}
          <View style={s.heading}>
            <Txt heading={1} className="ms-app-title" style={s.title} numberOfLines={1}>
              {phone ? <Txt className="mobile-only" style={s.title}>PlanMind</Txt> : <Txt id="mode-heading" className="desktop-only" style={s.title}>{MODES[ctx.view]}</Txt>}
            </Txt>
          </View>
        </View>
        <View style={s.actions}>
          <Txt id="sync-status" role="status" style={phone || !isWide() ? s.srOnly : s.status} numberOfLines={1}>{status}</Txt>
          <Box id="picker-slot" className="picker-slot" style={s.pickerSlot}><ListPicker /></Box>
          <AccountMenu ctx={ctx} />
        </View>
      </Box>
      {phone && <Box className="phone-toolbar mobile-only" style={s.toolbar}>
        <Box className="phone-nav" style={s.nav}>
          <Btn id="pill-prev" className="icon-button" label={`Previous ${ctx.view}`} style={s.icon44} onPress={() => step(-1)}><Icon name="left" color={T.dim} /></Btn>
          <Btn id="date-pill" className="date-pill" label={`${pillLabel(ctx.view, ctx.date)}. ${CHOOSE[ctx.view]}`} aria={{ haspopup: 'dialog' }} style={s.pill} onPress={() => setSheet(true)}>
            <Txt style={s.pillText} numberOfLines={1}>{pillLabel(ctx.view, ctx.date)}</Txt>
          </Btn>
          <Dom tag="input" id="pill-date" className="sr-only" type="date" tabIndex={-1} aria-hidden="true" min="2000-01-01" max="2099-12-31" value={ctx.date}
            onChange={(e: { target: HTMLInputElement }) => { if (e.target.value) { ctx.go(e.target.value, true); } }}
            style={{ position: 'absolute', width: 1, height: 1, padding: 0, margin: -1, overflow: 'hidden', clip: 'rect(0,0,0,0)', border: 0 }} />
          <Btn id="pill-next" className="icon-button" label={`Next ${ctx.view}`} style={s.icon44} onPress={() => step(1)}><Icon name="right" color={T.dim} /></Btn>
        </Box>
      </Box>}
      {sheet && <DateSheet close={() => setSheet(false)} />}
    </>
  );
}
const isWide = () => !isWeb || window.innerWidth > 1100;

/** The 32 px round face of a 44 px target. */
function Face({ children }: { children: React.ReactNode }) {
  return <Box className="ms-app-icon-face" style={s.face}>{children}</Box>;
}

/**
 * The account: the name and a chevron in the suite's pill, opening a small menu with Account (in an installed app), Settings and Sign out.
 * Sign out is the suite's: on web a real CSRF form to the account page (index.php names it on #app); in an app, that app session's revocation.
 */
function AccountMenu({ ctx }: { ctx: PanelContext }) {
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState(false);
  const button = useRef<View>(null);
  const me = ctx.lists.find(l => l.id === ctx.me)?.name ?? ctx.me;
  const account = accountHref();
  useEffect(() => {
    if (!isWeb || !open) { return; }
    const away = (e: PointerEvent) => { if (!(e.target as HTMLElement).closest?.('.account-menu')) { setOpen(false); } };
    const key = (e: KeyboardEvent) => {
      const items = [...document.querySelectorAll<HTMLElement>('#account-pop-bar [role=menuitem]')];
      const at = items.indexOf(document.activeElement as HTMLElement);
      if (e.key === 'Escape') { e.preventDefault(); setOpen(false); (button.current as unknown as HTMLElement)?.focus(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); items[(at + 1) % items.length]?.focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); items[(at - 1 + items.length) % items.length]?.focus(); }
      else if (e.key === 'Home') { e.preventDefault(); items[0]?.focus(); }
      else if (e.key === 'End') { e.preventDefault(); items.at(-1)?.focus(); }
      else if (e.key === 'Tab') { setOpen(false); }
    };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', key, true);
    setTimeout(() => document.querySelector<HTMLElement>('#account-pop-bar [role=menuitem]')?.focus(), 0);
    return () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', key, true); };
  }, [open]);
  return (
    <Box className="account" style={s.account}>
      <Box className="account-menu ms-app-user" data={{ where: 'bar' }} style={{ position: 'relative' }}>
        <Btn ref={button} id="account-button-bar" className="account-button ms-app-account" aria={{ haspopup: 'menu', expanded: String(open), controls: 'account-pop-bar' }} style={s.target}
          onPress={() => setOpen(!open)}
          {...(isWeb ? { onKeyDown: (e: any) => { if (e.nativeEvent.key === 'ArrowDown' || e.nativeEvent.key === 'ArrowUp') { e.preventDefault(); setOpen(true); } } } as object : {})}>
          <View style={s.accountFace}>
            <Txt className="account-name ms-app-account-label" style={s.accountLabel} numberOfLines={1}>{me}</Txt>
            <View style={s.caret} />
          </View>
        </Btn>
        {open && <Box id="account-pop-bar" className="account-pop ms-app-menu" role="menu" aria-labelledby="account-button-bar" style={s.menu}>
          {account ? <Btn role="menuitem" className="ms-app-menu-row" tabIndex={-1} style={s.menuRow} onPress={() => { setOpen(false); void openAccount(account); }}><Txt style={s.menuText}>Account</Txt></Btn> : null}
          <Btn role="menuitem" className="ms-app-menu-row" data={{ act: 'settings' }} tabIndex={-1} style={s.menuRow} onPress={() => { setOpen(false); setSettings(true); }}><Txt style={s.menuText}>Settings</Txt></Btn>
          <Btn role="menuitem" className="ms-app-menu-row" tabIndex={-1} style={s.menuRow} onPress={() => { setOpen(false); signOut(ctx.session.csrf); }}><Txt style={s.menuText}>Sign out</Txt></Btn>
        </Box>}
      </Box>
      {settings && <Settings close={() => { setSettings(false); setTimeout(() => (button.current as unknown as HTMLElement | null)?.focus?.(), 0); }} />}
    </Box>
  );
}
async function openAccount(href: string) {
  if (isWeb) { window.location.href = href; return; }
  const { openBrowserAsync } = await import('expo-web-browser');
  await openBrowserAsync(href);
}

const s = themed(() => StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 16, marginBottom: 10, borderBottomWidth: 1, borderBottomColor: T.lineSoft, backgroundColor: T.bg, zIndex: 11 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 0, flexShrink: 1 },
  heading: { minWidth: 0, flexShrink: 1, overflow: 'hidden' },
  title: { fontSize: 24, fontWeight: '800', lineHeight: 28, color: T.text, fontFamily: FONT },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0 },
  status: { fontSize: 11, color: T.dim, maxWidth: 110 },
  srOnly: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', opacity: 0 },
  pickerSlot: { flexDirection: 'row', alignItems: 'center' },
  target: { height: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  face: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, borderColor: T.line, backgroundColor: T.surface, alignItems: 'center', justifyContent: 'center' },
  icon44: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  toolbar: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, minWidth: 0 },
  nav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minWidth: 0, width: '100%' },
  pill: { borderWidth: 1, borderColor: T.line, borderRadius: 10, paddingVertical: 6, paddingHorizontal: 12, minHeight: 44, justifyContent: 'center', maxWidth: '70%' },
  pillText: { fontSize: 13, color: T.text },
  account: { flexDirection: 'row', alignItems: 'center' },
  accountFace: { flexDirection: 'row', alignItems: 'center', gap: 7, height: 32, minWidth: 32, paddingHorizontal: 10, borderWidth: 2, borderColor: T.accent, borderRadius: 999, backgroundColor: T.surface },
  accountLabel: { maxWidth: 96, fontSize: 14, fontWeight: '600', color: T.text },
  caret: { width: 7, height: 7, borderRightWidth: 1.5, borderBottomWidth: 1.5, borderColor: T.dim, transform: [{ translateY: -2 }, { rotate: '45deg' }] },
  menu: { position: 'absolute', right: 0, top: 50, zIndex: 90, width: 216, padding: 4, borderWidth: 1, borderColor: T.line, borderRadius: 12, backgroundColor: T.surface, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 24, shadowOffset: { width: 0, height: 8 } },
  menuRow: { flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 8 },
  menuText: { fontSize: 14, fontWeight: '600', color: T.text },
}));
