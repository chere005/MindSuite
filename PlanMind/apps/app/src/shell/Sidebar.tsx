import { useEffect, useRef } from 'react';
import { Animated, Image, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { dayLabel, isSolo, people, periodStart, periodWindow, type View as PlanView } from '@planmind/core';
import { monthShort, weekRange } from '../dates';
import { useCtx } from '../store';
import { T, themed } from '../theme';
import { ui, useUi } from '../ui-state';
import { Box, Btn, FONT, Txt, focusSoon, isWeb } from '../ui';
import { Icon } from '../icons';
import { announce } from './Shell';
import { SidebarGrip } from './SidebarGrip';
import { useSidebarWidth } from './sidebar-width';

const HEADINGS = { day: 'Your days', week: 'Monday–Sunday', month: 'Your months' } as const;
const VIEWS: PlanView[] = ['month', 'week', 'day'];
const LOGO = require('../../assets/icon.png');
/** The phone drawer's width in px for a window `width` wide (s.drawer: 86%, at most 290). */
export const drawerWidth = (width: number) => Math.min(width * 0.86, 290);

/**
 * The sidebar: the view switch, the month and its Today, the 15-row date list, the phone's Day schedule choices and the two people.
 * On a desktop it stands at the left (hidden by the top bar's button); on a phone it is the drawer that slides over the page.
 */
export function Sidebar({ phone, open, close, collapsed = false, slide, shown: drawn }: {
  phone: boolean; open: boolean; close: () => void; collapsed?: boolean;
  /** The drawer layer's translateX (drawerSwipe.ts), and whether it is drawn (a finger has it, or it is still sliding shut). */
  slide?: Animated.Value; shown?: boolean;
}) {
  const ctx = useCtx();
  const tools = useUi();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const sideWidth = useSidebarWidth(width);
  const list = useRef<ScrollView>(null);
  const rowY = useRef<Record<string, number>>({});
  const { view, date, center, today } = ctx;
  const { owner, partner } = people();
  // A solo planner shows just its one name.
  const footer = (isSolo() ? [owner] : [owner, partner]).map(id => ctx.lists.find(l => l.id === id)?.name ?? '').join(' & ');
  const scrollToSelected = () => {
    const y = rowY.current[date];
    if (y !== undefined) { list.current?.scrollTo({ y: Math.max(0, y - 120), animated: false }); }
  };
  // As soon as it is drawn (a finger pulling it out included), the open date is in view.
  useEffect(() => { if (!phone || open || drawn) { setTimeout(scrollToSelected, 0); } }, [open, drawn, phone, view]); // eslint-disable-line react-hooks/exhaustive-deps
  const isOpen = useRef(open);
  isOpen.current = open;
  // Escape closes the drawer (a dialog over it takes its own Escape).
  useEffect(() => {
    if (!isWeb || !open) { return; }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('[role=dialog][aria-modal=true]:not(#sidebar)')) { e.preventDefault(); close(); } };
    document.addEventListener('keydown', key);
    // Not if it has shut again by then (it is still drawn while it slides away).
    focusSoon(() => isOpen.current ? document.getElementById('drawer-close') : null);
    return () => { document.removeEventListener('keydown', key); (document.getElementById('menu') as HTMLElement | null)?.focus(); };
  }, [open, close]);

  // Hidden by the top bar's button (a desktop): gone, not moved; focus that was inside it goes to that button.
  useEffect(() => {
    if (!isWeb || !collapsed) { return; }
    if (document.activeElement?.closest('#sidebar')) { (document.getElementById('sidebar-toggle') as HTMLElement | null)?.focus(); }
  }, [collapsed]);
  const showTools = phone && view === 'day' && !ctx.choresPage && ui.tab('day') === 'schedule';
  const rows = periodWindow(center, view).map(d => {
    const current = d === periodStart(today, view), year = d.slice(0, 4);
    const label = view === 'week' ? `${weekRange(d)}, ${year}, Monday to Sunday${current ? ', This week' : ''}`
      : view === 'month' ? dayLabel(d, { month: 'long', year: 'numeric' }) + (current ? ', This month' : '')
      : dayLabel(d, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) + (current ? ', Today' : '');
    const number = view === 'month' ? d.slice(5, 7) : d.slice(-2);
    const name = view === 'week' ? weekRange(d) : view === 'month' ? monthShort(d) : current ? 'Today' : dayLabel(d, { weekday: 'long' });
    const selected = d === date;
    return (
      <Btn key={d} className={selected ? 'date-row selected' : 'date-row'} data={{ date: d }} label={label} aria={{ current: selected ? 'date' : 'false' }}
        style={[s.row, phone && s.rowPhone, selected && s.rowSelected]} onLayout={e => { rowY.current[d] = e.nativeEvent.layout.y; }}
        onPress={() => { ctx.go(d); close(); }}>
        {selected && <View style={s.rowMark} />}
        <Txt className="date-number" style={s.num}>{number}</Txt>
        <Txt className="date-label" style={s.rowLabel} numberOfLines={1}>{name}</Txt>
      </Btn>
    );
  });

  const body = (
    <Box id="sidebar" className="sidebar" aria-label="Menu" {...(phone && open ? { role: 'dialog', 'aria-modal': true } : {})}
      style={[s.side, phone ? [s.drawer, { paddingTop: insets.top }] : s.fixed, !phone && { width: sideWidth }, !phone && collapsed && s.closed]}>
      <Box className="sidebar-brand" style={s.brand}>
        <Image source={LOGO} style={s.logo} accessibilityIgnoresInvertColors />
        <Txt style={s.brandText}>PlanMind</Txt>
        {phone && <Btn id="drawer-close" className="icon-button mobile-only" label="Close menu" style={[s.icon44, { marginLeft: 'auto' }]} onPress={close}><Icon name="close" color={T.dim} /></Btn>}
      </Box>
      <Box className="view-switch" role="group" aria-label="Planner view" style={s.switch}>
        {VIEWS.map(v => (
          <Btn key={v} data={{ view: v }} aria={{ pressed: String(view === v) }} style={[s.switchBtn, phone && { minHeight: 44 }, view === v && s.switchOn]} onPress={() => ctx.setView(v)}>
            <Txt style={[s.switchText, view === v && { color: T.text }]}>{v === 'month' ? 'Month' : v === 'week' ? 'Week' : 'Day'}</Txt>
          </Btn>
        ))}
      </Box>
      <View style={s.heading}>
        <Txt id="month-label" style={s.headingText}>{dayLabel(center, { month: 'long', year: 'numeric' })}</Txt>
        <Btn id="today" className="quiet-button" style={[s.quiet, phone && { minHeight: 44 }]} onPress={() => { ctx.go(ctx.today, true); setTimeout(scrollToSelected, 0); }}><Txt style={s.quietText}>Today</Txt></Btn>
      </View>
      <View style={s.weekNav}>
        <Btn id="earlier" className="icon-button" label="Earlier dates" style={phone ? s.icon44 : s.icon32} onPress={() => ctx.state.shiftCenter(-7)}><Icon name="left" color={T.dim} /></Btn>
        <Txt id="dates-heading" style={s.datesHeading}>{HEADINGS[view]}</Txt>
        <Btn id="later" className="icon-button" label="Later dates" style={phone ? s.icon44 : s.icon32} onPress={() => ctx.state.shiftCenter(7)}><Icon name="right" color={T.dim} /></Btn>
      </View>
      <ScrollView ref={list} style={s.dates} contentContainerStyle={{ paddingVertical: 2 }} {...(isWeb ? { id: 'dates', role: 'navigation', 'aria-label': 'Choose a day' } as object : {})}>
        {rows}
      </ScrollView>
      {showTools && <Box id="day-tools" className="drawer-day" role="group" aria-label="Schedule" style={s.tools}>
        <Txt className="drawer-day-label" style={s.headingText}>Schedule</Txt>
        <Box className="view-switch" role="group" aria-label="Part of the day" style={[s.switch, { marginBottom: 2 }]}>
          {(['am', 'pm'] as const).map(h => (
            <Btn key={h} data={{ half: h }} aria={{ pressed: String(tools.half === h) }} style={[s.switchBtn, { minHeight: 44 }, tools.half === h && s.switchOn]}
              onPress={() => { close(); ui.setHalf(h); announce(`${h === 'pm' ? 'PM' : 'AM'}: the schedule shows ${h === 'pm' ? '9p to 7a' : '7a to 9p'}.`); }}>
              <Txt style={[s.switchText, { fontSize: 13 }, tools.half === h && { color: T.text }]}>{h.toUpperCase()}</Txt>
            </Btn>
          ))}
        </Box>
        <Btn id="calmind-switch" className="drawer-switch" role="switch" aria={{ checked: String(!ctx.state.calmindHidden) }} style={s.drawerSwitch}
          onPress={() => { const next = ctx.state.calmindHidden; close(); void ctx.state.setCalmindHidden(!ctx.state.calmindHidden); announce(`CalMind events ${next ? 'shown' : 'hidden'}.`); }}>
          <Icon name="calmind" color={T.dim} />
          <Txt className="drawer-switch-label" style={[s.quietText, { flex: 1, fontSize: 13 }]}>CalMind events</Txt>
          <View style={[s.toggle, !ctx.state.calmindHidden && s.toggleOn]}><View style={[s.knob, !ctx.state.calmindHidden && s.knobOn]} /></View>
        </Btn>
      </Box>}
      <Box className="sidebar-footer" style={[s.footer, { paddingBottom: Math.max(14, insets.bottom) }]}>
        <Box className="private-dot" style={s.privateDot} />
        <Txt style={s.footerText}>{footer}</Txt>
      </Box>
      {!phone && isWeb && <SidebarGrip width={sideWidth} windowWidth={width} />}
    </Box>
  );
  if (!phone) { return body; }
  const shown = open || !!drawn;
  const w = drawerWidth(width);
  return (
    <View style={[StyleSheet.absoluteFill, { zIndex: 20 }, !shown && s.closed]} pointerEvents={open ? 'box-none' : 'none'} aria-hidden={!open || undefined}>
      {shown && <Animated.View style={[StyleSheet.absoluteFill, { zIndex: 9 }, slide && { opacity: slide.interpolate({ inputRange: [-w, 0], outputRange: [0, 1], extrapolate: 'clamp' }) }]} pointerEvents="box-none">
        <Btn id="scrim" className="scrim" label="Close menu" style={s.scrim} onPress={close} />
      </Animated.View>}
      <Animated.View style={[StyleSheet.absoluteFill, { zIndex: 10 }, slide && { transform: [{ translateX: slide }] }]} pointerEvents="box-none">
        {body}
      </Animated.View>
    </View>
  );
}

