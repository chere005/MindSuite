/**
 * Where a held to-do turns the page (day/todoDrop.ts): the phone's Schedule tab and the other half's AM / PM button, each a box in window
 * coordinates as its own layout measured it (web: getBoundingClientRect; native: measureInWindow), compared with the drag's point. Pure, so
 * web and native share it and it is tested without a screen.
 */
export type TurnTo = 'schedule' | 'am' | 'pm';
export type TurnBox = { left: number; top: number; width: number; height: number };
export type TurnSpot = { to: TurnTo; box: TurnBox | null; open: boolean };

/** The open spot whose box holds `at` (left and top edges in, right and bottom out), or null. A closed spot (the tab or half already shown) or one not measured never turns. */
export function turnAt(spots: readonly TurnSpot[], at: { x: number; y: number }): TurnTo | null {
  for (const spot of spots) {
    const b = spot.box;
    if (!spot.open || !b || b.width <= 0 || b.height <= 0) { continue; }
    if (at.x >= b.left && at.x < b.left + b.width && at.y >= b.top && at.y < b.top + b.height) { return spot.to; }
  }
  return null;
}
