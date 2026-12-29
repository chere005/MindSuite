import { RING, ringPad } from '../ring';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { dayLabel, monthChoreGrid, periodStart, shiftPeriod, weekLetter, SESSION_ENDED, SIGN_IN, SIGN_IN_AGAIN, type View as PlanView } from '@planmind/core';
import { weekRange } from '../dates';
import { encodePlace } from '../place';
import { handsOn, onHandsOff } from '../inplace/quiet';
import { setPhoneWidth, useCtx, type PanelContext } from '../store';
import { T, themed } from '../theme';
import { ui, useUi } from '../ui-state';
import { Box, Btn, Dom, FONT, Txt, isWeb } from '../ui';
import { Icon } from '../icons';
import { cls } from '../web';
import { Sidebar, drawerWidth } from './Sidebar';
import { useDrawerSwipe } from './drawerSwipe';
import { useSidebarWidth } from './sidebar-width';
import { TopBar } from './TopBar';
import { DayPanel } from '../panels/DayPanel';
import { WeekPanel } from '../panels/WeekPanel';
import { MonthPanel } from '../panels/MonthPanel';
import { ChoresView } from '../panels/chores/ChoresView';
import { heldWords, rescueMessage, rescueWords } from '../panels/unsent';

/** The small line and the heading above the panel: the desktop page header, and screen-reader text on a phone. */
export function headings(view: PlanView, date: string, today: string): { eyebrow: string; title: string } {
  if (view === 'week') { return { eyebrow: `${weekRange(date, ' – ')} · ${date.slice(0, 4)} · Mon to Sun`, title: date === periodStart(today, 'week') ? 'This week' : weekRange(date) }; }
  if (view === 'month') { return { eyebrow: date.slice(0, 4), title: dayLabel(date, { month: 'long' }) }; }
  return { eyebrow: dayLabel(date, { month: 'long', day: 'numeric', year: 'numeric' }), title: date === today ? 'Today' : dayLabel(date, { weekday: 'long' }) };
}
function choresEyebrow(ctx: PanelContext, eyebrow: string): string {
  if (ctx.view !== 'month') { return `${eyebrow} · Week ${weekLetter(ctx.date, ctx.session.rhythm.anchor)}`; }
  const { done, total } = monthChoreGrid(ctx.choreInput, ctx.date);
  return total ? `${eyebrow} · ${done} of ${total} done` : eyebrow;
}

/** The live region's words: emptied first, so the same words said twice are read twice. */
let sayNow: (message: string) => void = () => {};
export const announce = (message: string) => sayNow(message);

