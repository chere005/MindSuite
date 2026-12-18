#!/bin/sh
# Does every App Group key that something READS have something that WRITES it,
# on the same device?
#
# The phone's home-screen widget read "watchlist.json" out of the shared App
# Group. Nothing on the phone ever wrote it. The only writer of that key was
# WatchStore.swift — which runs on the WATCH, writing the watch's own
# container on a different device entirely. So the complication had data and
# the phone widget sat on its waiting state forever, and opening the app as
# many times as you like could not change that.
#
# Nothing caught it because every piece was individually correct: the
# entitlements matched on all three targets, the group name matched, the key
# matched. What was missing was a writer, and "missing" is exactly what no
# test asserts unless it is asked to. The target's own config comment even
# said "written by WatchBridge on every store change" — a comment describing
# something nobody implemented reads exactly like something that works.
#
# Devices, because a shared App Group is NOT shared across them:
#   phone : apps/app/modules/watch-bridge, apps/app/targets/appwidget
#   watch : apps/app/targets/watch,        apps/app/targets/watchwidget
#
#   sh tools/check-appgroup.sh
set -e
cd "$(dirname "$0")/.."

python3 - <<'PY'
import re, sys, pathlib

PHONE = ['apps/app/modules/watch-bridge', 'apps/app/targets/appwidget']
WATCH = ['apps/app/targets/watch', 'apps/app/targets/watchwidget']

def swift_files(roots):
    out = []
    for r in roots:
        out += [str(p) for p in pathlib.Path(r).rglob('*.swift')]
    return out

# The key is usually a literal at the call site, or a constant defined nearby.
# Resolve single-file constants so `data(forKey: CACHE)` is not invisible.
CONST = re.compile(r'(?:let|var)\s+(\w+)\s*(?::\s*String\s*)?=\s*"([^"]+)"')
READ  = re.compile(r'\.(?:data|stringArray|string|object|array|bool|integer)\(forKey:\s*([^)]+)\)')
WRITE = re.compile(r'\.(?:set|setValue)\(\s*[^,]+,\s*for(?:Key|UndefinedKey)?:\s*([^)]+)\)')
REMOVE = re.compile(r'\.removeObject\(forKey:\s*([^)]+)\)')

def keys(files):
    reads, writes = {}, {}
    for f in files:
        src = open(f).read()
        if 'suiteName' not in src:
            continue
        consts = dict(CONST.findall(src))
        def resolve(tok):
            tok = tok.strip()
            if tok.startswith('"') and tok.endswith('"'):
                return tok[1:-1]
            return consts.get(tok)
        for m in READ.finditer(src):
            k = resolve(m.group(1))
            if k: reads.setdefault(k, []).append(f)
        for rx in (WRITE, REMOVE):
            for m in rx.finditer(src):
                k = resolve(m.group(1))
                if k: writes.setdefault(k, []).append(f)
    return reads, writes

bad = 0
for label, roots in (('phone', PHONE), ('watch', WATCH)):
    reads, writes = keys(swift_files(roots))
    print(f'--- {label} ---')
    if not reads:
        print('  (no App Group reads found — check the parser, not the code)')
        bad += 1
        continue
    for k in sorted(reads):
        w = writes.get(k)
        if w:
            print(f"  ok   '{k}' read and written on the {label}")
        else:
            print(f"  FAIL '{k}' is READ on the {label} by {', '.join(sorted(set(reads[k])))}")
            print(f"       but nothing on the {label} writes it — a shared App Group is not shared across devices")
            bad += 1

# The widget's own pull (targets/appwidget/WidgetFetch.swift) reads a KEYCHAIN item the app writes
# (modules/watch-bridge/ios/WidgetSession.swift), and sign-out must take away every file the widget stored with it.
# Neither is a UserDefaults key, so they are checked by name: the same service and access group on both sides, and the
# files and fetch keys the app clears are exactly the ones the widget writes.
print('--- widget session (phone) ---')
fetch = open('apps/app/targets/appwidget/WidgetFetch.swift').read()
sess = open('apps/app/modules/watch-bridge/ios/WidgetSession.swift').read()
fc = dict(CONST.findall(fetch))
sc = dict(CONST.findall(sess))
def same(what, a, b):
    global bad
    if a and a == b:
        print(f"  ok   {what}: '{a}' on both sides")
    else:
        print(f"  FAIL {what}: the widget reads {a!r}, the app writes {b!r}")
        bad += 1
same('keychain service', fc.get('WIDGET_SESSION_SERVICE'), sc.get('service'))
same('keychain access group', fc.get('GROUP_ID'), sc.get('group'))
written = sorted(v for k, v in fc.items() if k in ('SRV_RECS', 'SRV_META'))
cleared = sorted(re.findall(r'"(widget-srv[^"]*)"', sess))
same('stored files cleared on sign-out', ','.join(written), ','.join(cleared))
fetch_keys = sorted(fc[k] for k in ('FETCH_AT', 'FETCH_BACKOFF', 'FETCH_REJECTED') if k in fc)
cleared_keys = sorted(re.findall(r'"(widgetFetch\w+)"', sess))
same('fetch state cleared on sign-out', ','.join(fetch_keys), ','.join(cleared_keys))
same('install nonce', fc.get('SESSION_INSTALL'), sc.get('installKey'))
same("the app's owed edits", fc.get('OWED'), sc.get('owedKey'))
# Every share() lifts the widget's back-off and refusal BEFORE it can return early for an unchanged session: a 403
# challenge or a pre-widget_pull server once latched the widget off until sign-out, because an unchanged share wrote
# nothing (review 2026-12-18).
body = sess[sess.index('static func share('):]
body = body[:body.index('\n  }\n')]
first_return = body.find('return')
lifts = [body.find('removeObject(forKey: %s)' % k) for k in ('fetchBackoff', 'fetchRejected')]
if first_return > 0 and all(0 <= i < first_return for i in lifts):
    print('  ok   share() lifts the back-off and the refusal before any return')
else:
    print('  FAIL share() must remove fetchBackoff and fetchRejected before its first return')
    bad += 1
# clear() takes the owed edits too: they are this account's.
clear = sess[sess.index('static func clear('):]
if 'owedKey' in clear[:clear.index('\n  }\n')]:
    print("  ok   sign-out clears the app's owed edits")
else:
    print("  FAIL clear() leaves the owed edits behind")
    bad += 1

print()
print('app group: every key that is read has a writer on its own device' if bad == 0
      else f'app group: {bad} key(s) with no writer')
sys.exit(0 if bad == 0 else 1)
PY
