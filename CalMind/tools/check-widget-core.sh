#!/bin/sh
# The home-screen widget runs CORE itself: mind-core's watchFeed, bundled by tools/gen-widget-core.mjs into
# apps/app/targets/appwidget/WidgetCore.generated.swift and evaluated in JavaScriptCore by WidgetFetch.swift. Two
# ways that can go wrong, both checked here (part of the carry-over gate's --native mode, no skip):
#
#   1. a STALE bundle: core changed (the carry-over rule above all) and the widget still carries the old one. The
#      committed file must equal a fresh build of current core, byte for byte.
#   2. an ENGINE difference: the widget's JavaScriptCore must give exactly what node gives. WidgetCore.feedJSON is
#      lifted out of WidgetFetch.swift (the widget's own host code, not a copy), run under macOS JavaScriptCore on
#      every carry-over vector and 300 fuzzed accounts for today and tomorrow, and compared with node's watchFeed;
#      every result must also decode with the widget's own Feed structs.
#
#   sh tools/check-widget-core.sh
set -e
cd "$(dirname "$0")/.."
fail() { echo "widget core: $*" >&2; exit 1; }
command -v node >/dev/null 2>&1 || fail "node is missing"
command -v swift >/dev/null 2>&1 || fail "swift is missing"
command -v python3 >/dev/null 2>&1 || fail "python3 is missing"
[ -d node_modules/rolldown ] || fail "rolldown is missing (npm install at CalMind)"

TMP=$(mktemp -d "${TMPDIR:-/tmp}/widgetcore.XXXXXX")
trap 'rm -rf "$TMP"' EXIT
GEN=apps/app/targets/appwidget/WidgetCore.generated.swift

# 1. Fresh build against the committed one.
node tools/gen-widget-core.mjs --out "$TMP/fresh.swift" >/dev/null || fail "the bundle did not build"
cmp -s "$TMP/fresh.swift" "$GEN" || fail "$GEN is stale: core changed since it was generated (run: node tools/gen-widget-core.mjs)"

# 2. JavaScriptCore against node, on the same inputs.
MIND_CORE=$(cd ../packages/mind-core && pwd)
cat > "$TMP/cases.mjs" <<'JS'
import { writeFileSync } from 'node:fs';
import { addDays } from '__MC__/src/day.ts';
import { widgetFeedFrom } from '__MC__/src/watch.ts';
import { carrySpec, caseRecs } from '__MC__/test/carryover-vectors.ts';
import { widgetStore } from '__MC__/test/widget-fuzz.ts';
const inputs = [];
for (const c of carrySpec().cases) inputs.push({ today: c.today, pulled: { recs: caseRecs(c), shared: null } });
for (let i = 0; i < 300; i++) {
  const s = widgetStore(5000 + i);
  // The server's reply shape, extra keys and all: the widget hands JavaScriptCore the reply as it came.
  inputs.push({ today: s.today, pulled: { ok: true, user: 'u', tag: 't', recs: s.recs, shared: s.shared } });
}
const cases = [];
for (const { today, pulled } of inputs) {
  for (const day of [today, addDays(today, 1)]) {
    cases.push({ today: day, pulled: JSON.stringify(pulled), want: JSON.stringify(widgetFeedFrom(JSON.parse(JSON.stringify(pulled)), day)) });
  }
}
writeFileSync(process.argv[2], JSON.stringify(cases));
JS
sed -e "s#__MC__#$MIND_CORE#g" "$TMP/cases.mjs" > "$TMP/cases.mjs.new" && mv "$TMP/cases.mjs.new" "$TMP/cases.mjs"
npx tsx "$TMP/cases.mjs" "$TMP/cases.json" || fail "the cases did not build"

python3 - "$TMP/run.swift" "$TMP/cases.json" <<'PY'
import sys
fetch = open('apps/app/targets/appwidget/WidgetFetch.swift').read()
widget = open('apps/app/targets/appwidget/HomeWidget.swift').read()
def block(src, start):
    i = src.index(start)
    depth, k = 0, src.index('{', i)
    while True:
        if src[k] == '{': depth += 1
        elif src[k] == '}':
            depth -= 1
            if depth == 0: break
        k += 1
    return src[i:k+1]
# The widget's host function as it ships, inside a namespace of the same name.
host = 'enum WidgetCore {\n' + block(fetch, '    enum Failure') + '\n' + block(fetch, '    static func feedJSON(') + '\n}'
types = '\n'.join(block(widget, 'struct %s' % n) for n in ['WRow', 'WEvent', 'WFolder', 'WCalendar', 'WDay', 'WLine', 'Feed'])
types = types.replace(', Identifiable, Hashable', '').replace(', Identifiable', '')
gen = open('apps/app/targets/appwidget/WidgetCore.generated.swift').read().replace('import Foundation', '')
open(sys.argv[1], 'w').write('''
import Foundation
import JavaScriptCore
%s
%s
%s
struct Case: Codable { let today: String; let pulled: String; let want: String }
let cases = try JSONDecoder().decode([Case].self, from: Data(contentsOf: URL(fileURLWithPath: "%s")))
var bad = 0, days = 0
for (i, c) in cases.enumerated() {
    switch WidgetCore.feedJSON(pulled: Data(c.pulled.utf8), today: c.today) {
    case let .failure(f):
        bad += 1; if bad <= 5 { print("case \\(i) (\\(c.today)): JavaScriptCore failed: \\(f)") }
    case let .success(out):
        let got = String(decoding: out, as: UTF8.self)
        if got != c.want {
            bad += 1; if bad <= 5 { print("case \\(i) (\\(c.today)): JavaScriptCore and node differ\\n  jsc:  \\(got.prefix(300))\\n  node: \\(c.want.prefix(300))") }
        }
        do { days += (try JSONDecoder().decode(Feed.self, from: out)).days?.count ?? 0 }
        catch { bad += 1; if bad <= 5 { print("case \\(i): the widget's Feed does not decode it: \\(error)") } }
    }
}
if days == 0 { print("no case produced a single day — the comparison proved nothing"); bad += 1 }
print(bad == 0 ? "widget core: JavaScriptCore equals node on \\(cases.count) feeds (\\(days) days drawn)" : "widget core: \\(bad) failures")
exit(bad == 0 ? 0 : 1)
''' % (gen, host, types, sys.argv[2]))
PY
swift "$TMP/run.swift" || fail "the bundled core under JavaScriptCore does not match node"
