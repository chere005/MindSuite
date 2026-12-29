import React, { createContext, useContext, useEffect, useReducer } from 'react';
import { Dimensions } from 'react-native';
import { resolveLanes, type ChoreInput, type Lane, type ListRecord, type Mutation, type Person, type Selection, type Session, type Settings, type View, type ViewInput } from '@planmind/core';
import type { AppState, Change, Draft, SendResult } from './state';

/**
 * The only stateful seam between the screens and the planner (as CalMind's store.tsx is around its sync engine): state.ts holds what the
 * app knows (the snapshot, the write queue, the picker, the open period), and this file hands it to React. Every screen reads the
 * PanelContext through useCtx(), which re-renders it whenever the state announces a change.
 *
 * Rules for a screen (carried over from the DOM app's panelContext.ts):
 * - Draw from core view models (dayView, weekView, monthView, the chore views); behavior belongs in packages/core, with a test.
 * - Writes go through ctx.send(). A write sent with { optimistic: true } is laid over the snapshot (ctx.session) at once.
 * - Find a record by its id, never by its position: a poll can move rows between a person's taps.
 * - An item is edited where it stands (inplace/); no window opens for content. Unsent words live where panels/unsent.ts can find them, which
 *   keeps them on the device until they are saved; a new place that holds words is added there. Nothing readable goes into browser storage.
 * - Colors come from colors.ts tone(key), and the element carries data-c=<key> on web (web.ts data()).
 */
export type PanelContext = {
  readonly state: AppState;
  readonly session: Session;
  readonly me: Person;
  readonly lists: readonly ListRecord[];
  readonly settings: Settings;
  readonly selection: Selection;
  /** Lane order: you, the other person, then overlays. */
  readonly lanes: Lane[];
  /** What dayView, weekView and monthView take. */
  readonly input: ViewInput;
  /** What the chore views take: the snapshot's chart and today. */
  readonly choreInput: ChoreInput;
  readonly chores: boolean;
  /** Whether the page drawn is the phone's Chores view. */
  readonly choresPage: boolean;
  readonly phone: boolean;
  readonly view: View;
  readonly backTo: View | null;
  readonly date: string;
  readonly today: string;
  readonly center: string;
  readonly busy: boolean;
  readonly drafts: Map<string, Draft>;
  send(mutation: Mutation, options?: { optimistic?: boolean }): Promise<SendResult>;
  setSelection(selection: Selection): void;
  setChores(on: boolean): void;
  go(date: string, recenter?: boolean): void;
  setView(view: View): void;
  openDay(date: string, from: View): void;
  goBack(): void;
  report(message: string): void;
  /** Says something to a screen reader (the shell's polite live region). */
  announce(message: string): void;
};

/** The phone layout: a window 760 px wide or less (the DOM app's media query). */
export const PHONE_MAX = 760;
let phoneNow = Dimensions.get('window').width <= PHONE_MAX;
export const isPhone = () => phoneNow;
/** The shell tells the store the window's width on every layout. */
export function setPhoneWidth(width: number): boolean { phoneNow = width <= PHONE_MAX; return phoneNow; }

export function makeContext(state: AppState, announce: (message: string) => void = () => {}): PanelContext {
  let held: { session: Session; settings: Settings; data: Session } | null = null;
  const personal = (): Session => {
    if (!held || held.session !== state.session || held.settings !== state.settings) { held = { session: state.session, settings: state.settings, data: { ...state.session, settings: state.settings } }; }
    return held.data;
  };
  return {
    state,
    get session() { return state.session; },
    get me() { return state.session.user; },
    get lists() { return state.session.lists; },
    get settings() { return state.settings; },
    get selection() { return state.selection; },
    get lanes() { return resolveLanes(state.selection, state.session.lists, state.session.user); },
    get input() { return { data: personal(), selection: state.selection, me: state.session.user, today: state.today }; },
    get choreInput() { return { data: personal(), today: state.today }; },
    get chores() { return state.chores; },
    get choresPage() { return state.chores && isPhone() && (state.view === 'day' || state.choresTab); },
    get phone() { return isPhone(); },
    get view() { return state.view; },
    get backTo() { return state.backTo; },
    get date() { return state.date; },
    get today() { return state.today; },
    get center() { return state.center; },
    get busy() { return state.busy; },
    drafts: state.drafts,
    send: (mutation, options) => state.send(mutation, options),
    setSelection: selection => state.setSelection(selection),
    setChores: on => state.setChores(on, isPhone()),
    go: (date, recenter) => state.go(date, recenter),
    setView: view => state.setView(view),
    openDay: (date, from) => state.openDay(date, from),
    goBack: () => state.goBack(),
    report: message => state.report(message),
    announce,
  };
}

const Ctx = createContext<PanelContext | null>(null);
export function PlanProvider({ ctx, children }: { ctx: PanelContext; children: React.ReactNode }) {
  return <Ctx.Provider value={ctx}>{children}</Ctx.Provider>;
}
/**
 * The context, re-rendering the caller on the state's changes. `only` narrows that to some kinds of change (the status line needs
 * 'status' only); by default every change but 'status' redraws.
 */
export function useCtx(only?: readonly Change[]): PanelContext {
  const ctx = useContext(Ctx);
  if (!ctx) { throw new Error('useCtx outside PlanProvider'); }
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => ctx.state.subscribe(change => {
    if (only ? only.includes(change) : change !== 'status') { bump(); }
  }), [ctx]); // eslint-disable-line react-hooks/exhaustive-deps
  return ctx;
}
