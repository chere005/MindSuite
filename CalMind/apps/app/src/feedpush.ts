/**
 * When the watch/widget feed must be pushed again although the store did not
 * change. Pure, so it tests without a phone.
 *
 * CARRY-OVER: the feed is built for one `today` (watchFeed → widgetDays), and
 * yesterday's open reminders only move onto TODAY in a feed built on the new
 * day. A phone app left in the foreground overnight, or brought forward the
 * next morning, has to push again when the date differs from the last push's.
 */
export type FeedPushed = { cals: string | null; today: string | null };

export function feedStale(last: FeedPushed, now: { cals: string; today: string }): boolean {
  if (last.cals === null || last.today === null) return true;
  return last.cals !== now.cals || last.today !== now.today;
}

/**
 * What the store tells the push (store.tsx, through watch.ts setFeedState):
 *  - `dirty`: edits the server has not had yet;
 *  - `owed`: those edits as records (core widgetOwed), handed to the widget so it lays them over its own pull — the
 *    pull cannot know them, and without them the widget either hid them or hid everyone else's changes;
 *  - `syncedAt`: the end of the last own-store sync that landed (epoch seconds, kept across launches), the push's `at`:
 *    the widget draws its own pull only when that began later (HomeWidget.swift pickSource). Never the time the feed
 *    was built: a launch pushes its cache before its first sync, and that cache is no newer than the last sync;
 *  - `user`: whose edits they are (null signed out or in local mode, when the widget pulls nothing).
 */
export type FeedState = { dirty: boolean; owed: { id: string; updated: number }[]; syncedAt: number | null; user: string | null };
export const NO_FEED_STATE: FeedState = { dirty: false, owed: [], syncedAt: null, user: null };

/**
 * The feed as pushed, with its stamps, and the owed edits for the widget ({user, recs}; '' for none). `owedTag` is
 * core's (watchpush.ts): a change in which edits are owed is a push, so the widget always has the `at` that goes
 * with the edits it lays over its pull.
 */
export function stampFeed<F extends object>(feed: F, s: FeedState, owedTag: (owed: FeedState['owed']) => string):
  { feed: F & { dirty: boolean; owed: string; at?: number }; owedJSON: string } {
  return {
    feed: { ...feed, dirty: s.dirty, owed: owedTag(s.owed), ...(s.syncedAt !== null ? { at: s.syncedAt } : {}) },
    owedJSON: s.user && s.owed.length > 0 ? JSON.stringify({ user: s.user, recs: s.owed }) : '',
  };
}
