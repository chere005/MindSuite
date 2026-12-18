#!/bin/sh
# The widget keeping itself current with no app, end to end on this Mac: the widget's real pull and core
# (apps/app/targets/appwidget/WidgetFetch.swift, lifted whole: refreshIfDue, PullReply, WidgetCore) against a real
# CalMind API (php -S on a scratch data dir and the suite's shared sign-in fixture), with only the keychain read and the
# App Group container swapped for scratch stand-ins. Another client writes through the sync API; the widget pulls,
# draws, answers `unchanged` from its tag, lays the app's unsent tick over the pull, rolls to tomorrow with no network,
# backs off (never latches) on a 403 challenge page, and stops and forgets on a JSON 401 after a sign-out.
#
# What it cannot show is WidgetKit itself scheduling the timeline on a phone; that needs a device or a simulator with
# the widget on its home screen.
#
#   sh tools/check-widget-pull-e2e.sh          (needs php, swift, python3 and the site lib: CALMIND_SITE_LIB_TEST)
set -e
cd "$(dirname "$0")/.."
ROOT=$(pwd)
fail() { echo "widget pull e2e: $*" >&2; exit 1; }
for c in php swift python3 curl; do command -v $c >/dev/null 2>&1 || fail "$c is missing"; done
TMP=$(mktemp -d "${TMPDIR:-/tmp}/widgetpull.XXXXXX")
# The App Group's defaults: an absolute suite name is a plist at that path, gone with $TMP.
SUITE="$TMP/app-group-defaults"
API_PID=''; CH_PID=''
cleanup() {
  for P in $API_PID $CH_PID; do kill "$P" 2>/dev/null || true; wait "$P" 2>/dev/null || true; done
  rm -rf "$TMP"
}
trap cleanup EXIT

# Ports: 8981-8989 (8790-8799 belong to the lanes).
free_port() { for p in 8981 8982 8983 8984 8985 8986 8987 8988 8989; do
  [ "$p" = "${1:-}" ] && continue
  lsof -nP -iTCP:"$p" -sTCP:LISTEN >/dev/null 2>&1 || { echo "$p"; return 0; }; done; return 1; }
PORT=$(free_port) || fail "no free port in 8981-8989"
CH_PORT=$(free_port "$PORT") || fail "no second free port in 8981-8989"

cat > "$TMP/fixture.php" <<'PHP'
<?php
require_once $argv[1] . '/server/tools/shared-fixture.php';
$fx = fx_shared($argv[2] . '/site');
fx_account($fx['acfg'], 'widgetproof', 'longenough1');
@mkdir($argv[2] . '/data', 0700, true);
foreach ($fx['env'] + ['CALMIND_DATA_DIR' => $argv[2] . '/data'] as $k => $v) { echo 'export ' . $k . '=' . escapeshellarg($v) . "\n"; }
PHP
php "$TMP/fixture.php" "$ROOT" "$TMP" > "$TMP/env.sh" || fail "the shared sign-in fixture did not start (CALMIND_SITE_LIB_TEST?)"
printf '<?php http_response_code(403); header("Content-Type: text/html"); echo "<html><body>Checking your browser</body></html>"; return true;\n' > "$TMP/challenge.php"
( . "$TMP/env.sh"; exec php -S "127.0.0.1:$PORT" -t server/public >"$TMP/php.log" 2>&1 ) &
API_PID=$!
php -S "127.0.0.1:$CH_PORT" "$TMP/challenge.php" >"$TMP/challenge.log" 2>&1 &
CH_PID=$!
API="http://127.0.0.1:$PORT/api/index.php"
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do curl -s -o /dev/null "$API" && break; sleep 0.25; done
TOKEN=$(curl -s -X POST -H 'Content-Type: application/json' -d '{"action":"login","username":"widgetproof","password":"longenough1"}' "$API" \
  | python3 -c 'import json,sys; print(json.load(sys.stdin)["token"])') || fail "could not sign the fixture account in ($TMP/php.log)"

