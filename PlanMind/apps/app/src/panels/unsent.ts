import type { PanelContext } from '../store';
import { edits as dayEdits } from './day/edits';
import { unsentAdd as dayUnsentAdd } from './day/TodoSection';
import { unsent as periodUnsent } from './week/PeriodTodos';
import { unsavedDrafts } from './week/noteDraft';

/**
 * Whether any view holds words that were not sent, whichever view is on screen. Every store asked here lives at module level and outlives
 * its panel: the Week's and Month's add boxes and put-away edits (PeriodTodos), the Day's add field and put-away edit, and the note drafts
 * (ctx.drafts). The shell registers this once for the whole session (ui.unsent), as the DOM app's PANELS loop did, so a new release
 * never reloads over them and leaving the page asks, also from another view or the Chores page.
 */
export function heldWords(ctx: PanelContext): boolean {
  return periodUnsent() || dayEdits.unsent || dayUnsentAdd()
    || unsavedDrafts(ctx.drafts, ctx.session.notes, new Set(ctx.lists.map(l => l.id))).length > 0;
}
