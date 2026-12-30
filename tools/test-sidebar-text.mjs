// Sidebar text is one size in every app (Sean, 2026-12-29). The sizes live in components/sidebartext.ts, whose copies
// check-shared.mjs keeps alike; this refuses an app that types a size of its own into its sidebar, or has a sidebar nobody listed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

/** Each app's sidebar: the files that are nothing else, and the styles of it that live in a larger file. */
const SIDEBARS = {
  calmind: { whole: ['CalMind/apps/app/src/components/WideFrame.tsx', 'CalMind/apps/app/src/components/WideNavRows.tsx'], styles: [['CalMind/apps/app/src/components/WideShell.tsx', 'search']] },
  mealmind: { whole: ['MealMind/app/src/components/WideFrame.tsx'], styles: [['MealMind/app/src/wide/ChefWide.tsx', 'search']] },
  acctmind: { whole: ['AcctMind/apps/app/src/components/WideFrame.tsx'], styles: [['AcctMind/apps/app/src/wide/WideApp.tsx', 'sync']] },
  // The phone's drawer is the same component; its own sizes are the `p` styles.
  planmind: { whole: ['PlanMind/apps/app/src/shell/Sidebar.tsx'], but: /\/\*\* The phone drawer's own text .*\*\/\nconst p = [\s\S]*?\n}\);\n/ },
  // TaskMind's tab opens seancheren-site's /taskmind/, whose sidebar is that repository's CSS:
  // its tools/taskmind-ui-tests/text-sizes.js holds it to these same sizes. A size changed here is changed there too.
  taskmind: null,
};
const typed = (text) => [...text.matchAll(/fontSize:\s*\d+/g)].map((m) => m[0]);

test('every app in the MindSuite window is listed', () => {
  assert.deepEqual(JSON.parse(read('Desktop/apps.json')).apps.map((a) => a.key).sort(), Object.keys(SIDEBARS).sort());
});

for (const [app, sidebar] of Object.entries(SIDEBARS)) {
  if (!sidebar) continue;
  test(`${app}'s sidebar reads its text sizes from sidebartext.ts`, () => {
    for (const path of sidebar.whole) {
      const text = read(path);
      if (sidebar.but) assert.match(text, sidebar.but, `${path}: the phone's styles moved`);
      const own = sidebar.but ? text.replace(sidebar.but, '') : text;
      assert.deepEqual(typed(own), [], path);
      assert.match(own, /fontSize: SIDEBAR_TEXT\.row/, path);
    }
    for (const [path, name] of sidebar.styles ?? []) {
      const style = new RegExp(`^  ${name}: \\{.*\\},$`, 'm').exec(read(path))?.[0];
      assert.ok(style, `${path}: no ${name} style`);
      assert.match(style, /fontSize: SIDEBAR_TEXT\./, `${path} ${name}`);
    }
  });
}
