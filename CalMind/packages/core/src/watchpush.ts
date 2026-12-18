/**
 * Which pushes of the watch/widget feed are worth making.
 *
 * The phone used to push after EVERY refresh, including each 30 s poll that changed nothing and every keystroke in a
 * note: an updateApplicationContext, a live message and a WidgetKit reload each time. Harmless while only the
 * foreground pushed; with the background paths (a watch asking, a background refresh) it would spend the WidgetKit
 * reload budget and the watch face's ~50 complication transfers a day on nothing. So a push goes out only when the feed
 * itself changed (it carries the date, so midnight still pushes), and the watch face is woken only when what the face
 * draws changed: its events and the clock setting (targets/watchwidget/ComplicationWidget.swift allEvents()).
 */
export type WatchPushKey = { json: string; face: string };

/** The feed as the bridge sends it, and the slice the complication draws. */
export function watchPushKey(feed: { events?: unknown; clock24?: unknown } & Record<string, unknown>): WatchPushKey {
  return { json: JSON.stringify(feed), face: JSON.stringify([feed.events ?? [], feed.clock24 === true]) };
}

/** Against the last push made (null: none yet in this process): send at all, and spend a complication transfer? */
export function planWatchPush(prev: WatchPushKey | null, next: WatchPushKey): { send: boolean; complication: boolean } {
  if (prev && prev.json === next.json) return { send: false, complication: false };
  return { send: true, complication: !prev || prev.face !== next.face };
}
