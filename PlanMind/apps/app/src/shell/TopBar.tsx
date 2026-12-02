import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { dayLabel, shiftPeriod, type View as PlanView } from '@planmind/core';
import { weekRange } from '../dates';
import { useCtx, type PanelContext } from '../store';
import { T, themed } from '../theme';
import { Box, Btn, Dom, FONT, Txt, focusSoon, isWeb } from '../ui';
import { Icon } from '../icons';
import { ListPicker } from '../picker/ListPicker';
import { DateSheet } from '../components/DateSheet';
import { Settings } from './Settings';
import { signOut, accountHref, webSignOutForm } from '../session';
import { SIGN_OUT } from '@planmind/core';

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
          {back && <Btn id="back-view" className="back-button ms-app-icon" label={`Back to ${back}`} style={s.target} onPress={() => {
            ctx.goBack();
            // The Back that had the focus is gone: the keyboard goes to the date pill on a phone, the sidebar button on a desktop.
            focusSoon(() => document.getElementById(phone ? 'date-pill' : 'sidebar-toggle'));
          }}>
            <Face><Icon name="left" color={T.dim} /></Face><Txt id="back-label" className="sr-only" style={s.srOnly}>{BACK_LABEL[back]}</Txt>
          </Btn>}
          {!phone && <Btn id="sidebar-toggle" className="icon-button ms-app-icon desktop-only" label={hidden ? 'Show sidebar' : 'Hide sidebar'} title={hidden ? 'Show sidebar' : 'Hide sidebar'}
            aria={{ controls: 'sidebar', expanded: String(!hidden) }} style={s.target} onPress={() => ctx.state.setSidebar(hidden ? 'shown' : 'hidden')}><Face><Icon name="sidebar" color={T.dim} /></Face></Btn>}
          <View style={s.heading}>
            <Txt heading={1} className="ms-app-title" style={s.title} numberOfLines={1}>
              {phone ? <Txt className="mobile-only" style={[s.title, s.titleClip]}>PlanMind</Txt> : <Txt id="mode-heading" className="desktop-only" style={s.title}>{MODES[ctx.view]}</Txt>}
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
          <Dom tag="input" id="pill-date" className="sr-only" type="date" tabIndex={-1} aria-hidden={true} min="2000-01-01" max="2099-12-31" value={ctx.date}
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
/**
 * Whether a containing suite (MindSuite Desktop) owns identity: it marks the page's root `data-ms-account-managed="true"`. The app then keeps
 * its own settings and drops its Account and Sign out rows; the button reads "Settings" (named "App settings"), as the suite top bar canon does.
 * Presentation only: the marker never grants identity or permissions.
 */
function useAccountManaged(): boolean {
  const read = () => isWeb && document.documentElement.getAttribute('data-ms-account-managed') === 'true';
  const [managed, setManaged] = useState(read);
  useEffect(() => {
    if (!isWeb) { return; }
    const watch = new MutationObserver(() => setManaged(read()));
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-ms-account-managed'] });
    setManaged(read());
    return () => watch.disconnect();
  }, []);
  return managed;
}