const s = themed(() => StyleSheet.create({
  side: { backgroundColor: T.surface, flexDirection: 'column', paddingHorizontal: 16 },
  fixed: { position: 'absolute', top: 0, bottom: 0, left: 0, zIndex: 10, borderRightWidth: 1, borderRightColor: T.lineSoft },
  drawer: { position: 'absolute', top: 0, bottom: 0, left: 0, width: '86%', maxWidth: 290, zIndex: 10, borderRightWidth: 1, borderRightColor: T.lineSoft },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.55)', zIndex: 9 },
  brand: { height: 64, flexDirection: 'row', alignItems: 'center', gap: 11, paddingHorizontal: 10 },
  logo: { width: 30, height: 30, borderRadius: 8 },
  brandText: { fontSize: 19, letterSpacing: -0.5, fontWeight: '700', color: T.text, fontFamily: FONT },
  switch: { flexDirection: 'row', gap: 3, backgroundColor: T.bg, borderWidth: 1, borderColor: T.lineSoft, borderRadius: 9, padding: 3, marginHorizontal: 7, marginBottom: 14 },
  switchBtn: { flex: 1, paddingVertical: 8, paddingHorizontal: 6, borderRadius: 6, minHeight: 34, alignItems: 'center', justifyContent: 'center' },
  switchOn: { backgroundColor: T.surface2 },
  switchText: { fontSize: 12, color: T.dim },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 4, paddingHorizontal: 9, paddingBottom: 8, gap: 8 },
  headingText: { fontSize: 13, fontWeight: '600', color: T.text },
  quiet: { borderWidth: 1, borderColor: T.line, borderRadius: 7, paddingVertical: 7, paddingHorizontal: 12, justifyContent: 'center' },
  quietText: { fontSize: 12, color: T.text },
  weekNav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingBottom: 4 },
  datesHeading: { fontSize: 12, fontWeight: '500', color: T.dim },
  icon32: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  icon44: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  dates: { flex: 1, minHeight: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 30, borderRadius: 8, paddingHorizontal: 8, marginBottom: 2, overflow: 'hidden' },
  rowPhone: { height: undefined, minHeight: 48 },
  rowSelected: { backgroundColor: T.accentSoft },
  rowMark: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 3, backgroundColor: T.accent },
  num: { fontWeight: '500', width: 22, fontSize: 13, color: T.text },
  rowLabel: { flex: 1, minWidth: 0, fontSize: 13, color: T.text },
  tools: { flexDirection: 'column', gap: 6, paddingTop: 10, paddingBottom: 4, borderTopWidth: 1, borderTopColor: T.lineSoft },
  drawerSwitch: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, marginHorizontal: 7, paddingHorizontal: 10, borderRadius: 9 },
  toggle: { width: 34, height: 20, borderRadius: 10, borderWidth: 1, borderColor: T.line, backgroundColor: T.bg, justifyContent: 'center', paddingHorizontal: 2 },
  toggleOn: { borderColor: T.accent, backgroundColor: T.accentSoft },
  knob: { width: 14, height: 14, borderRadius: 7, backgroundColor: T.muted },
  knobOn: { backgroundColor: T.accent, transform: [{ translateX: 14 }] },
  closed: { display: 'none' } as object,
  footer: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10, borderTopWidth: 1, borderTopColor: T.lineSoft, paddingTop: 14, paddingHorizontal: 12 },
  privateDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: T.accent },
  footerText: { fontSize: 12, color: T.text },
}));
