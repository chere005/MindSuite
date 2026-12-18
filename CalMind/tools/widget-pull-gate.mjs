// The carry-over gate's --server mode (tools/carryover-gate.sh): the server's widget_pull hands the widget a SELECTION
// of the store (lib/widgetpull.php wp_select: no notes, no done reminders, no one-off event long over), and the widget
// runs core's watchFeed over it. This proves that selection changes nothing the widget draws: for every carry-over
// vector and 300 fuzzed accounts, at the server's today, a day before and a day after (a phone in another zone), core
// over the PHP-selected records equals core over the whole store, for the device's today and for tomorrow.
//
//   npx tsx tools/widget-pull-gate.mjs        (run by sh tools/carryover-gate.sh --server)
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addDays } from '../../packages/mind-core/src/day';
import { widgetFeedFrom } from '../../packages/mind-core/src/watch';
import { carrySpec, caseRecs } from '../../packages/mind-core/test/carryover-vectors';
import { widgetStore } from '../../packages/mind-core/test/widget-fuzz';

const CALMIND = join(dirname(fileURLToPath(import.meta.url)), '..');
const stores = [];
for (const c of carrySpec().cases) {
  stores.push({ name: `vector: ${c.name}`, today: c.today, mine: caseRecs(c), theirs: null });
}
for (let i = 0; i < 300; i++) {
  const s = widgetStore(i);
  stores.push({ name: `fuzz ${i}`, today: s.today, mine: s.recs, theirs: s.shared?.recs ?? null, partner: s.shared?.partner ?? null });
}
const tmp = mkdtempSync(join(tmpdir(), 'widget-pull-gate-'));
let selected;
try {
  writeFileSync(join(tmp, 'in.json'), JSON.stringify({
    stores: stores.map((s) => ({ name: s.name, todays: [addDays(s.today, -1), s.today, addDays(s.today, 1)], mine: s.mine, theirs: s.theirs })),
  }));
  execFileSync('php', [join(CALMIND, 'server/tools/widget-pull-gate.php'), join(tmp, 'in.json'), join(tmp, 'out.json')], { stdio: 'inherit' });
  selected = JSON.parse(readFileSync(join(tmp, 'out.json'), 'utf8'));
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

let checks = 0;
let dropped = 0;
const bad = [];
for (const s of stores) {
  const full = (today) => JSON.stringify(widgetFeedFrom({ recs: s.mine, shared: s.theirs ? { partner: s.partner, recs: s.theirs } : null }, today));
  for (const [serverToday, sel] of Object.entries(selected[s.name] ?? {})) {
    dropped += s.mine.length - sel.mine.length;
    for (const today of [s.today, addDays(s.today, 1)]) {
      const got = JSON.stringify(widgetFeedFrom({ recs: sel.mine, shared: sel.theirs ? { partner: s.partner, recs: sel.theirs } : null }, today));
      checks++;
      if (got !== full(today)) bad.push(`${s.name}: server today ${serverToday}, device today ${today}`);
    }
  }
  if (Object.keys(selected[s.name] ?? {}).length !== 3) bad.push(`${s.name}: the PHP selection did not answer all three server days`);
}
if (bad.length) {
  console.error(`widget-pull gate: core over the server's selection differs from core over the whole store:\n  ${bad.slice(0, 20).join('\n  ')}`);
  process.exit(1);
}
// The selection has to drop something, or the check above could not fail.
if (dropped === 0) {
  console.error('widget-pull gate: the selection dropped nothing in any store; the check proved nothing');
  process.exit(1);
}
console.log(`widget-pull gate: ${checks} feeds equal over ${stores.length} stores (${dropped} records left behind by the selection)`);
