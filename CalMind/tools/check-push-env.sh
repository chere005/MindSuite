#!/bin/sh
# Which APNs does the server wake this phone through? WatchBridgeModule.swift's apsEnvironment reads the
# aps-environment entitlement out of the app's embedded provisioning profile (a CMS envelope around a plain XML
# plist): "development" is the sandbox APNs, anything else production. A wrong answer is a push the phone never gets
# and no error anywhere, so the real function is lifted and run against profile-shaped bytes.
#
# The entitlement itself is ON by default (apps/app/app.config.js adds aps-environment=development). app.json declares
# none, so CALMIND_APNS=0 still builds with a profile that lacks Push Notifications; that app's APNs registration fails
# quietly (no token, no wake-up push; the widget and watch follow at iOS's refresh pace). Checked first, on the real
# config files.
#
#   sh tools/check-push-env.sh
set -e
cd "$(dirname "$0")/.."
TMP=$(mktemp -d "${TMPDIR:-/tmp}/pushenv.XXXXXX")
trap 'rm -rf "$TMP"' EXIT

node - <<'JS'
const fs = require('fs'), path = require('path');
const base = JSON.parse(fs.readFileSync('apps/app/app.json', 'utf8')).expo;
const make = require(path.resolve('apps/app/app.config.js'));
const run = (env) => {
  const keep = { APPLE_TEAM_ID: process.env.APPLE_TEAM_ID, CALMIND_APNS: process.env.CALMIND_APNS };
  delete process.env.APPLE_TEAM_ID; delete process.env.CALMIND_APNS;
  Object.assign(process.env, env);
  try { return make({ config: JSON.parse(JSON.stringify(base)) }); }
  finally { for (const [k, v] of Object.entries(keep)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
};
let bad = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok ' : 'BAD'} ${what}`); if (!ok) bad++; };
const aps = (c) => c.ios?.entitlements?.['aps-environment'];
const group = (c) => JSON.stringify(c.ios?.entitlements?.['com.apple.security.application-groups']) === '["group.com.seancheren.calmind"]';
check(aps(base) === undefined, 'app.json declares no aps-environment (CALMIND_APNS=0 must be able to leave it out)');
check(aps(run({})) === 'development' && group(run({})), 'default build: aps-environment development, the App Group kept');
check(aps(run({ CALMIND_APNS: '1' })) === 'development', 'CALMIND_APNS=1: the same');
const on = run({ APPLE_TEAM_ID: 'TEAMID0000' });
check(aps(on) === 'development' && group(on) && on.ios.appleTeamId === 'TEAMID0000', 'with a team: push beside the App Group and the team');
const off = run({ CALMIND_APNS: '0', APPLE_TEAM_ID: 'TEAMID0000' });
check(aps(off) === undefined && group(off) && off.ios.appleTeamId === 'TEAMID0000', 'CALMIND_APNS=0: no push entitlement, the App Group and the team kept');
check(base.ios?.infoPlist?.UIBackgroundModes?.includes('remote-notification'), 'remote-notification stays a background mode (harmless without the entitlement)');
process.exit(bad ? 1 : 0);
JS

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
