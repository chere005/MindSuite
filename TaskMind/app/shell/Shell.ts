import { ROLE_LABELS, displayName, type Screen, type Session } from '../../packages/core/src/taskmind';
import { setTheme } from '../colors';
import { SESSION_ENDED, SIGN_IN, SIGN_IN_AGAIN, SIGN_OUT } from '../../packages/core/src/signin';
import './suite-topbar.js';

declare global { interface Window { MindSuiteTopBar: { mountAccountMenu(root: ParentNode): () => void }; } }

/** One element with text set as text, never as markup: names and usernames are untrusted. */
function h<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
}

/** The suite-style monogram: TM in one stroke. The same drawing as server/public/TaskMind/icon.svg. */
function mark(): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 96 96'); svg.setAttribute('class', 'brand-mark'); svg.setAttribute('aria-hidden', 'true');
  const tile = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  tile.setAttribute('width', '96'); tile.setAttribute('height', '96'); tile.setAttribute('rx', '20'); tile.setAttribute('fill', '#111111');
  const stroke = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  stroke.setAttribute('d', 'M 14 26 H 46 M 30 26 V 70 M 58 70 L 58 40 L 68 54 L 78 40 L 78 70');
  for (const [name, value] of Object.entries({ fill: 'none', stroke: '#d58dee', 'stroke-width': '9', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) stroke.setAttribute(name, value);
  svg.append(tile, stroke);
  return svg;
}

let dropHeader: (() => void) | null = null;

function card(root: HTMLElement, title: string, ...lines: HTMLElement[]) {
  dropHeader?.(); dropHeader = null;
  const section = h('section', 'card');
  section.setAttribute('aria-labelledby', 'screen-title');
  const heading = h('h1', '', title);
  heading.id = 'screen-title';
  section.append(mark(), heading, ...lines);
  const main = h('main', 'stage');
  main.append(section);
  root.replaceChildren(main);
}

function link(text: string): HTMLAnchorElement {
  const a = h('a', 'primary', text);
  a.href = './';
  return a;
}

/** Signed in as a team member. The workspace views mount here once the data store exists; until then the page says who is in. */
export function renderSession(root: HTMLElement, session: Session) {
  dropHeader?.(); dropHeader = null;
  setTheme(session.theme);
  document.title = 'TaskMind';
  const header = h('header', 'ms-app-bar');
  header.append(h('div', 'ms-app-brand'));
  header.firstElementChild!.append(h('h1', 'ms-app-title', 'TaskMind'));
  const actions = h('div', 'ms-app-actions');
  const user = h('div', 'ms-app-user');
  const button = h('button', 'ms-app-account'); button.type = 'button'; button.id = 'userBtn';
  button.setAttribute('aria-haspopup', 'menu'); button.setAttribute('aria-expanded', 'false'); button.setAttribute('aria-controls', 'userMenu');
  const name = displayName(session.name, session.me);
  const face = h('span', 'ms-app-account-face'); face.append(h('span', 'ms-app-account-label', name), h('span', 'ms-app-caret')); // the shared CSS draws the chevron
  face.lastElementChild!.setAttribute('aria-hidden', 'true'); button.title = name; button.append(face);
  const menu = h('div', 'ms-app-menu'); menu.id = 'userMenu'; menu.hidden = true;
  const accountData = document.getElementById('app')?.dataset;
  const account = accountData?.accountHref || accountData?.signoutNext || accountData?.signoutAction;
  if (account) { const a = h('a', 'ms-app-menu-row', 'Account'); a.href = account; menu.append(a); }
  const settings = h('button', 'ms-app-menu-row', 'Settings'); settings.type = 'button'; settings.id = 'setBtn'; menu.append(settings);
  const signout = signOut(session.csrf); signout.className = ''; signout.querySelector('button')!.className = 'ms-app-menu-row'; menu.append(signout);
  const close = () => { menu.hidden = true; button.setAttribute('aria-expanded', 'false'); };
  user.append(button, menu); actions.append(user); header.append(actions);
  const dialog = h('dialog', 'scaffold-settings'); dialog.setAttribute('aria-labelledby', 'settings-title');
  const settingsTitle = h('h2', '', 'Settings'); settingsTitle.id = 'settings-title';
  dialog.append(settingsTitle, h('p', 'dim', 'Theme: ' + session.theme));
  if (account) { const a = h('a', '', 'Manage account and sign-in'); a.href = account; dialog.append(a); }
  const done = h('button', 'quiet', 'Done'); done.type = 'button'; done.addEventListener('click', () => dialog.close()); dialog.append(done);
  settings.addEventListener('click', () => { close(); dialog.showModal(); });
  dialog.addEventListener('close', () => button.focus());
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  const main = h('main', 'stage');
  const section = h('section', 'card');
  const who = h('p', 'who');
  who.append('Signed in as ', h('strong', '', name), ' ', h('span', 'role', ROLE_LABELS[session.role]));
  section.append(who, h('p', 'dim', 'Projects, tasks and the board open here when the team workspace arrives.'));
  main.append(section); root.replaceChildren(header, main, dialog);
  dropHeader = window.MindSuiteTopBar.mountAccountMenu(root);
}

/**
 * Where Sign out posts, and what. Under the suite's shared sign-in the page (server/public/TaskMind/index.php) names the account
 * page on #app (data-signout-action, data-signout-next): the form posts there, with the sign-in to return to. Without the
 * attributes it posts to this page, as it always did. In an installed shell the page names itself with
 * data-signout-op="native_signout" (the gate revokes that app session only); no other operation is taken from the page.
 */
export function signOutPlan(csrf: string, at: { signoutAction?: string; signoutNext?: string; signoutOp?: string } | undefined): { action: string; fields: [string, string][] } {
  const op = at?.signoutAction && at.signoutOp === 'native_signout' ? 'native_signout' : 'logout';
  const fields: [string, string][] = [['csrf', csrf], ['action', op]];
  if (!at?.signoutAction) return { action: './', fields };
  if (at.signoutNext) fields.push(['next', at.signoutNext]);
  return { action: at.signoutAction, fields };
}

/** Signing out is a real form post (index.php, or the account page, ends the session and answers 303): no script is involved. */
function signOut(csrf: string): HTMLFormElement {
  const plan = signOutPlan(csrf, document.getElementById('app')?.dataset);
  const form = h('form', 'sign-out');
  form.method = 'post'; form.action = plan.action;
  for (const [name, value] of plan.fields) {
    const input = h('input', ''); input.type = 'hidden'; input.name = name; input.value = value; form.append(input);
  }
  const button = h('button', 'quiet', SIGN_OUT); button.type = 'submit';
  form.append(button);
  return form;
}

/** What the page shows instead of the app. Private content is never in the DOM when one of these is. */
export function renderScreen(root: HTMLElement, screen: Exclude<Screen, 'signedIn'>) {
  document.body.classList.remove('drawer-open');
  if (screen === 'signedOut') { card(root, SIGN_IN_AGAIN, h('p', 'dim', SESSION_ENDED), link(SIGN_IN)); return; }
  if (screen === 'denied') { card(root, 'Members only', h('p', 'dim', 'TaskMind is for members of its team. Sign in as a member.'), link('Back to sign-in')); return; }
  card(root, 'Unable to open TaskMind', h('p', 'dim', 'Your saved work is preserved. Reconnect and try again.'), link('Try again'));
}
