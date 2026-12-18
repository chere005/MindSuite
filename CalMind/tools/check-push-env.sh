#!/bin/sh
# Which APNs does the server wake this phone through? WatchBridgeModule.swift's apsEnvironment reads the
# aps-environment entitlement out of the app's embedded provisioning profile (a CMS envelope around a plain XML
# plist): "development" is the sandbox APNs, anything else production. A wrong answer is a push the phone never gets
# and no error anywhere, so the real function is lifted and run against profile-shaped bytes.
#
#   sh tools/check-push-env.sh
set -e
cd "$(dirname "$0")/.."
TMP=$(mktemp -d "${TMPDIR:-/tmp}/pushenv.XXXXXX")
trap 'rm -rf "$TMP"' EXIT

python3 - "$TMP/main.swift" <<'PY'
import sys
src = open('apps/app/modules/watch-bridge/ios/WatchBridgeModule.swift').read()
i = src.index('func apsEnvironment(profile: Data)')
depth, k = 0, src.index('{', i)
while True:
    if src[k] == '{': depth += 1
    elif src[k] == '}':
        depth -= 1
        if depth == 0: break
    k += 1
fn = src[i:k+1]
test = r'''
import Foundation
''' + fn + r'''
func profile(_ ents: String) -> Data {
  // Binary CMS bytes on both sides of the plist, as in a real .mobileprovision.
  var d = Data([0x30, 0x82, 0x3c, 0x3f, 0x00, 0xff])
  d.append(Data("""
  <?xml version="1.0" encoding="UTF-8"?>
  <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
  <plist version="1.0"><dict><key>Name</key><string>CalMind</string><key>Entitlements</key><dict>\(ents)</dict></dict></plist>
  """.utf8))
  d.append(Data([0x00, 0xa0, 0x82, 0x01]))
  return d
}
var bad = 0
func check(_ got: String?, _ want: String?, _ what: String) {
  if got == want { print("  ok  \(what)") } else { print("  BAD \(what): got \(got ?? "nil"), want \(want ?? "nil")"); bad += 1 }
}
check(apsEnvironment(profile: profile("<key>aps-environment</key><string>development</string>")), "development", "a development profile")
check(apsEnvironment(profile: profile("<key>aps-environment</key><string>production</string><key>x</key><true/>")), "production", "a distribution profile")
check(apsEnvironment(profile: profile("<key>com.apple.security.application-groups</key><array/>")), nil, "a profile without push")
check(apsEnvironment(profile: Data()), nil, "no profile")
check(apsEnvironment(profile: Data("<?xml garbage".utf8)), nil, "a truncated one")
exit(bad == 0 ? 0 : 1)
'''
open(sys.argv[1], 'w').write(test)
PY
swiftc -O -o "$TMP/check" "$TMP/main.swift" 2>"$TMP/err" || { cat "$TMP/err" >&2; exit 1; }
"$TMP/check"
