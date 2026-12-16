import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const calendar = require('../CalMind/apps/app/src/theme.ts');
const meals = require('../MealMind/app/src/theme.ts');
const { T: ledger } = require('../AcctMind/apps/app/src/theme.ts');

function palette(app) {
  return JSON.parse(readFileSync(new URL(`../${app}/palette/palette.json`, import.meta.url), 'utf8'));
}

// Check the live theme values handed to WideFrame. Each app keeps its own palette
// even when the corresponding theme module is also shared by other apps.
function checkFrame(roles, mode, theme) {
  const tokens = {
    background: theme.bg, surface: theme.surface, border: theme.line,
    text: theme.text, 'text-muted': theme.dim, accent: theme.accent,
    'selection-background': theme.accentSoft,
  };
  for (const [role, value] of Object.entries(tokens)) {
    assert.equal(roles[role][mode], value, `${role} in ${mode}`);
  }
}

for (const [app, theme] of [['CalMind', calendar], ['MealMind', meals]]) {
  test(`${app} frame text, divider and active grip match the palette in every theme`, () => {
    const { roles } = palette(app);
    const modes = { sage: 'light', midnight: 'dark', forest: 'forest', olive: 'olive' };
    for (const name of Object.keys(theme.THEMES)) {
      theme.applyTheme(name);
      checkFrame(roles, modes[name], theme.T);
    }
  });
}

test('AcctMind frame matches its dark theme, including the selected row over the card', () => {
  const { roles } = palette('AcctMind');
  // The selected row uses a translucent color. Compare the result over its actual card.
  const shared = readFileSync(new URL('../AcctMind/apps/app/src/wide/shared.tsx', import.meta.url), 'utf8');
  const rgba = /selected:\s*['"]rgba\(([^)]+)\)/.exec(shared)[1].split(',').map(Number);
  const alpha = rgba[3];
  const selected = [1, 3, 5].map((i, n) => {
    const base = parseInt(ledger.card.slice(i, i + 2), 16);
    return Math.round(base * (1 - alpha) + rgba[n] * alpha).toString(16).padStart(2, '0');
  });
  checkFrame(roles, 'dark', { ...ledger, surface: ledger.card, line: ledger.cardEdge, accentSoft: '#' + selected.join('') });
});
