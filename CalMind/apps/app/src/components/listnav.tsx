/**
 * What a page of folders and sections (Reminders, Notes) does for the wide
 * layout's navigator: publishes what it lists, scrolls to what is clicked
 * there, and says which section is in view as it scrolls. It holds no state,
 * so none of it redraws the list. On a phone it is off and gives the page
 * nothing.
 */
import { useEffect, useMemo, useRef } from 'react';
import { AccessibilityInfo, type ScrollView, type View } from 'react-native';
import { jumpOffset, sectionInView, type NavFolder } from '@calmind/core';
import { setCurrentSection, setNavigator, type Jump } from './navpane';
import { placeIn } from './scrollplace';
import { WideListNav } from './WideListNav';

/** A smooth scroll that has come no nearer for this long is over. While it lasts, what it passes is not in view. */
const STALL_MS = 1000;
/** How long a jump waits for the list to be there: a note closing, a folder unfolding, a search leaving. */
const WAIT_MS = 3000;

export type ListNav = {
  /** Spread on the page's Scroll. */
  scroll: { ref?: { current: ScrollView | null }; scrollEventThrottle?: number; onScroll?: () => void; onContentSizeChange?: () => void };
  /** The ref of a folder's block or a section's, by its key in `folders`. */
  at: (key: string) => ((el: View | null) => void) | undefined;
};
const OFF: ListNav = { scroll: {}, at: () => undefined };

export function useListNav({ section, on, folders, unfold, leave }: {
  section: 'reminders' | 'notes';
  on: boolean;
  /** What the page shows (core's navFolders). */
  folders: readonly NavFolder[];
  /** Open one folder of the page, or the group it is in: called until the target is drawn. */
  unfold: (folder: string) => void;
  /** Before a jump: come back to the list from whatever stands in its place. */
  leave?: () => void;
}): ListNav {
  // By content: the records are new on every write, and a note is written on every keystroke.
  const listed = on ? JSON.stringify(folders) : null;
  const live = useRef({ folders, unfold, leave });
  live.current = { folders, unfold, leave };

  const own = useMemo(() => {
    const scroll: { current: ScrollView | null } = { current: null };
    const views = new Map<string, View>();
    const refs = new Map<string, (el: View | null) => void>();
    const calm = { current: false };
    /** Asked for, and not scrolled to yet. */
    let waiting: (Jump & { until: number; still: boolean }) | null = null;
    /** Scrolled to: how far off it was when last seen, and whether it has come nearer. */
    let made: { key: string; left: number; nearer: boolean; until: number } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    /** A folder's first section stands at the folder's own top, and stands for it while the folder is folded. */
    const spots = () => live.current.folders.flatMap((f) => f.sections.flatMap((x, i) => {
      const el = views.get(i === 0 ? f.key : x.key);
      return el ? [[x.key, el] as const] : [];
    }));
    /** Look again if the scroll stops short. */
    const watch = () => {
      if (made) made.until = Date.now() + STALL_MS;
      clearTimeout(timer);
      timer = setTimeout(look, STALL_MS + 50);
    };
    const look = () => {
      if (!scroll.current || (waiting && Date.now() < waiting.until)) return;
      const target = made && views.get(made.key);
      placeIn(scroll.current, target ? [...spots(), ['', target]] : spots(), (p) => {
        if (p.view <= 0) return; // under a search's results
        const goal = target ? p.spots.pop() : undefined;
        if (made && goal) {
          // Where a jump left the list, its target is the one in view: near the end it cannot come to the top. Reckoned
          // afresh, as a row ticked away moves the end.
          const left = Math.abs(p.offset - jumpOffset({ top: goal.top, view: p.view, content: p.content }));
          if (left < 2) { made.left = 0; made.nearer = true; return; }
          if (left < made.left) { made.left = left; made.nearer = true; watch(); return; }
          // Going the other way is the reader's own scrolling, but for a jump made during another, which turns round first.
          if ((left === made.left || !made.nearer) && Date.now() < made.until) return;
        }
        made = null;
        setCurrentSection(sectionInView(p.spots, p.offset));
      });
    };
    const land = () => {
      const to = waiting;
      if (!to) return;
      if (Date.now() >= to.until) { waiting = null; look(); return; }
      const list = scroll.current;
      if (!list) { to.still = true; return; }
      const el = views.get(to.key);
      if (!el) { live.current.unfold(to.folder); return; }
      placeIn(list, [[to.key, el]], (p) => {
        if (waiting !== to) return;
        if (p.view <= 0) { to.still = true; return; }
        waiting = null;
        const y = jumpOffset({ top: p.spots[0]!.top, view: p.view, content: p.content });
        made = { key: to.key, left: Math.abs(y - p.offset), nearer: false, until: 0 };
        watch();
        // A list that has only just come up starts there; one on screen is seen to move.
        list.scrollTo({ y, animated: !to.still && !calm.current });
      });
    };
    const jump = ({ key, folder }: Jump) => {
      const mark = key === folder ? live.current.folders.find((f) => f.key === folder)?.sections[0]?.key ?? null : key;
      live.current.leave?.();
      waiting = { key, folder, until: Date.now() + WAIT_MS, still: false };
      setCurrentSection(mark);
      land();
    };
    const nav: ListNav = {
      scroll: {
        ref: scroll,
        // Without a throttle react-native-web reports only a scroll's start and its end.
        scrollEventThrottle: 32,
        onScroll: look,
        onContentSizeChange: () => { land(); look(); },
      },
      at: (key) => {
        let ref = refs.get(key);
        if (!ref) refs.set(key, ref = (el) => { if (el) views.set(key, el); else views.delete(key); });
        return ref;
      },
    };
    return { nav, look, land, jump, calm, stop: () => { clearTimeout(timer); waiting = null; made = null; } };
  }, []);

  const body = useMemo(() => (listed === null ? null : <WideListNav section={section} folders={JSON.parse(listed) as NavFolder[]} />), [section, listed]);
  useEffect(() => { if (body) setNavigator({ section, body }, own.jump); }, [section, body, own]);
  useEffect(() => {
    if (!on) return;
    AccessibilityInfo.isReduceMotionEnabled().then((is) => { own.calm.current = is; }, () => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', (is) => { own.calm.current = is; });
    return () => { sub?.remove(); own.stop(); setNavigator(null); };
  }, [on, own]);
  useEffect(() => { if (on) own.look(); }, [on, listed, own]);
  // After every draw: a jump that is waiting may have its target now.
  useEffect(() => { if (on) own.land(); });
  return on ? own.nav : OFF;
}
