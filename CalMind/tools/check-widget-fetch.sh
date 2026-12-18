#!/bin/sh
# The widget's own pull (apps/app/targets/appwidget/WidgetFetch.swift): what each server answer does to it, and whose
# records and edits it may use. Real Swift, lifted out of the widget, run on this Mac:
#
#   · PullReply.of: only the server's Bearer refusal (401 with a JSON body) stops the pull for good. A 403 is never
#     that answer here (lib/mindsuite-site-auth.php gives 403 to cookie sessions only) — it is a host block, a WAF or
#     a bot challenge, and it once latched the widget off until sign-out (review 2026-12-18). Those, HTML pages and
#     5xx back off for 30 minutes; a server without widget_pull for 6 hours.
#   · ServerMeta.belongs: stored records are this account's on THIS server (a test and a prod account can share a name).
#   · SharedSession.belongs(toInstall:): a keychain item from before a reinstall is not used.
#   · WidgetFetch.owedBelongs: the app's owed edits are laid over this account's pull only.
#
#   sh tools/check-widget-fetch.sh
set -e
cd "$(dirname "$0")/.."
fail() { echo "widget fetch: $*" >&2; exit 1; }
command -v swift >/dev/null 2>&1 || fail "swift is missing"
command -v python3 >/dev/null 2>&1 || fail "python3 is missing"
TMP=$(mktemp -d "${TMPDIR:-/tmp}/widgetfetch.XXXXXX")
trap 'rm -rf "$TMP"' EXIT

python3 - "$TMP/fetch.swift" <<'PY'
import sys
src = open('apps/app/targets/appwidget/WidgetFetch.swift').read()
def block(start):
    i = src.index(start)
    depth, k = 0, src.index('{', i)
    while True:
        if src[k] == '{': depth += 1
        elif src[k] == '}':
            depth -= 1
            if depth == 0: break
        k += 1
    return src[i:k+1]
consts = '\n'.join(l.replace('private let', 'let') for l in src.splitlines()
                   if l.startswith('private let ') or l.startswith('let WIDGET_SESSION_SERVICE'))
lifted = '\n'.join([block('struct SharedSession'), block('struct ServerMeta'), block('enum PullReply'),
                    'enum WidgetFetch {\n' + block('    static func owedBelongs(') + '\n}'])
open(sys.argv[1], 'w').write('''
import CryptoKit
import Foundation
import Security
%s
%s
var bad = 0
func check(_ ok: Bool, _ why: String) { if !ok { bad += 1; print("widget fetch: " + why) } }
let J = { (s: String) in Data(s.utf8) }
let html = J("<html><body>Checking your browser</body></html>")
check(PullReply.of(status: 200, body: J(#"{"ok":true,"user":"u","tag":"t1","recs":[],"shared":null}"#)) == .records(tag: "t1"), "200 with records")
check(PullReply.of(status: 200, body: J(#"{"ok":true,"unchanged":true,"tag":"t1"}"#)) == .unchanged, "200 unchanged")
check(PullReply.of(status: 200, body: html) == .retryAfter(1_800), "a 200 page that is not a widget_pull reply backs off")
check(PullReply.of(status: 401, body: J(#"{"ok":false,"error":"bad token"}"#)) == .refused, "the Bearer refusal stops the pull")
check(PullReply.of(status: 401, body: html) == .retryAfter(1_800), "a 401 page from something in front of the server backs off")
check(PullReply.of(status: 403, body: html) == .retryAfter(1_800), "a 403 challenge backs off, never latches")
check(PullReply.of(status: 403, body: J(#"{"ok":false,"error":"csrf"}"#)) == .retryAfter(1_800), "a JSON 403 backs off, never latches")
check(PullReply.of(status: 400, body: J(#"{"ok":false,"error":"unknown action"}"#)) == .retryAfter(6 * 3_600), "a server without widget_pull: 6 h")
check(PullReply.of(status: 400, body: J(#"{"ok":false,"error":"bad json"}"#)) == .retryAfter(1_800), "another 400: 30 min")
for status in [0, 404, 429, 500, 502, 503] {
    check(PullReply.of(status: status, body: html) == .retryAfter(1_800), "status \\(status) backs off 30 min")
}

let s = SharedSession(serverUrl: "https://prod.example/api/", token: "tok", user: "u", install: "n1")
check(ServerMeta(user: "u", at: 1, tag: "t", serverUrl: "https://prod.example/api/").belongs(to: s), "same account, same server")
check(!ServerMeta(user: "u", at: 1, tag: "t", serverUrl: "https://test.example/api/").belongs(to: s), "the same name on the test server is another account")
check(!ServerMeta(user: "v", at: 1, tag: "t", serverUrl: "https://prod.example/api/").belongs(to: s), "another account")
check(!ServerMeta(user: "u", at: 1, tag: "t").belongs(to: s), "records stored before the server was recorded are pulled again")
check(s.belongs(toInstall: "n1"), "this install's item")
check(!s.belongs(toInstall: nil), "after a reinstall the App Group has no nonce: no session")
check(!s.belongs(toInstall: "n2"), "another install's nonce")
check(!SharedSession(serverUrl: "x", token: "t", user: "u").belongs(toInstall: "n1"), "an item from before the nonce")
check(WidgetFetch.owedBelongs(J(#"{"user":"u","recs":[]}"#), to: "u"), "this account's owed edits")
check(!WidgetFetch.owedBelongs(J(#"{"user":"v","recs":[]}"#), to: "u"), "another account's owed edits")
check(!WidgetFetch.owedBelongs(J("junk"), to: "u"), "unreadable owed edits")
print(bad == 0 ? "widget fetch: reply table, account and install checks hold" : "widget fetch: \\(bad) failures")
exit(bad == 0 ? 0 : 1)
''' % (consts, lifted))
PY
swift "$TMP/fetch.swift" || fail "the widget's pull mishandles a reply, or uses another account's or install's data"
