/**
 * The suite's control vocabulary as components: pill text buttons, circular
 * glyph buttons (always flex-centred — the rule the web checks by eye is the
 * default here), and the two-press delete that replaces every confirm box.
 */
import { RING, ringPad } from './ring';
import { type ReactNode, type Ref, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, type ScrollViewProps, StyleSheet, type StyleProp, View, type ViewStyle } from 'react-native';
import { Text, TextInput, usePhoneText, type TextInputProps as StepInputProps } from './Typography';
import Svg, { Polyline } from 'react-native-svg';
import { LONG_PRESS_MS } from '@calmind/core';
import { themed, T } from './theme';
import { Chevron } from './components/Chevron';

/**
 * Every control in the top bar is this tall, and the square ones this wide.
 *
 * The suite says so in one rule over three selectors — `.backbtn, .titlebtn,
 * .usermenu .who { height: 32px }`, with `width: 32px` on the two round ones —
 * so back, the collapse-all, the picker ring and the username pill are one
 * scale, not four. Ours had drifted to three heights (back 28, collapse-all
 * 26, ring 32, pill 28) and the owner saw the row as ragged. The ring's own comment
 * already claimed "ring and pill both 32 high, the suite's bar height" while
 * the pill beside it was 28 — the comment was right and the code was not.
 *
 * It is exported, and the header's controls are components rather than
 * per-screen styles, so the next screen cannot quietly pick a fourth number.
 */
export const TOPBAR_CTRL = 32;

/** The sync dot's diameter, read by both the dot itself and the maths below. */
export const SYNC_DOT = 8;

/**
 * The top bar's own geometry, and where the status dot lands inside it.
 *
 * A screen that HIDES the top bar and draws its own dot — the note editor —
 * has to put it in the same place, or the dot jumps the moment you open a
 * note. It did: 28 in the bar, 20 in the editor, eight pixels up, which is
 * exactly the sort of shift you see without being able to name. The editor
 * pins its dot to TOPBAR_DOT_TOP now rather than to a number of its own, so
 * moving the bar moves both.
 */
export const TOPBAR_MARGIN_TOP = 16;
export const TOPBAR_DOT_TOP = TOPBAR_MARGIN_TOP + (TOPBAR_CTRL - SYNC_DOT) / 2;

/**
 * The icons that are GEOMETRY rather than typography, drawn instead of typed.
 *
 * Measured on the rendered page: every text glyph in a CircleBtn sits LOW in
 * its circle, because the line box reserves descender space that '+' and '‹'
 * never use. '+' on the 44pt tab button was 2.56px below centre, the nav '‹'
 * 1.74px, the pager arrows 1.6–1.9px. Flexbox was centring the line box
 * perfectly the whole time — measuring THAT reported 0.01px and proved
 * nothing, which is why this went unnoticed.
 *
 * A stroked path has no bearings and no baseline: its ink is centred because
 * the coordinates say so. These four are the ones that were off by more than
 * a pixel plus '−', which is '+' minus a stroke and would look wrong beside a
 * drawn one. Everything else (✎ ⧉ ☑ ✓ ×) measured under a pixel and stays
 * text — drawing a pencil would be worse than the 0.75px it is off by.
 */