python3 - "$TMP/proof.swift" "$TMP/group" "$SUITE" <<'PY'
import sys
fetch = open('apps/app/targets/appwidget/WidgetFetch.swift').read()
widget = open('apps/app/targets/appwidget/HomeWidget.swift').read()
gen = open('apps/app/targets/appwidget/WidgetCore.generated.swift').read().replace('import Foundation', '')
out, scratch, suite = sys.argv[1:4]
def block(src, start):
    i = src.index(start)
    depth, k = 0, src.index('{', i)
    while True:
        if src[k] == '{': depth += 1
        elif src[k] == '}':
            depth -= 1
            if depth == 0: break
        k += 1
    return src[i:k + 1]
consts = '\n'.join(l.replace('private let', 'let') for l in fetch.splitlines() if l.startswith('private let ') and 'GROUP_ID' not in l)
wf = block(fetch, 'enum WidgetFetch {')
wf = wf.replace(block(wf, '    static var container: URL? {'), '    static var container: URL? { URL(fileURLWithPath: "%s") }' % scratch)
sess = block(fetch, 'struct SharedSession')
sess = sess.replace(block(sess, '    static func read() -> SharedSession? {'), '    static func read() -> SharedSession? { CURRENT }')
types = '\n'.join(block(widget, 'struct %s' % n) for n in ['WRow', 'WEvent', 'WFolder', 'WCalendar', 'WDay', 'WLine', 'Feed'])
types = types.replace(', Identifiable, Hashable', '').replace(', Identifiable', '')
scenario = r'''
let env = ProcessInfo.processInfo.environment
let API = env["API"]!, TOKEN = env["TOKEN"]!, TODAY = env["TODAY"]!, TOMORROW = env["TOMORROW"]!, CHALLENGE = env["CHALLENGE"]!
let defaults = UserDefaults(suiteName: GROUP_ID)!
var bad = 0
func check(_ ok: Bool, _ why: String) { print((ok ? "  ok   " : "  FAIL ") + why); if !ok { bad += 1 } }
func post(_ body: [String: Any]) async -> Int {
    var req = URLRequest(url: URL(string: API)!)
    req.httpMethod = "POST"
    req.setValue("application/json", forHTTPHeaderField: "Content-Type")
    req.setValue("Bearer \(TOKEN)", forHTTPHeaderField: "Authorization")
    req.httpBody = try! JSONSerialization.data(withJSONObject: body)
    let (_, resp) = try! await URLSession.shared.data(for: req)
    return (resp as! HTTPURLResponse).statusCode
}
func ids(_ f: Feed?, _ day: String = TODAY) -> [String] { (f?.days ?? []).first { $0.date == day }?.lines.map(\.id) ?? [] }
let rem = { (done: Bool, updated: Int) -> [String: Any] in
    ["id": "r1", "type": "reminder", "updated": updated, "payload": ["text": "water plants", "due": TODAY, "time": NSNull(), "done": done,
     "repeat": NSNull(), "folderId": "f1", "sectionId": "s1", "indent": 0, "ord": "a"]] }
let session = SharedSession(serverUrl: API, token: TOKEN, user: "widgetproof", install: "n")
CURRENT = session
var clock = Date().timeIntervalSince1970
func pull() async { clock += 61; await WidgetFetch.refreshIfDue(now: Date(timeIntervalSince1970: clock)) }

print("another client writes; the widget pulls and draws with no app")
check(await post(["action": "sync", "cursor": 0, "changes": [
    ["id": "f1", "type": "folder", "updated": 1, "payload": ["name": "Home", "color": "#4c8bf0", "ord": "a", "app": "reminders"]],
    ["id": "s1", "type": "section", "updated": 1, "payload": ["name": "General", "folderId": "f1", "ord": "a"]],
    ["id": "c1", "type": "calendar", "updated": 1, "payload": ["name": "Personal", "color": "#0379f6", "ord": "a"]],
    rem(false, 1)]]) == 200, "the other client's write landed")
await pull()
check(WidgetFetch.serverAt(session: session) != nil, "records stored for this account on this server")
check(ids(WidgetCore.guarded(today: TODAY)) == ["r1"], "today draws the reminder")
check(await post(["action": "sync", "cursor": 0, "changes": [
    ["id": "e1", "type": "event", "updated": 2, "payload": ["text": "dentist", "date": TODAY, "time": "23:00", "repeat": NSNull(), "calendarId": "c1", "ord": "a"]]]]) == 200,
      "a second write elsewhere")
await pull()
check(Set(ids(WidgetCore.guarded(today: TODAY))) == ["r1", "e1"], "the next timeline draws it")
let before = WidgetFetch.meta()?.at ?? 0
await pull()
check((WidgetFetch.meta()?.at ?? 0) > before && Set(ids(WidgetCore.guarded(today: TODAY))) == ["r1", "e1"], "nothing changed: answered from the tag, drawn the same")
let owed = try! JSONSerialization.data(withJSONObject: ["user": "widgetproof", "recs": [rem(true, 5)]])
check(WidgetFetch.owedBelongs(owed, to: "widgetproof") && ids(WidgetCore.guarded(today: TODAY, owed: owed)) == ["e1"],
      "the app's unsent tick, laid over the pull, takes the reminder off")
let t = WidgetCore.guarded(today: TOMORROW)
check(t?.days?.first?.date == TOMORROW && t?.days?.first?.lines.contains { $0.id == "r1" && $0.overdue } == true,
      "tomorrow with no network: the open reminder is on the new today, overdue")
CURRENT = SharedSession(serverUrl: CHALLENGE, token: TOKEN, user: "widgetproof", install: "n")
await pull()
check(defaults.object(forKey: FETCH_BACKOFF) != nil && defaults.string(forKey: FETCH_REJECTED) == nil && WidgetFetch.records() != nil,
      "a 403 challenge page backs off, latches nothing and keeps what was pulled")
defaults.removeObject(forKey: FETCH_BACKOFF)
CURRENT = session
check(await post(["action": "logout"]) == 200, "signed out elsewhere")
await pull()
check(defaults.string(forKey: FETCH_REJECTED) == session.tokenHash && WidgetFetch.records() == nil && WidgetCore.guarded(today: TODAY) == nil,
      "the JSON 401 stops the pull and forgets the records: the app's push is drawn")
print(bad == 0 ? "widget pull e2e: the widget kept itself current with no app, and handled the refusals" : "widget pull e2e: \(bad) failures")
exit(bad == 0 ? 0 : 1)
'''
open(out, 'w').write('''
import CryptoKit
import Foundation
import JavaScriptCore
import Security
let GROUP_ID = "%(suite)s"
%(consts)s
nonisolated(unsafe) var CURRENT: SharedSession? = nil
%(sess)s
%(meta)s
%(reply)s
%(wf)s
%(core)s
%(gen)s
%(types)s
''' % dict(suite=suite, consts=consts, sess=sess, meta=block(fetch, 'struct ServerMeta'), reply=block(fetch, 'enum PullReply'),
           wf=wf, core=block(fetch, 'enum WidgetCore {'), gen=gen, types=types) + scenario)
PY
mkdir -p "$TMP/group"
TODAY=$(date +%Y-%m-%d)
TOMORROW=$(python3 -c 'import datetime; print(datetime.date.today() + datetime.timedelta(days=1))')
API="$API" TOKEN="$TOKEN" TODAY="$TODAY" TOMORROW="$TOMORROW" CHALLENGE="http://127.0.0.1:$CH_PORT/api/index.php" \
  swift "$TMP/proof.swift" 2>"$TMP/proof.log" || { cat "$TMP/proof.log" >&2; fail "the widget's own pull did not hold end to end"; }
