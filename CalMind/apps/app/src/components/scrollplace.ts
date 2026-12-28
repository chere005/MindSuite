/**
 * Where views stand in a scroller's content, measured when asked. A view's
 * onLayout is no substitute: on the web it reports a change of size, so a view
 * that moved because something above it grew still has its old place.
 */
import { Platform, type ScrollView, type View } from 'react-native';

export type Spot = { key: string; top: number; height: number };
export type Place = {
  /** How far it is scrolled, how tall it shows (0 while it is not drawn), and how tall its content is. */
  offset: number; view: number; content: number;
  spots: Spot[];
};
type Box = { y: number; height: number };

export function placeIn(scroll: ScrollView, views: readonly (readonly [string, View])[], done: (place: Place) => void) {
  if (Platform.OS === 'web') {
    const node = scroll.getScrollableNode() as unknown as HTMLElement;
    const top = node.getBoundingClientRect().top - node.scrollTop;
    done({
      offset: node.scrollTop, view: node.clientHeight, content: node.scrollHeight,
      spots: views.map(([key, v]) => {
        const r = (v as unknown as HTMLElement).getBoundingClientRect();
        return { key, top: r.top - top, height: r.height };
      }),
    });
    return;
  }
  const frame = scroll.getNativeScrollRef() as unknown as View | null;
  // On the ref in react-native and react-native-web alike; missing from the types.
  const inner = (scroll as unknown as { getInnerViewRef?: () => View | null }).getInnerViewRef?.();
  if (!frame || !inner) return;
  const all = [frame, inner, ...views.map(([, v]) => v)];
  const boxes: Box[] = [];
  let left = all.length;
  all.forEach((v, i) => v.measureInWindow((_x, y, _w, height) => {
    boxes[i] = { y, height };
    if (--left > 0) return;
    const [f, c] = boxes as [Box, Box];
    done({ offset: f.y - c.y, view: f.height, content: c.height, spots: views.map(([key], n) => ({ key, top: boxes[n + 2]!.y - c.y, height: boxes[n + 2]!.height })) });
  }));
}