const DRAWN: Record<string, (c: number) => string[]> = {
  '+': (c) => [`${c * 0.18},${c / 2} ${c * 0.82},${c / 2}`, `${c / 2},${c * 0.18} ${c / 2},${c * 0.82}`],
  '−': (c) => [`${c * 0.18},${c / 2} ${c * 0.82},${c / 2}`],
  // Smaller and box-centred, on the owner's word (2026-08-12): the old chevron
  // spanned 0.15–0.85 of the canvas, which is 70% of the circle in a mark
  // only 42% wide — tall, thin and reading as slightly off. 0.24–0.76 by
  // 0.34–0.66 is the same shape at 52%, and its bounding box centres on 0.5
  // in both directions rather than merely its apex.
  '‹': (c) => [`${c * 0.66},${c * 0.24} ${c * 0.34},${c / 2} ${c * 0.66},${c * 0.76}`],
  '›': (c) => [`${c * 0.34},${c * 0.24} ${c * 0.66},${c / 2} ${c * 0.34},${c * 0.76}`],
  // The close ×, drawn for the same reason as the chevrons: the TEXT glyph
  // sits above centre on iOS (its box is baseline-placed, not box-centred),
  // and every remove/dismiss in the app wears it. Two diagonals of the +'s
  // weight, spanning 0.30–0.70 so the diagonal reads as wide as the + does.
  '×': (c) => [`${c * 0.3},${c * 0.3} ${c * 0.7},${c * 0.7}`, `${c * 0.7},${c * 0.3} ${c * 0.3},${c * 0.7}`],
  /**
   * The reminder row's Copy, and the first entry here for a reason other than
   * centring: there is no monochrome text glyph for a clipboard. The nearest
   * ones (⎘ ❐ ❏) are all two overlapping squares, which is exactly what ⧉
   * Duplicate already is two buttons along — so the drawn shape is what keeps
   * the two apart. It shipped as 📋 first and the owner asked for monochrome
   * (2026-08-20).
   *
   * A board and its clip, two closed rectangles, the clip standing ON the
   * board's top edge. The keys are semantic rather than a character because
   * nothing should ever fall back to typing this one.
   */
  clipboard: (c) => [
    `${c * 0.18},${c * 0.26} ${c * 0.82},${c * 0.26} ${c * 0.82},${c * 0.92} ${c * 0.18},${c * 0.92} ${c * 0.18},${c * 0.26}`,
    `${c * 0.34},${c * 0.26} ${c * 0.34},${c * 0.13} ${c * 0.66},${c * 0.13} ${c * 0.66},${c * 0.26}`,
  ],
};

/**
 * Stroke weight, where 0.16 is wrong for the shape.
 *
 * 0.16 is a stroke for marks made of two or three lines — a +, an ×. The
 * clipboard is an OUTLINE, and an outline at 0.16 on a 13px canvas leaves
 * about five pixels of interior: the clip comes out shorter than the line
 * drawing it and the whole thing reads as a blob. Measured on the render,
 * not guessed at.
 */
const STROKE: Record<string, number> = { clipboard: 0.11 };

/** `size` is the CANVAS, not the button: a caller that is not a CircleBtn
 *  (the tab bar's big '+') has its own idea of how large the mark should be. */
