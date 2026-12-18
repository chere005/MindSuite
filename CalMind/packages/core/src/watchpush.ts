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
export type WatchPushKey = { json: string; face: string; same?: string };

/**
 * The feed as the bridge sends it, the slice the complication draws, and what decides "the same feed": everything but
 * `at`. The app stamps `at` (when the feed was built) and `dirty` (edits not yet on the server) so the widget can
 * choose between this feed and the one it pulls itself (HomeWidget.swift pickSource). `at` changes on every build, so it
 * must not count, or every refresh would push; `dirty` must count, or the clean feed after a sync would never follow a
 * dirty one and the widget would go on preferring it.
 */
export function watchPushKey(feed: { events?: unknown; clock24?: unknown } & Record<string, unknown>): WatchPushKey {
  const json = JSON.stringify(feed);
  return { json, face: JSON.stringify([feed.events ?? [], feed.clock24 === true]), same: 'at' in feed ? JSON.stringify({ ...feed, at: undefined }) : json };
}

/** Against the last push made (null: none yet in this process): send at all, and spend a complication transfer? */
export function planWatchPush(prev: WatchPushKey | null, next: WatchPushKey): { send: boolean; complication: boolean } {
  if (prev && (prev.same ?? prev.json) === (next.same ?? next.json)) return { send: false, complication: false };
  return { send: true, complication: !prev || prev.face !== next.face };
}
