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
#      every result must also decode with the widget's own Feed structs. 150 more carry the phone's unsent edits
#      (test/widget-fuzz.ts owedEdits): JavaScriptCore over the pull with them laid over must equal node over the
#      store the app itself draws.
#   3. the RUN GUARD: WidgetCore.guarded, lifted whole, called from many threads at once (snapshot, each timeline
#      and the configuration picker do exactly that) must give every caller the feed and never mistake a live run
#      for a killed one; and the run-marker table (a killed run, another live process, an old build's marker).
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
# The run-guard check's scratch defaults: an absolute suite name is a plist at that path, so it goes with $TMP and
# never reaches ~/Library/Preferences.
SUITE="$TMP/app-group-defaults"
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
import { owedEdits, widgetStore } from '__MC__/test/widget-fuzz.ts';
const inputs = [];
for (const c of carrySpec().cases) inputs.push({ today: c.today, pulled: { recs: caseRecs(c), shared: null } });
for (let i = 0; i < 300; i++) {
  const s = widgetStore(5000 + i);
  // The server's reply shape, extra keys and all: the widget hands JavaScriptCore the reply as it came.
  inputs.push({ today: s.today, pulled: { ok: true, user: 'u', tag: 't', recs: s.recs, shared: s.shared } });
}
for (let i = 0; i < 150; i++) {
  // The phone's unsent edits, as the app hands them over ({user, recs}), against the store the app draws.
  const s = widgetStore(7000 + i);
  const e = owedEdits(s, 7000 + i);
  inputs.push({ today: s.today, pulled: { ok: true, user: 'u', tag: 't', recs: e.server, shared: s.shared },
    owed: { user: 'u', recs: e.owed }, app: { recs: e.after, shared: s.shared } });
}
const cases = [];
for (const { today, pulled, owed, app } of inputs) {
  for (const day of [today, addDays(today, 1)]) {
    cases.push({ today: day, pulled: JSON.stringify(pulled), owed: owed ? JSON.stringify(owed) : '',
      want: JSON.stringify(widgetFeedFrom(JSON.parse(JSON.stringify(app ?? pulled)), day)) });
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
struct Case: Codable { let today: String; let pulled: String; let owed: String; let want: String }
let cases = try JSONDecoder().decode([Case].self, from: Data(contentsOf: URL(fileURLWithPath: "%s")))
var bad = 0, days = 0, owedCases = 0
for (i, c) in cases.enumerated() {
    if !c.owed.isEmpty { owedCases += 1 }
    switch WidgetCore.feedJSON(pulled: Data(c.pulled.utf8), today: c.today, owed: c.owed.isEmpty ? nil : Data(c.owed.utf8)) {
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
if owedCases < 200 { print("only \\(owedCases) cases carried owed edits"); bad += 1 }
print(bad == 0 ? "widget core: JavaScriptCore equals node on \\(cases.count) feeds (\\(days) days drawn, \\(owedCases) with owed edits)" : "widget core: \\(bad) failures")
exit(bad == 0 ? 0 : 1)
''' % (gen, host, types, sys.argv[2]))
PY
swift "$TMP/run.swift" || fail "the bundled core under JavaScriptCore does not match node"

# 3. The run guard, lifted whole: WidgetCore as it ships, over a stub WidgetFetch and a scratch defaults suite.
STORE=$(node -e '
  const fs = require("fs");
  const c = JSON.parse(fs.readFileSync(process.argv[1], "utf8")).find((x) => x.owed === "" && x.pulled.includes("\"ok\":true"));
  fs.writeFileSync(process.argv[2], c.pulled); console.log(c.today);
' "$TMP/cases.json" "$TMP/pulled.json") || fail "no store for the run-guard check"
python3 - "$TMP/guard.swift" "$TMP/pulled.json" "$STORE" "$SUITE" <<'PY'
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
core = block(fetch, 'enum WidgetCore {')
consts = '\n'.join(l for l in fetch.splitlines() if l.startswith('private let CORE_'))
types = '\n'.join(block(widget, 'struct %s' % n) for n in ['WRow', 'WEvent', 'WFolder', 'WCalendar', 'WDay', 'WLine', 'Feed'])
types = types.replace(', Identifiable, Hashable', '').replace(', Identifiable', '')
gen = open('apps/app/targets/appwidget/WidgetCore.generated.swift').read().replace('import Foundation', '')
open(sys.argv[1], 'w').write('''
import CryptoKit
import Foundation
import JavaScriptCore
let GROUP_ID = "%(suite)s"
%(consts)s
struct ServerMeta { let user: String; let tag: String; var serverUrl: String? = nil }
let PULLED = try! Data(contentsOf: URL(fileURLWithPath: "%(pulled)s"))
enum WidgetFetch {
    static func records() -> Data? { PULLED }
    static func meta() -> ServerMeta? { ServerMeta(user: "u", tag: "t") }
}
%(gen)s
%(types)s
%(core)s
let today = "%(today)s"
let d = UserDefaults(suiteName: GROUP_ID)!
var bad = 0
func check(_ ok: Bool, _ why: String) { if !ok { bad += 1; print("run guard: " + why) } }
// Many callers at once, round after round, the memo forgotten between rounds so every round runs core.
var nils = 0
let tally = NSLock()
for _ in 0..<12 {
    WidgetCore.forget()
    DispatchQueue.concurrentPerform(iterations: 6) { _ in
        let f = WidgetCore.guarded(today: today)
        if f == nil { tally.lock(); nils += 1; tally.unlock() }
    }
}
check(nils == 0, "\\(nils) of 72 overlapping calls got no feed")
check(d.object(forKey: CORE_SKIP) == nil, "overlapping calls were taken for a killed run: JavaScriptCore switched off for 6 h")
check(d.object(forKey: CORE_RUNNING) == nil, "the run marker was left behind by a run that finished")
// The marker table.
let now = 1_800_000_000.0
let me = "42:abc"
check(WidgetCore.marker(nil, me: me, now: now, alive: { _ in true }) == .none, "no marker: no run")
check(WidgetCore.marker("42:abc|\\(now - 1)", me: me, now: now, alive: { _ in false }) == .mine, "this process's own marker")
check(WidgetCore.marker("77:zz|\\(now - 1)", me: me, now: now, alive: { _ in true }) == .busy, "another live process, just started")
check(WidgetCore.marker("77:zz|\\(now - 1)", me: me, now: now, alive: { _ in false }) == .killed, "a process that is gone")
check(WidgetCore.marker("77:zz|\\(now - 600)", me: me, now: now, alive: { _ in true }) == .killed, "a run 10 minutes old is not running")
check(WidgetCore.marker(now - 1, me: me, now: now, alive: { _ in true }) == .killed, "an older build's bare-time marker")
check(WidgetCore.marker("junk", me: me, now: now, alive: { _ in true }) == .killed, "an unreadable marker")
check(WidgetCore.alive(getpid()) && WidgetCore.alive(1), "this process and launchd are alive")
// A killed run's marker, then a live process's, through guarded() itself.
WidgetCore.forget()
d.set("999999:gone|\\(Date().timeIntervalSince1970 - 5)", forKey: CORE_RUNNING)
check(WidgetCore.guarded(today: today) == nil && d.object(forKey: CORE_SKIP) != nil, "a killed run's marker switches core off for 6 h")
d.removeObject(forKey: CORE_SKIP)
WidgetCore.forget()
d.set("1:launchd|\\(Date().timeIntervalSince1970 - 5)", forKey: CORE_RUNNING)
check(WidgetCore.guarded(today: today) == nil && d.object(forKey: CORE_SKIP) == nil, "another live process's run draws the app's feed this once, nothing switched off")
d.removeObject(forKey: CORE_RUNNING)
check(WidgetCore.guarded(today: today) != nil, "with the marker gone core runs again")
print(bad == 0 ? "widget core: 72 overlapping runs all drew, and the run-marker table holds" : "widget core: \\(bad) run-guard failures")
exit(bad == 0 ? 0 : 1)
''' % dict(suite=sys.argv[4], consts=consts, pulled=sys.argv[2], gen=gen, types=types, core=core, today=sys.argv[3]))
PY
swift "$TMP/guard.swift" 2>"$TMP/guard.log" || { cat "$TMP/guard.log" >&2; fail "the run guard mistakes overlapping runs for a killed one, or its marker table is wrong"; }