export function DrawnGlyph({ glyph, size, color }: { glyph: string; size: number; color: string }) {
  const c = size;
  return (
    <Svg width={c} height={c} viewBox={`0 0 ${c} ${c}`}>
      {DRAWN[glyph]!(c).map((points) => (
        <Polyline
          key={points}
          points={points}
          fill="none"
          stroke={color}
          strokeWidth={c * (STROKE[glyph] ?? 0.16)}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </Svg>
  );
}

/**
 * A glyph button never steals focus: preventing mousedown's default keeps a
 * focused field (inline rename, note body) from blurring under it — the blur
 * handler would unmount the button mid-press and the tap would die. Touch has
 * no such default to prevent, so callers arm onPressIn instead (wired to
 * touchstart below, which fires before any blur).
 */
export const noSteal =
  Platform.OS === 'web' ? ({ onMouseDown: (e: { preventDefault(): void }) => e.preventDefault() } as object) : null;

/**
 * What hitSlop was supposed to do, on the one platform that ignores it.
 *
 * react-native-web does not implement hitSlop, so a control there is exactly
 * as big as it is drawn, while the same control on the native builds is
 * sixteen pixels wider. Proven rather than assumed: a click five pixels
 * outside a 26px CircleBtn — plainly on the button to anyone looking — left
 * it untouched, and the same click at dead centre fired it. The platforms
 * disagreed silently, in the direction that hurts a phone in Safari.
 *
 * A transparent child, absolutely positioned past its parent's edges, is
 * clicked instead: it is INSIDE the pressable, so the press bubbles to the
 * same handler. Nothing moves — absolute children take no layout space — and
 * nothing changes colour, which matters because specs read a swatch's
 * background off the pressable itself.
 *
 * The extension matches hitSlop's 8 rather than bettering it, so web and
 * native now miss and hit in the same places. It does mean two controls ten
 * pixels apart overlap slightly at the edges; that is already true on native
 * and is the behaviour being matched.
 */
/**
 * A ScrollView that does not scroll when there is nothing to scroll.
 *
 * The owner, 2026-08-12: "don't scroll if there's nothing to scroll on all of the
 * app". On iOS a ScrollView rubber-bands whether or not its content overflows,
 * so a half-empty screen still slides under the thumb and springs back — which
 * reads as the app being loose rather than as a feature.
 *
 * `alwaysBounceVertical={false}` is the exact rule: no bounce when everything
 * fits, ordinary scrolling AND ordinary bounce the moment it does not. Scroll
 * indicators stay hidden on every platform so browser-default tracks never
 * leak into the app's visual style.
 * `bounces={false}` would have been the blunter version and is wrong — it
 * would kill the bounce on a long list too, where it is the platform telling
 * you that you have reached the end.
 *
 * It lives here, wrapped, rather than as a prop added to 21 call sites, for
 * the reason the collapse-all button was extracted after existing four times:
 * the twenty-second ScrollView would not have it. Callers may override the
 * bounce defaults; indicator visibility is fixed after their props so a screen
 * cannot reintroduce a scrollbar by accident.
 */
export function Scroll({ ref, ...props }: ScrollViewProps & { ref?: Ref<ScrollView> }) {
  return <ScrollView ref={ref} alwaysBounceVertical={false} alwaysBounceHorizontal={false} {...props}
    showsVerticalScrollIndicator={false} showsHorizontalScrollIndicator={false} />;
}

/**
 * For a Modal that answers Escape and holds Tab from its first frame. On the
 * web a Modal does neither until its own fade has ended, so there it opens
 * with no animation of its own and its backdrop, wearing `fadeIn`, fades. Even
 * so a quick Escape could come before its listener, so useEscape has its own,
 * from the commit that draws it; `inside` is any view of the Modal's.
 */
export const MODAL_FADE = Platform.OS === 'web' ? 'none' : 'fade';
export const fadeIn: StyleProp<ViewStyle> = Platform.OS === 'web' ? StyleSheet.create({
  fade: { animationKeyframes: { '0%': { opacity: 0 }, '100%': { opacity: 1 } }, animationDuration: '200ms' } as object,
}).fade : null;

/**
 * What lies behind a menu or window and closes it. It stands before the card and not around it: a press that begins on
 * one and ends on the other is on neither. On the web it is a plain element: a Pressable is a Tab stop with no name, and
 * the Modal's focus trap gives the focus to the first element that takes it. A press on it leaves a field its focus.
 */
export function Backdrop({ onPress, testID }: { onPress: () => void; testID?: string }) {
  if (Platform.OS !== 'web') return <Pressable testID={testID} accessible={false} style={StyleSheet.absoluteFill} onPress={onPress} />;
  return <View testID={testID} style={StyleSheet.absoluteFill} {...noSteal} {...({ onClick: (e: { stopPropagation(): void }) => { e.stopPropagation(); onPress(); } } as object)} />;
}

/** The card before a Backdrop: a press on it reaches nothing the menu was opened from, and it is no Tab stop. */
export function PopupCard({ ref, style, children }: { ref?: Ref<View>; style: StyleProp<ViewStyle>; children: ReactNode }) {
  if (Platform.OS !== 'web') return <Pressable ref={ref} accessible={false} style={style} onPress={() => {}}>{children}</Pressable>;
  return <View ref={ref} style={style} {...({ onClick: (e: { stopPropagation(): void }) => e.stopPropagation() } as object)}>{children}</View>;
}

export function useEscape(open: boolean, inside: RefObject<View | null>, close: () => void) {
  const latest = useRef(close);
  latest.current = close;
  useLayoutEffect(() => {
    if (!open || Platform.OS !== 'web') return;
    const up = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      // Only the window on top: the last one, as each is added to the end of the page.
      const top = [...document.querySelectorAll('[aria-modal="true"]')].at(-1);
      if (!top?.contains(inside.current as unknown as Node | null)) return;
      ev.stopImmediatePropagation();
      latest.current();
    };
    window.addEventListener('keyup', up, true);
    return () => window.removeEventListener('keyup', up, true);
  }, [open, inside]);
}

export function WebHitSlop({ slop = 8 }: { slop?: number }) {
  if (Platform.OS !== 'web') return null;
  return <View style={{ position: 'absolute', top: -slop, left: -slop, right: -slop, bottom: -slop }} />;
}

export function Pill({
  label,
  onPress,
  primary = false,
  disabled = false,
  compact = false,
  testID,
  icon,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
  /**
   * A shorter pill — 26 drawn instead of 32, WITHOUT a smaller tap target.
   *
   * The calendar's "+ Add", and it took three rounds to land, which is why the
   * whole path is written down rather than just the answer. The owner, 2026-08-13:
   *
   *   1. "add button shouldn't be quite so tall"  → 26, and top-aligned with
   *      the date, because he had also asked for aligned tops;
   *   2. "looks terrible.. make the add button the same height and center
   *      aligned vertically with the section" → read as "the same height as
   *      every other Pill", so back to 32, centred. Both were changed at once,
   *      which is the mistake: it threw away the height with the alignment;
   *   3. "the add button should be less tall, it looks bad still" → 26 again,
   *      centred. It was the TOP ALIGNMENT he disliked in (1), not the height.
   *
   * The lesson for the next reader is about the second step: when two things
   * change together and the result is rejected, reverting both discards the
   * half that was right. "The same height" most likely meant the same height as
   * the section row it sits in — which is this, not 32.
   *
   * THE SLOP IS THE POINT, and it is measured rather than reasoned. Losing 6pt
   * of drawn height would cost 6pt of real TARGET on the web, where hitSlop is
   * a no-op — the trap CLAUDE.md keeps and the reason WebHitSlop exists. Probed
   * with elementFromPoint walking out from the drawn edge: at slop 3 the target
   * came back 30 and at slop 4 it came back 31, because the box lands on a half
   * pixel. At 5 it measures back past the 32 a Pill has always been.
   */
  compact?: boolean;
  testID?: string;
  /** Drawn in place of the label — give it a `label` anyway: that is what a screen reader says. */
  icon?: ReactNode;
}) {
  const phone = usePhoneText();
  return (
    <Pressable
      // A Pill IS a button, and react-native-web only says so when asked.
      // Without this it renders a bare div: invisible to a screen reader, and
      // invisible to every "did the tap land on a control" rule in this app —
      // which is how Save inside the habit editor came to switch edit mode off
      // behind the sheet.
      //
      // Adding it was reverted twice because copymd.spec then failed. It was
      // never this line's fault: that spec decided whether signup had worked
      // the instant after clicking, while the request was still in flight, and
      // took the "name taken" branch on a form that was about to be replaced.
      // The race passed for as long as a bare div let Playwright click a
      // control it should have refused; the role only made it visible.
      accessibilityRole="button"
      {...noSteal}
      accessibilityLabel={icon ? label : undefined}
      testID={testID}
      onPress={onPress}
      disabled={disabled}
      hitSlop={compact ? 5 : 0}
      style={({ pressed }) => [s.pill, compact && s.pillCompact, phone && (compact ? s.pillCompactPhone : s.pillPhone), primary && s.pillPrimary, pressed && s.pressed, disabled && s.disabled]}
    >
      {compact && <WebHitSlop slop={5} />}
      {icon ?? <Text step={primary ? 'body' : 'small'} style={[s.pillText, primary && s.pillTextPrimary]}>{label}</Text>}
    </Pressable>
  );
}

export function CircleBtn({
  glyph,
  onPress,
  onPressIn,
  color = T.dim,
  size = 26,
  targetSize = size,
  bg,
  active = false,
  testID,
  label,
}: {
  glyph: string;
  onPress: () => void;
  onPressIn?: () => void; // fires on pointerdown, BEFORE a focused field's blur
  color?: string;
  size?: number;
  targetSize?: number; // actual target, independent of the visible circular face
  bg?: string; // filled circle (colour swatches)
  active?: boolean; // accent state for icon toggles (Completed etc.)
  testID?: string;
  /** What a screen reader says. The suite gives every icon-only button an
   *  aria-label; a glyph like '‹' read aloud is no use to anybody. */
  label?: string;
}) {
  const expanded = targetSize > size;
  const face = [s.circle, { width: size, height: size, borderRadius: size / 2 },
    bg ? { backgroundColor: bg, borderColor: bg } : null, active && s.circleActive];
  const icon = DRAWN[glyph] ? (
    <DrawnGlyph glyph={glyph} size={size * 0.55} color={active ? T.accent : color} />
  ) : (
    <Text step="keep" style={{ color: active ? T.accent : color, fontSize: size * 0.55, lineHeight: size * 0.62, fontWeight: '600' }}>{glyph}</Text>
  );
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      {...noSteal}
      testID={testID}
      onPress={onPress}
      onPressIn={onPressIn}
      onTouchStart={onPressIn}
      hitSlop={8}
      style={({ pressed }) => [
        expanded ? { width: targetSize, height: targetSize, alignItems: 'center', justifyContent: 'center' } : face,
        pressed && s.pressed,
      ]}
    >
      <WebHitSlop />
      {expanded ? <View pointerEvents="none" style={face}>{icon}</View> : icon}
    </Pressable>
  );
}

/**
 * A fold caret: tap toggles its own section, HOLD folds or unfolds the whole
 * level.
 *
 * This replaced the top bar's collapse-all button (the owner, 2026-09-16). That
 * button was one control describing a hundred others from the other end of
 * the screen, and it could only ever mean one level — Reminders and Notes
 * have two, so the folders were never reachable from it at all. The gesture
 * is on the caret it acts on now, and reads the direction off the caret that
 * was HELD: hold an open one and the level closes, hold a closed one and the
 * level opens. So "collapse everything" is always the same gesture on
 * whatever is currently open, with no toggle state to guess at.
 *
 * `onLongPress` is optional because a lone caret with nothing beside it has
 * no level to command — the caller simply leaves it off.
 *
 * Reminders, Notes, Habits and Calendar each carried a byte-identical
 * `chevWrap` style and a byte-identical Pressable around Chevron. Four copies
 * is how the row came to disagree with itself in the first place, so there is
 * one here and the screens pass handlers.
 */
export function FoldCaret({
  open,
  onPress,
  onLongPress,
  color,
  testID,
  style,
  slop,
}: {
  /** Where it stands, on a list that indents it (listlayout.ts). */
  style?: StyleProp<ViewStyle>;
  /** Its reach past the box when its neighbors are nearer on one side than the other; 8 all round otherwise. */
  slop?: { top: number; bottom: number; left: number; right: number };
  open: boolean;
  onPress: () => void;
  /** Fold or unfold every caret at this level; `open` says which way. */
  onLongPress?: (() => void) | undefined;
  color?: string | undefined;
  testID?: string | undefined;
}) {
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      onLongPress={onLongPress}
      // One threshold for every hold in the suite, from core.
      delayLongPress={LONG_PRESS_MS}
      hitSlop={slop ?? 8}
      accessibilityRole="button"
      accessibilityLabel={open ? 'Collapse' : 'Expand'}
      accessibilityHint={onLongPress ? 'Hold to fold or unfold every one at this level' : undefined}
      style={[s.chevWrap, style]}
    >
      {slop && Platform.OS === 'web'
        ? <View style={{ position: 'absolute', top: -slop.top, bottom: -slop.bottom, left: -slop.left, right: -slop.right }} />
        : <WebHitSlop />}
      <Chevron open={open} color={color} />
    </Pressable>
  );
}