function AccountMenu({ ctx }: { ctx: PanelContext }) {
  const managed = useAccountManaged();
  const [open, setOpen] = useState<false | 'first' | 'last' | 'none'>(false);
  const [settings, setSettings] = useState(false);
  const button = useRef<View>(null);
  const me = ctx.lists.find(l => l.id === ctx.me)?.name ?? ctx.me;
  const account = managed ? null : accountHref();
  const out = isWeb ? webSignOutForm() : null;
  // At once, as the DOM app did (a key pressed right after Escape lands on the button), and again after the draw that removes the menu.
  const focusButton = () => { const b = () => (button.current as unknown as HTMLElement | null)?.focus?.(); b(); setTimeout(b, 0); };
  // The closed button: Down opens on the first item, Up on the last (react-native-web's Pressable keeps its own keydown).
  useEffect(() => {
    if (!isWeb || open) { return; }
    const key = (e: KeyboardEvent) => {
      if (document.activeElement !== (button.current as unknown as HTMLElement | null)) { return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setOpen(e.key === 'ArrowUp' ? 'last' : 'first'); }
    };
    document.addEventListener('keydown', key, true);
    return () => document.removeEventListener('keydown', key, true);
  }, [open]);
  useEffect(() => {
    if (!isWeb || !open) { return; }
    const items = () => Array.from(document.querySelectorAll<HTMLElement>('#account-pop-bar [role=menuitem]'));
    const away = (e: PointerEvent) => { if (!(e.target as HTMLElement).closest?.('.account-menu')) { setOpen(false); } };
    const key = (e: KeyboardEvent) => {
      const list = items(), at = list.indexOf(document.activeElement as HTMLElement);
      if (!(document.activeElement as HTMLElement | null)?.closest?.('.account-menu')) { return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); focusButton(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); list[(at + 1) % list.length]?.focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); list[(at - 1 + list.length) % list.length]?.focus(); }
      else if (e.key === 'Home') { e.preventDefault(); list[0]?.focus(); }
      else if (e.key === 'End') { e.preventDefault(); list.at(-1)?.focus(); }
      else if (e.key === 'Tab') { setOpen(false); (button.current as unknown as HTMLElement | null)?.focus(); }
    };
    const leave = (e: FocusEvent) => { const to = e.relatedTarget as HTMLElement | null; if (to && !to.closest('.account-menu')) { setOpen(false); } };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', key, true);
    document.addEventListener('focusout', leave, true);
    if (open !== 'none') { focusSoon(() => { const list = items(); return open === 'last' ? list.at(-1) : list[0]; }); }
    return () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', key, true); document.removeEventListener('focusout', leave, true); };
  }, [open]);
  const row = { minHeight: 44, height: 44, boxSizing: 'border-box', display: 'flex', alignItems: 'center', width: '100%', margin: 0, paddingTop: 8, paddingBottom: 8, paddingLeft: 12, paddingRight: 12, borderWidth: 0, borderRadius: 8, backgroundColor: 'transparent', color: T.text, fontFamily: FONT, fontSize: 14, fontWeight: 600, textAlign: 'left', textDecoration: 'none', cursor: 'pointer' };
  return (
    <Box className="account" style={s.account}>
      <Box className="account-menu ms-app-user" data={{ where: 'bar' }} style={{ position: 'relative' }}>
        <Btn ref={button} id="account-button-bar" className="account-button ms-app-account" aria={{ haspopup: 'menu', expanded: String(!!open), controls: 'account-pop-bar' }} label={managed ? 'App settings' : undefined} style={s.target}
          onPress={() => setOpen(open ? false : 'first')}
          {...(isWeb ? { onKeyDown: (e: any) => {
            const k = e.nativeEvent.key;
            if (k === 'ArrowDown' || k === 'ArrowUp') { e.preventDefault(); setOpen(k === 'ArrowUp' ? 'last' : 'first'); }
            else if (k === 'Escape' && open) { e.preventDefault(); setOpen(false); }
          } } as object : {})}>
          <Box className="ms-app-account-face" style={s.accountFace}>
            <Box className="account-who" style={s.who}>
              {managed
                ? <Txt style={s.accountLabel}>Settings</Txt>
                : <Txt className="account-name ms-app-account-label" style={s.accountLabel} numberOfLines={1}>{me}</Txt>}
            </Box>
            <Box className="account-chevron ms-app-caret" aria-hidden style={s.caret} />
          </Box>
        </Btn>
        {open && <Box id="account-pop-bar" className="account-pop ms-app-menu" role="menu" aria-labelledby="account-button-bar" style={s.menu}>
          {account ? (isWeb
            ? <Dom tag="a" className="ms-app-menu-row" href={account} role="menuitem" tabIndex={-1} style={row}>Account</Dom>
            : <Btn role="menuitem" style={s.menuRow} onPress={() => { setOpen(false); void openAccount(account); }}><Txt style={s.menuText}>Account</Txt></Btn>) : null}
          <Btn role="menuitem" className="ms-app-menu-row" data={{ act: 'settings' }} tabIndex={-1} style={s.menuRow} onPress={() => { setOpen(false); setSettings(true); }}><Txt style={s.menuText}>Settings</Txt></Btn>
          {managed ? null : isWeb
            ? <Dom tag="form" method="post" action={out?.action} className="logout" role="none" style={{ margin: 0, padding: 0 }}>
                <Dom tag="input" name="action" type="hidden" value={out?.op ?? 'logout'} readOnly />
                {out?.next ? <Dom tag="input" name="next" type="hidden" value={out.next} readOnly /> : null}
                <Dom tag="input" name="csrf" type="hidden" value={ctx.session.csrf} readOnly />
                <Dom tag="button" className="ms-app-menu-row" type="submit" role="menuitem" tabIndex={-1} style={row} data-ms-account-action="signout">{SIGN_OUT}</Dom>
              </Dom>
            : <Btn role="menuitem" style={s.menuRow} onPress={() => { setOpen(false); signOut(ctx.session.csrf); }}><Txt style={s.menuText}>{SIGN_OUT}</Txt></Btn>}
        </Box>}
      </Box>
      {settings && <Settings close={() => { setSettings(false); focusButton(); }} />}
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
  // A block of its own, so a narrow bar ends the name in the shared ellipsis instead of cutting it mid-letter.
  titleClip: (isWeb ? { display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } : {}) as object,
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
  who: { flexDirection: 'row', alignItems: 'center', gap: 7, minWidth: 0, flexShrink: 1 },
  accountFace: { flexDirection: 'row', alignItems: 'center', gap: 7, height: 32, minWidth: 32, paddingHorizontal: 10, borderWidth: 2, borderColor: T.accent, borderRadius: 999, backgroundColor: T.surface },
  accountLabel: { maxWidth: 96, fontSize: 14, fontWeight: '600', color: T.text },
  caret: { width: 7, height: 7, borderRightWidth: 1.5, borderBottomWidth: 1.5, borderColor: T.dim, transform: [{ translateY: -2 }, { rotate: '45deg' }] },
  menu: { position: 'absolute', right: 0, top: 50, maxHeight: Platform.OS === 'web' ? ('calc(100dvh - 80px)' as unknown as number) : undefined, overflow: 'scroll' as 'hidden', zIndex: 90, width: 216, padding: 4, borderWidth: 1, borderColor: T.line, borderRadius: 12, backgroundColor: T.surface, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 24, shadowOffset: { width: 0, height: 8 } },
  menuRow: { flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 8 },
  menuText: { fontSize: 14, fontWeight: '600', color: T.text },
}));
