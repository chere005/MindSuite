// What tools/round-check.mjs shows AgentSuite's round-check: the workspace window's own page (shell.html, the only page
// MindSuite Desktop draws itself; the apps in its panes have their own checks), loaded from disk as Electron loads it,
// with a stand-in for the bridge shell-preload.cjs gives it. Dark and light, one pane and two, a pane that failed, the
// picker's editor, and each control focused from the keyboard. A corner is judged the first time it is on screen, so a
// state that only recolours a control gets a scene that starts in it. A new control or state gets a stop here in the
// same change. An `ignore` entry needs a reason the owner would accept.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DESKTOP = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SHELL = pathToFileURL(path.join(DESKTOP, 'shell.html')).href;
const APPS = JSON.parse(readFileSync(path.join(DESKTOP, 'apps.json'), 'utf8')).apps;
const keys = APPS.map((app) => app.key);

/** window.suite, as shell-preload.cjs exposes it, answering from a state held in the page the way main.cjs and workspace.cjs do. */
function bridge(first) {
  let state = first;
  const listeners = [];
  const set = (next) => { state = { ...state, ...next }; for (const tell of listeners) tell(state); return Promise.resolve(state); };
  window.suite = Object.freeze({
    state: () => Promise.resolve(state),
    select: (key, side) => set(!state.split ? { left: key } : side === 'right' ? (key === state.left ? {} : { right: key }) : { left: key, right: key === state.right ? state.left : state.right }),
    split: () => set({ split: !state.split, right: state.split ? null : state.apps.map((app) => app.key).find((key) => key !== state.left) }),
    resize: (ratio) => set({ ratio: Math.min(.75, Math.max(.25, ratio)) }),
    picker: (picker) => set({ picker }),
    editing: () => Promise.resolve(),
    retry: () => Promise.resolve(),
    offer: () => Promise.resolve(),
    external: () => Promise.resolve(),
    subscribe: (tell) => { listeners.push(tell); },
  });
}

const workspace = (more = {}) => ({ apps: APPS, left: 'calmind', right: null, split: false, active: 'calmind', ratio: .5, picker: { order: keys, hidden: [] }, errors: {}, offers: {}, ready: ['calmind'], ...more });
const grouped = { order: [keys[0], keys[1], '|', keys[2], keys[3], keys[4]], hidden: [keys[3]] };   // a spacer, and one app hidden
const failed = 'CalMind is not installed on this computer, or the copy that is here is older than this MindSuite can open.';

function scenesFor(colorScheme) {
  // The page is opened by `prepare`, after the bridge is in place: shell.js asks it for the workspace as it loads.
  const scene = (name, state, steps = [], prepare = null) => ({
    name: `${colorScheme} ${name}`, url: 'about:blank', steps,
    prepare: async (page) => { await page.emulateMedia({ colorScheme }); await page.addInitScript(bridge, state); await page.goto(SHELL); await page.waitForSelector('nav[role="tablist"] button'); if (prepare) await prepare(page); },
  });
  return [
    scene('one pane', workspace({ picker: grouped }), [
      async (page) => { await page.click('#options'); },                                                         // the picker's editor: checked and unchecked boxes, a spacer
    ]),
    scene('pane failed', workspace({ ready: [], errors: { calmind: failed }, offers: { calmind: 'get' } })),      // Get CalMind and Retry
    scene('two panes', workspace({ split: true, right: 'mealmind', ratio: .4, ready: [], errors: { mealmind: 'Could not open MealMind.' } })),   // one opening, one failed; the right pane's icons, one pressed
    scene('keyboard', workspace({ split: true, right: 'planmind', ready: ['calmind', 'planmind'] }), [
      async (page) => { await page.keyboard.press('Tab'); },                                                     // a right-pane icon focused
      async (page) => { for (let i = 0; i < APPS.length; i++) await page.keyboard.press('Tab'); },                // the split button focused
      async (page) => { await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); await page.keyboard.press('Enter'); await page.waitForSelector('dialog[open]'); },   // the editor, opened from the keyboard: a box focused
      async (page) => { await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); },                    // a round button in a row focused
    ], async (page) => { await page.keyboard.press('Tab'); }),                                                    // the selected tab focused
  ];
}

export default {
  scenes: ['dark', 'light'].flatMap(scenesFor),
  ignore: [],
};
