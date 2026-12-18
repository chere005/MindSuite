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