/** Enter held down clicks a button again and again; only the first of them counts. */
const firstKey =
  Platform.OS === 'web' ? ({ onKeyDown: (e: { repeat: boolean; preventDefault(): void }) => { if (e.repeat) e.preventDefault(); } } as object) : null;

/**
 * Two-press delete: first press fills red (label never changes), second fires. `what` names the thing where several stand
 * in a list. It is armed for one second press only: that press disarms it, whatever came of it (a refused delete leaves
 * the thing there), and so do 2.5 seconds and, on the web, a press on anything else.
 */
export function ConfirmDelete({ onDelete, onPressIn, size = 26, testID, forceArmed = false, what }: { onDelete: () => void; onPressIn?: () => void; size?: number; testID?: string; forceArmed?: boolean; what?: string }) {
  // forceArmed: the swipe-to-delete flow — the swipe already counted as the
  // first press, so the control renders red and fires on one tap.
  const [selfArmed, setArmed] = useState(false);
  const armed = selfArmed || forceArmed;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const button = useRef<View | null>(null);
  useEffect(() => {
    if (!selfArmed) return;
    const disarm = () => setArmed(false);
    timer.current = setTimeout(disarm, 2500);
    const away = (ev: Event) => { if (!(button.current as unknown as HTMLElement | null)?.contains(ev.target as Node)) disarm(); };
    // The click as well: a key makes no pointerdown.
    if (Platform.OS === 'web') for (const t of ['pointerdown', 'click']) document.addEventListener(t, away, true);
    return () => {
      clearTimeout(timer.current);
      if (Platform.OS === 'web') for (const t of ['pointerdown', 'click']) document.removeEventListener(t, away, true);
    };
  }, [selfArmed]);
  return (
    <Pressable
      {...noSteal}
      {...firstKey}
      ref={button}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={`${armed ? 'Confirm delete' : 'Delete'}${what ? ` ${what}` : ''}`}
      onPressIn={onPressIn}
      onTouchStart={onPressIn}
      onPress={() => {
        setArmed(!armed);
        if (armed) onDelete();
      }}
      hitSlop={8}
      style={[s.circle, { width: size, height: size, borderRadius: size / 2 }, armed && s.armed]}
    >
      <WebHitSlop />
      <Text step="keep" style={{ color: armed ? '#fff' : T.dim, fontSize: size * 0.55, lineHeight: size * 0.62, fontWeight: '600' }}>×</Text>
    </Pressable>
  );
}