/** The whole signed-in page: the sidebar (a drawer on a phone), the top bar, the page header, the banner and the open period's panel. */
export function Shell() {
  const ctx = useCtx();
  useUi();
  const { width } = useWindowDimensions();
  const phone = setPhoneWidth(width);
  const insets = useSafeAreaInsets();
  const [drawer, setDrawer] = useState(false);
  // One function for the life of the shell: the drawer's focus effect runs again whenever it changes.
  const closeDrawer = useCallback(() => setDrawer(false), []);
  const [live, setLive] = useState('');
  useEffect(() => { sayNow = (m: string) => { setLive(''); setTimeout(() => setLive(m), 50); }; return () => { sayNow = () => {}; }; }, []);
  // A page that reloaded itself with Chores on at phone width was on the phone's own tab.
  useEffect(() => { if (ctx.state.chores && phone) { ctx.state.setChores(true, true); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Widening past the phone breakpoint closes the drawer.
  useEffect(() => { if (!phone && drawer) { setDrawer(false); } }, [phone, drawer]);
  // On a phone a finger pulls the drawer out from the left edge and pushes it back.
  const swipe = useDrawerSwipe({ enabled: phone, open: drawer, setOpen: setDrawer, width: drawerWidth(width) });
  // Words whose item or list someone deleted are moved to where they can be saved, before the panels draw the change (panels/unsent.ts).
  useEffect(() => {
    const rescue = () => { const message = rescueMessage(rescueWords(ctx)); if (message) { ctx.report(message); } };
    rescue();
    return ctx.state.subscribe(change => { if (change === 'data') { rescue(); } });
  }, [ctx]);
  useEffect(() => { const stop = ctx.state.start(); return stop; }, [ctx]);
  useReleaseReload(ctx);
  useLeaveWarning(ctx);

  const choresPage = ctx.choresPage;
  const panel = choresPage ? <ChoresView /> : ctx.view === 'day' ? <DayPanel /> : ctx.view === 'week' ? <WeekPanel /> : <MonthPanel />;
  const { eyebrow, title } = headings(ctx.view, ctx.date, ctx.today);
  const collapsed = !phone && ctx.state.sidebar === 'hidden';
  const sideWidth = useSidebarWidth(width);
  const week = !choresPage && ctx.view === 'week';
  const gutter = week ? Math.min(36, Math.max(16, width * 0.025)) : width <= 1000 ? 30 : 48;
  const step = (amount: number) => ctx.go(shiftPeriod(ctx.date, amount, ctx.view));

  return (
    <Box id="shell" className={['shell', collapsed && 'sidebar-collapsed', drawer && 'drawer-open'].filter(Boolean).join(' ')} style={[s.root, { paddingBottom: 0 }]} {...swipe.panHandlers}>
      <Sidebar phone={phone} open={drawer} close={closeDrawer} collapsed={collapsed} slide={swipe.x} shown={swipe.shown} />
      <Box id="content" className="content" style={[s.content, !phone && !collapsed && { marginLeft: sideWidth }]}
        {...(isWeb && drawer ? { inert: '' } as object : {})} aria-hidden={drawer || undefined}>
        <TopBar phone={phone} openDrawer={() => setDrawer(true)} drawerOpen={drawer} topInset={insets.top} />
        <Box className="page" role="region" aria-labelledby="day-title" style={[s.page, phone ? s.pagePhone : [s.pageDesk, { paddingHorizontal: gutter }]]}>
          <Box className="page-header" style={phone ? s.srOnly : s.header}>
            <Box className="titles" style={s.titles}>
              <Txt id="day-title" heading={1} style={s.h1} numberOfLines={1}>{title}</Txt>
              <Txt id="full-date" className="eyebrow" style={s.eyebrow} numberOfLines={1}>{choresPage ? choresEyebrow(ctx, eyebrow) : eyebrow}</Txt>
            </Box>
            {/* On a phone the actions stay in the page, not drawn (the DOM app's display:none): #jump-date still holds the open date. */}
            <Box className="header-actions" style={[s.actions, phone && s.gone]}>
              <Btn id="prev-day" className="icon-button" label={`Previous ${ctx.view}`} style={s.headBtn} onPress={() => step(-1)}><Icon name="left" color={T.dim} /></Btn>
              <Box className="date-jump" style={s.headBtn} {...(isWeb ? { title: 'Jump to date' } as object : {})}>
                <Icon name="calendar" color={T.muted} />
                <Dom tag="input" id="jump-date" type="date" aria-label="Jump to date" min="2000-01-01" max="2099-12-31" value={ctx.date}
                  onChange={(e: { target: HTMLInputElement }) => { if (e.target.value) { ctx.go(e.target.value, true); } }}
                  style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0, cursor: 'pointer', border: 0, padding: 0 }} />
              </Box>
              <Btn id="next-day" className="icon-button" label={`Next ${ctx.view}`} style={s.headBtn} onPress={() => step(1)}><Icon name="right" color={T.dim} /></Btn>
            </Box>
          </Box>
          <Banner phone={phone} />
          <Box id="period-panel" className={ctx.view === 'month' ? 'period-panel wide-month' : 'period-panel'} data={{ view: ctx.view }} style={[s.panel, !phone && s.panelDesk]}>
            {panel}
          </Box>
          <Txt id="live" className="sr-only" role="status" aria-live="polite" style={s.srOnly}>{live}</Txt>
        </Box>
      </Box>
    </Box>
  );
}

/** A toast over the page: it takes no height, so the panel keeps its size and a refused save never moves anything. */
function Banner({ phone }: { phone: boolean }) {
  const ctx = useCtx(['status', 'data', 'busy', 'closed']);
  const message = ctx.state.error;
  // On a phone the banner lies over the date toolbar's date and its arrows, under the bar's menu and picker (#146), and ends before the AM/PM switch: it, the lane
  // names and the panel stay in sight, and nothing moves. Its place is that stretch of the toolbar as drawn now (the DOM app's seatBanner).
  const slot = useRef<View>(null);
  const [seat, setSeat] = useState<{ top: number; left: number; right: number } | null>(null);
  useLayoutEffect(() => {
    if (!isWeb || !phone || !message) { setSeat(null); return; }
    const place = () => {
      const nav = document.querySelector<HTMLElement>('.phone-nav'), half = nav?.querySelector<HTMLElement>('.day-half'), here = slot.current as unknown as HTMLElement | null;
      if (!nav || !here || !nav.getClientRects().length) { setSeat(null); return; }
      const n = nav.getBoundingClientRect(), p = here.getBoundingClientRect();
      const next = { top: Math.round(n.top - p.top), left: Math.round(n.left - p.left), right: Math.round(p.right - (half ? half.getBoundingClientRect().left - 6 : n.right)) };
      setSeat(was => (was && was.top === next.top && was.left === next.left && was.right === next.right ? was : next));
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [phone, message]);
  return (
    <View ref={slot} style={s.bannerSlot}>
      {/* Always on the page (hidden while there is nothing to say), as the DOM app's #error was: a refusal taken back leaves it empty. */}
      <Box id="error" className="error-banner" role="alert" style={[s.banner, phone ? s.bannerPhone : s.bannerDesk, phone && seat, !message && { display: 'none' }]}>
        <Txt id="error-message" style={[s.bannerText, phone && s.bannerTextPhone]}>{message}</Txt>
        <Btn id="refresh" className="text-button" style={[s.refresh, phone && s.refreshPhone]} onPress={() => { ctx.state.dismissError(); void ctx.state.refresh(); }}><Txt style={s.refreshText}>Refresh</Txt></Btn>
      </Box>
    </View>
  );
}

/**
 * The host serves another release than this page started under: load it at a quiet moment (web only; an installed app updates through
 * its store). Waits while a field has the focus, a write is in flight or waiting, an edit or dialog is open, or unsent words are held.
 */
function useReleaseReload(ctx: PanelContext) {
  const ref = useRef(ctx); ref.current = ctx;
  // Words held by a view that is not on screen count too (panels/unsent.ts): registered once, never with a panel that may unmount.
  useEffect(() => ui.unsent(() => heldWords(ref.current)), []);
  useEffect(() => {
    if (!isWeb) { return; }
    const check = () => {
      const c = ref.current, st = c.state;
      if (!st.alive || !st.newRelease) { return; }
      const active = document.activeElement as HTMLElement | null;
      const typing = !!active && (active.tagName === 'TEXTAREA' || (active.tagName === 'INPUT' && !/^(checkbox|radio|button|submit|reset)$/.test((active as HTMLInputElement).type)) || active.isContentEditable);
      if (st.writing || typing || handsOn() || document.querySelector('[data-ip=text], [role=dialog][aria-modal=true], .manager-page') || ui.anyUnsent()) { return; }
      const place = { view: c.view, date: c.date, chores: c.chores, back: c.backTo, tab: c.choresPage ? null : ui.tab(c.view) };
      try { history.replaceState(null, '', encodePlace(place)); } catch { /* starts on today */ }
      location.reload();
    };
    const off = ref.current.state.subscribe(() => setTimeout(check, 0));
    const t = setInterval(check, 2000);
    // The focus leaving a field is looked at once it has landed (during focusout nothing has the focus yet, as between two fields).
    const later = () => setTimeout(check, 0);
    document.addEventListener('focusout', later);
    const offHands = onHandsOff(later);
    return () => { off(); offHands(); clearInterval(t); document.removeEventListener('focusout', later); };
  }, []);
}

/** Leaving warns only for unsent words. */
function useLeaveWarning(ctx: PanelContext) {
  useEffect(() => {
    if (!isWeb) { return; }
    const before = (e: BeforeUnloadEvent) => { if (ui.anyUnsent() || ctx.state.writing) { e.preventDefault(); e.returnValue = ''; } };
    const shown = (e: PageTransitionEvent) => { if (e.persisted) { location.reload(); } };
    window.addEventListener('beforeunload', before);
    window.addEventListener('pageshow', shown);
    return () => { window.removeEventListener('beforeunload', before); window.removeEventListener('pageshow', shown); };
  }, [ctx]);
}

/** The screens a signed-in person is not on: closed (signed out elsewhere) and unavailable. */
export function Closed({ kind, onRetry }: { kind: 'closed' | 'unavailable'; onRetry: () => void }) {
  return (
    <Box className="login" role="main" style={s.login}>
      <Txt heading={1} style={s.loginH1}>{kind === 'closed' ? SIGN_IN_AGAIN : 'Unable to open your day'}</Txt>
      <Txt className="dim" style={s.dim}>{kind === 'closed' ? SESSION_ENDED : 'Your saved list is preserved. Reconnect and try again.'}</Txt>
      <Btn className="primary" role="link" style={s.primary} onPress={onRetry}><Txt style={s.primaryText}>{kind === 'closed' ? SIGN_IN : 'Try again'}</Txt></Btn>
    </Box>
  );
}

export const shellStyles = themed(() => StyleSheet.create({
  srOnly: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', opacity: 0 },
}));

const s = themed(() => StyleSheet.create({
  root: { flex: 1, flexDirection: 'row', backgroundColor: T.bg, minHeight: 0 },
  content: { flex: 1, flexDirection: 'column', minWidth: 0, minHeight: 0 },
  page: { flex: 1, minHeight: 0, flexDirection: 'column', width: '100%' },
  pageDesk: { paddingBottom: 10 },
  pagePhone: { position: 'relative' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, gap: 10 },
  titles: { flexDirection: 'row', alignItems: 'baseline', gap: 12, minWidth: 0, flexShrink: 1 },
  h1: { fontSize: 24, lineHeight: 29, letterSpacing: -0.6, fontWeight: '500', color: T.text, fontFamily: FONT },
  eyebrow: { fontSize: 12, fontWeight: '500', color: T.dim, flexShrink: 1 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  gone: { display: 'none' },
  headBtn: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', position: 'relative' },
  // The DOM app's shell.css: a window too short for the panel scrolls the panel host, never the page.
  panel: { position: 'relative', flex: 1, minHeight: 0, ...(isWeb ? { overflowY: 'auto', overflowX: 'hidden' } as object : {}) },
  // The host clips what it scrolls, and the Schedule's pills stand at its very top: their focus ring (3px out) was cut off there. The host
  // reaches 4px up into the header's 8px margin and pads the same back, so nothing in it moves and the ring has its room.
  panelDesk: isWeb ? { paddingTop: 4, marginTop: -4 } : {},
  srOnly: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', opacity: 0 },
  bannerSlot: { position: 'relative', height: 0, zIndex: 5 },
  banner: { position: 'absolute', flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: T.surface, borderWidth: RING, borderColor: T.line, borderRadius: 8, paddingHorizontal: ringPad(15), paddingVertical: ringPad(8), shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 22, shadowOffset: { width: 0, height: 6 } },
  bannerDesk: { top: -48, left: 0, right: 3 * 32 + 6 + 12, minHeight: 40, paddingVertical: ringPad(4), paddingHorizontal: ringPad(12) },
  bannerPhone: { top: 6, left: 10, right: 10, minHeight: 44, borderRadius: 12, paddingLeft: ringPad(12), paddingRight: ringPad(4), paddingVertical: ringPad(3), gap: 6 },
  bannerText: { flex: 1, color: '#f29090', fontSize: 13, lineHeight: 18 },
  refresh: { marginLeft: 'auto', minHeight: 32, paddingHorizontal: 5, justifyContent: 'center' },
  refreshText: { color: T.text, fontSize: 12 },
  // The DOM app's phone banner: 12px words on 1.3 lines, a 38px Refresh, so it stays one toolbar high.
  bannerTextPhone: { fontSize: 12, lineHeight: 15.6 },
  refreshPhone: { flexShrink: 0, minHeight: 38, paddingHorizontal: 8 },
  login: { maxWidth: 350, width: '100%', marginHorizontal: 'auto', marginTop: 120, padding: 24, alignItems: 'center' },
  loginH1: { fontSize: 31, letterSpacing: -0.8, fontWeight: '500', marginBottom: 10 },
  dim: { color: T.dim, fontSize: 14, lineHeight: 22, textAlign: 'center' },
  primary: { marginTop: 22, minHeight: 42, paddingHorizontal: 20, borderRadius: 999, backgroundColor: T.accent, alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: T.accentInk, fontWeight: '600', fontSize: 14 },
}));
void ScrollView; void cls;
