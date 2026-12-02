/**
 * Where the web build's Sign out posts, and what. Under the suite's shared sign-in the page (server/public/TaskMind/index.php) names
 * the account page on #app (data-signout-action, data-signout-next): the form posts there, with the sign-in to return to. Without the
 * attributes it posts to this page, as it always did. In a native context the page names itself with data-signout-op="native_signout"
 * (the gate revokes that app session only); no other operation is taken from the page.
 */
export function signOutPlan(csrf: string, at: { signoutAction?: string; signoutNext?: string; signoutOp?: string } | undefined): { action: string; fields: [string, string][] } {
  const op = at?.signoutAction && at.signoutOp === 'native_signout' ? 'native_signout' : 'logout';
  const fields: [string, string][] = [['csrf', csrf], ['action', op]];
  if (!at?.signoutAction) return { action: './', fields };
  if (at.signoutNext) fields.push(['next', at.signoutNext]);
  return { action: at.signoutAction, fields };
}