/**
 * The size a picker has always LOOKED.
 *
 * Each picker draws a 16px pie inside the 32px ring chrome.tsx puts around it,
 * and relied on hitSlop for the rest. hitSlop does nothing under
 * react-native-web: a click five pixels outside the pie — still well inside
 * the ring, still plainly on the button — misses entirely, while the same
 * click at dead centre opens the menu. On the native apps hitSlop works, so
 * this was a web-only gap, on the platform the owner actually holds in Safari, on
 * the control he named.
 *
 * Giving the pressable the ring's own dimensions closes it without moving a
 * pixel: the ring is already 32x32, so the button now fills exactly what it
 * draws. hitSlop stays for native, where it still adds.
 */
export const pickHit = { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' } as const;

export function Field(props: StepInputProps) {
  return <TextInput placeholderTextColor={T.muted} {...props} style={[s.field, props.style]} />;
}

export function ErrorLine({ text }: { text: string }) {
  return text ? <Text style={s.error}>{text}</Text> : null;
}

export function Rule() {
  return <View style={s.rule} />;
}

/**
 * The date control everywhere a date is PICKED rather than typed — the owner,
 * 2026-08-20: "the m/d shouldn't look like a text input field here or in
 * the add app.. (or anywhere) it should be a circle icon with a calendar."
 * A ringed circle wearing the calendar glyph, the chosen day named beside
 * it when there is one; the caller opens DayPick. One component so the
 * next screen cannot quietly draw a fourth date box.
 */
export function DayPickBtn({ value, onPress, testID }: {
  value: string | null;
  onPress: () => void;
  testID?: string;
}) {
  const label = value
    ? new Date(`${value}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    : null;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label ? `Date: ${label}` : 'Pick a date'}
      onPress={onPress}
      hitSlop={6}
      style={s.dayPickWrap}
    >
      <WebHitSlop slop={6} />
      <View style={s.dayPickCircle}>
        {/* The kind vocabulary's calendar, drawn inline rather than imported —
            KindIcons imports nothing of ui's, and keeping it that way means
            neither file can grow a cycle. Same 24-grid shape. */}
        <Svg width={15} height={15} viewBox="0 0 24 24">
          <Polyline points="3,10 21,10" stroke={T.dim} strokeWidth={2} />
          <Polyline points="8,3 8,7" stroke={T.dim} strokeWidth={2} strokeLinecap="round" />
          <Polyline points="16,3 16,7" stroke={T.dim} strokeWidth={2} strokeLinecap="round" />
          <Polyline
            points="3,5 21,5 21,21 3,21 3,5"
            stroke={T.dim}
            strokeWidth={2}
            fill="none"
            strokeLinejoin="round"
          />
        </Svg>
      </View>
      {label && <Text step="small" style={s.dayPickLabel}>{label}</Text>}
    </Pressable>
  );
}

/**
 * The labeled two-press Delete the note editor has always worn — a word in
 * a pill, armed red for 2.5s — promoted here so the item sheet can wear THE
 * SAME control (the owner, 2026-08-20: "make the delete button on that edit
 * screen match the delete button from the notes screen"). ConfirmDelete
 * stays the row-sized ×; this is the full-screen surfaces' one.
 */
export function DeletePill({ onDelete, testID }: { onDelete: () => void; testID?: string }) {
  const [armed, setArmed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={armed ? 'Confirm delete' : 'Delete'}
      onPress={() => {
        clearTimeout(timer.current);
        if (armed) { setArmed(false); onDelete(); return; }
        setArmed(true);
        timer.current = setTimeout(() => setArmed(false), 2500);
      }}
    >
      <Text step="small" style={[s.delText, armed && s.delArmed]}>Delete</Text>
    </Pressable>
  );
}

const s = themed(() => StyleSheet.create({
  dayPickWrap: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dayPickCircle: {
    width: 32, height: 32, borderRadius: 16,
    borderWidth: RING, borderColor: T.line, backgroundColor: T.surface,
    alignItems: 'center', justifyContent: 'center',
  },
  dayPickLabel: { color: T.text, fontSize: 15, fontWeight: '600' },
  // The note editor's numbers, verbatim — one source now (DeletePill).
  delText: { color: T.dim, fontSize: 15, borderWidth: RING, borderColor: T.line, borderRadius: 999, paddingHorizontal: ringPad(14), paddingVertical: ringPad(5), overflow: 'hidden' },
  delArmed: { color: '#fff', backgroundColor: T.danger, borderColor: T.danger },
  pill: {
    paddingVertical: ringPad(6),
    paddingHorizontal: ringPad(14),
    borderRadius: 999,
    borderWidth: RING,
    borderColor: T.line,
    alignItems: 'center',
    justifyContent: 'center',
    height: 32,
  },
  // 26 drawn; the 5pt of slop above and below puts the target back past 32.
  // 26 drawn, and SETTLED there: "the add button looks fine now" (the owner,
  // 2026-08-13) after 32 → 26 → 32 → 26. A 22 was briefly tried on a misread
  // instruction and reverted unshipped.
  pillCompact: { height: 26, paddingVertical: ringPad(3) },
  // A phone's words are larger: the same 32 and 26 at the default size, with less padding so a whole line fits, and the pill grows with
  // the text setting instead of cutting it.
  pillPhone: { height: 'auto', minHeight: 32, paddingVertical: ringPad(3) },
  pillCompactPhone: { height: 'auto', minHeight: 26, paddingVertical: ringPad(0) },
  pillPrimary: { backgroundColor: T.accent, borderColor: T.accent },
  pillText: { color: T.text, fontSize: 14, textAlign: 'center' },
  pillTextPrimary: { color: T.accentInk, fontWeight: '600' },
  circle: {
    borderWidth: RING,
    borderColor: T.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // The caret's BOX, which is the tap target — the glyph inside it is 7pt.
  // Explicit, because hitSlop is a no-op under react-native-web: shrink the
  // box to the drawing and the target goes with it.
  chevWrap: { width: 20, height: 20, alignItems: 'center', justifyContent: 'center' },
  armed: { backgroundColor: T.danger, borderColor: T.danger },
  circleActive: { backgroundColor: T.accentSoft, borderColor: T.accent },
  pressed: { opacity: 0.6 },
  disabled: { opacity: 0.4 },
  field: {
    backgroundColor: T.surface,
    borderWidth: RING,
    borderColor: T.line,
    borderRadius: 10,
    color: T.text,
    paddingHorizontal: ringPad(12),
    paddingVertical: ringPad(10),
    fontSize: 16, // iOS doesn't zoom on focus at 16
  },
  error: { color: T.danger, marginTop: 8, fontSize: 13 },
  rule: { height: 1, backgroundColor: T.line, alignSelf: 'stretch' },
}));
