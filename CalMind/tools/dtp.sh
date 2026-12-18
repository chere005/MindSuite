#!/bin/sh
# dtp — deploy, tag, push. The release gesture for CalMind.
# tdtp — the same lane with the full suites: tools/tdtp.sh, which calls this
# with --full. (the owner's shorthand, 2026-08-22: dtp = deploy, tag, push; tdtp =
# test, deploy, tag, push. The lanes themselves are TODO.md §4's, unchanged —
# this script just makes them one gesture instead of three.)
#
# What a run does, in order:
#   0. git pull --autostash (two sessions share this repo), then refuse a
#      tree with uncommitted TRACKED changes — the tag must name what shipped
#   1. bump the MINOR version (x.y.0 → x.(y+1).0) in apps/app/app.json, the
#      one version file (the package-lock follows via sync-lock-versions.mjs),
#      and commit the bump. UNLESS the current version is still untagged: a
#      previous run bumped and then failed before tagging, and that version is
#      reused rather than skipped past. ios.buildNumber is NOT touched — it
#      moves by hand per device build; the web deploy is what this lane ships,
#      and web first, always.
#   2. deploy: ./server/deploy.sh prod test --yes-prod [--quick]
#      · dtp is the quick lane (seconds-cost gates plus the spot test —
#        the owner: "even if it means some things could occasionally break")
#      · tdtp is the full lane: every suite, gestures and WebKit included
#      Both ship prod AND test off one run of the gates ("dtp should be
#      prod now generally" — 2026-08-21). A failed deploy stops everything:
#      nothing is tagged, nothing is pushed, never tag around a failure.
#   3. tag CalMind/X.Y.0 (namespaced, no v) (annotated);  4. git push of main and the app tag
#   5. ../tools/mindsuite-release.mjs record: MindSuite's next minor names the tag
#   6. the device and desktop builds — iOS on the phone (the watch companion
#      rides along), Android on an emulator, the CalMind desktop app for macOS
#      (published and installed) and the dispatched Windows/Linux workflow —
#      AFTER the push and reported rather
#      than fatal, because the release has already happened and an unplugged
#      phone must not read as a failed one. One at a time, never in
#      parallel: two heavy build/device processes at once has caused real
#      failures on this machine twice.
#
# THE DESKTOP APP is CalMind's own (apps/desktop, an Electron app around the web
# export, feed CalMindDesktop-updates; the Tauri shell and its CalMind-updates
# feed stay retired). --mac builds, notarizes, publishes and installs it here;
# --windows/--linux dispatch calmind-desktop-release.yml (one run builds both).
# Its version is app.json's: the bump below moves apps/desktop/package.json and
# its lock with it. MindSuite Desktop only shows the installed, pinned copy
# (../Desktop/runtime-pins.json, moved by MindSuite Desktop's own release).
#
# THIS REPO SHIPS ITSELF. The device builds were CoreMind's alone
# (bin/build-platforms.sh CalMind) until 2026-08-23. The owner, 2026-08-23:
# "all apps should have a deploy on their own mechanism inside their repo" — so
# tools/build-platforms.sh is this repo's, this lane runs it, and the suite lane
# (tools/suite/dtp.sh) orchestrates ACROSS apps by calling each app's own lane.
#
# WHICH PLATFORMS: naming one selects only it. Naming none means iOS, Android,
# the Mac desktop app and the Windows/Linux dispatch for tdtp and NONE for dtp. `--web` is how you say "the release and no
# platform builds" explicitly.
#
# DTP IS THE FAST LANE, TDTP THE THOROUGH ONE (the owner, 2026-11-02: "dtp needs to
# be significantly faster … make sure tdtp is thorough"). dtp: the quick gates and
# no platform builds unless named. tdtp: test:dev plus the contract/watch/widget/
# deploy-guard/simfresh checks the deploy never ran, the full gates, and iOS and
# Android.
set -e
cd "$(dirname "$0")/.."

FULL=0; PICKED=0; WANT_IOS=0; WANT_ANDROID=0; WANT_MAC=0; WANT_CI_DESKTOP=0; MAJOR=0
for a in "$@"; do
  case "$a" in
    --full)    FULL=1 ;;
    --major)   MAJOR=1 ;;   # the next MAJOR (x+1.0.0) instead of the minor: a suite-wide major (MindSuite 1.0.0)
    --mac)     WANT_MAC=1;     PICKED=1 ;;
    --windows|--linux) WANT_CI_DESKTOP=1; PICKED=1 ;;
    --ios)     WANT_IOS=1;     PICKED=1 ;;
    --android) WANT_ANDROID=1; PICKED=1 ;;
    # The release on its own. Not the same as naming no flag at all, which
    # means every platform — this is the way to say none.
    --web)     PICKED=1 ;;
    *) echo "unknown flag: $a" >&2; exit 1 ;;
  esac
done
# --full is not a platform: `tdtp` with no other flag means iOS, Android and the
# desktop app everywhere, `dtp` with no other flag means the web release alone.
[ "$PICKED" = 1 ] || [ "$FULL" = 0 ] || { WANT_IOS=1; WANT_ANDROID=1; WANT_MAC=1; WANT_CI_DESKTOP=1; }

# ---------------------------------------------------------------- the branch
# The push below names main explicitly, so a lane run from any other branch
# would deploy and tag a tree it then does not push — while printing
# "pushed" and exiting 0.
BRANCH=$(git rev-parse --abbrev-ref HEAD)
if [ "$BRANCH" != "main" ]; then
  echo "refusing: this lane ships main, and HEAD is on '$BRANCH'" >&2
  exit 1
fi

# ------------------------------------------------------------ the drift gate
# This repo carries byte-identical copies of the shared files listed in
# ../tools/shared-files.json, and a release that ships drifted copies
# publishes bytes their origin does not have — silently, since nothing else
# in this lane reads the manifest. Auto-rewriting source mid-release is not
# allowed (`check-shared.mjs --fix` is a deliberate act that refuses on a
# dirty tree, and a lane that edits the tree it is about to tag cannot be
# trusted about what shipped), so the gate makes the dependency LOUD
# instead: any drifted, missing or unreadable member, a broken manifest, or a
# check that compared nothing refuses the release with the fix spelled out.
# The checker is tracked in this repo, so it FAILS CLOSED: a missing tool, a
# missing node or any non-zero exit refuses, and nothing is warned past.
SHARED_CHECK=../tools/check-shared.mjs
if [ ! -f "$SHARED_CHECK" ]; then
  echo "refusing: $SHARED_CHECK is missing — the shared-files gate could not run, nothing has shipped." >&2
  exit 1
fi
if ! node "$SHARED_CHECK" --app CalMind; then
  echo "" >&2
  echo "refusing: the shared files have drifted or could not be checked (the lines above) — nothing has shipped." >&2
  echo "  For a drifted group, land the copy-down first, commit it, then re-run:" >&2
  echo "    node ../tools/check-shared.mjs --fix <group>" >&2
  exit 1
fi

trap 'trap - INT; kill -s INT $$; exit 130' INT
trap 'trap - TERM; kill -s TERM $$; exit 143' TERM

# ------------------------------------------------------- the tree, then a pull
# The dirty check runs FIRST and again AFTER the pull. `git pull --autostash`
# exits 0 even when the autostash pop CONFLICTS — proven, not assumed — so a
# pull that goes first can leave conflict markers in the tree with set -e none
# the wiser, and the lane would deploy them.
refuse_dirty() {
  if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    echo "refusing: $1" >&2
    git status --porcelain --untracked-files=no | sed 's/^/  /' >&2
    exit 1
  fi
}
refuse_dirty "uncommitted tracked changes — commit your work first, so the tag names exactly what shipped"

if git remote get-url origin >/dev/null 2>&1; then
  git pull --autostash --quiet
  refuse_dirty "the pull left the tree dirty — a conflicted autostash pop exits 0, so this is the check that catches it"
fi

# CARRY-OVER GATE before the version bump is committed (server/deploy.sh runs
# it again on the tree it ships). Unconditional: no flag skips it.
echo "==> carry-over gate"
sh tools/carryover-gate.sh --core || { echo "carry-over gate failed — nothing shipped" >&2; exit 1; }

if [ "$FULL" = 1 ]; then
  echo "==> tdtp: the between-runs suite first (the deploy runs the browser gates itself)"
  sh tools/test-dev.sh || { echo "test:dev failed — nothing shipped" >&2; exit 1; }
  # The checks nothing else in the lane ran. test:widget sat red for six weeks
  # (2ade327 changed the feed, the check still expected the old one) because no
  # lane called it.
  for S in test:contract test:watch test:widget test:deploy test:simfresh; do
    echo "==> tdtp: $S"
    npm run -s "$S" || { echo "$S failed — nothing shipped" >&2; exit 1; }
  done
fi

# ------------------------------------------------------------------ the version
CUR=$(node -p "require('./apps/app/app.json').expo.version")
# x.y.z, three digit parts, nothing else. The glob this replaces claimed to
# reject anything else and accepted '', '1', '1.2' and '1.2.3.4' — and an
# EMPTY version flowed on into `git rev-parse refs/tags/v` and a tag named `v`.
printf '%s\n' "$CUR" | grep -qE '^[0-9]+\.[0-9]+\.[0-9]+$' \
  || { echo "app.json version '$CUR' is not x.y.z" >&2; exit 1; }

if git show-ref --verify --quiet "refs/tags/CalMind/$CUR" ||
   git show-ref --verify --quiet "refs/tags/CalMind/legacy-origin/$CUR" ||
   git show-ref --verify --quiet "refs/tags/CalMind/legacy/$CUR"; then
  if [ "$MAJOR" = 1 ]; then NEW=$(echo "$CUR" | awk -F. '{printf "%d.0.0", $1+1}')
  else NEW=$(echo "$CUR" | awk -F. '{printf "%d.%d.0", $1, $2+1}'); fi
  echo "==> version: $CUR (tagged) -> $NEW"
else
  NEW="$CUR"
  echo "==> version: $CUR is still untagged from an earlier run — reusing it"
fi

# A leftover $NEW would make `git tag -a` fail AFTER the deploy has already
# shipped. Checked HERE, while nothing has been touched yet.
TAG="CalMind/$NEW"
if git show-ref --verify --quiet "refs/tags/$TAG" ||
   git show-ref --verify --quiet "refs/tags/CalMind/legacy-origin/$NEW" ||
   git show-ref --verify --quiet "refs/tags/CalMind/legacy/$NEW"; then
  echo "refusing: the tag $NEW already exists — nothing has shipped yet." >&2
  echo "  It is the residue of an interrupted lane: look at it, then delete it" >&2
  echo "  or move the version on." >&2
  exit 1
fi

# Each substitution is VERIFIED — a sed that matches nothing reports success
# (AcctMind's hard-learned lesson, and tools/check-version.mjs is its scar).
if [ "$NEW" != "$CUR" ]; then
  perl -i -pe "s|\"version\": \"\Q$CUR\E\"|\"version\": \"$NEW\"|" apps/app/app.json
fi
grep -q "\"version\": \"$NEW\"" apps/app/app.json || { echo "guard: apps/app/app.json does not carry $NEW" >&2; exit 1; }
# The desktop app ships app.json's version: its package.json and its own lock
# (apps/desktop is not a workspace) follow, top-level and packages[""] only.
node -e '
  const fs = require("fs"), v = process.argv[1];
  const pkg = "apps/desktop/package.json", lock = "apps/desktop/package-lock.json";
  const p = JSON.parse(fs.readFileSync(pkg, "utf8")); p.version = v;
  fs.writeFileSync(pkg, JSON.stringify(p, null, 2) + "\n");
  const l = JSON.parse(fs.readFileSync(lock, "utf8")); l.version = v; l.packages[""].version = v;
  fs.writeFileSync(lock, JSON.stringify(l, null, 2) + "\n");
' "$NEW"
[ "$(node -p "require('./apps/desktop/package.json').version")" = "$NEW" ] || { echo "guard: apps/desktop/package.json does not carry $NEW" >&2; exit 1; }
DESKDIFF=$(git diff --numstat -- apps/desktop/package.json apps/desktop/package-lock.json | awk '{n += $1 + $2} END {print n + 0}')
[ "$DESKDIFF" -le 6 ] || { echo "guard: the desktop version bump changed $DESKDIFF lines" >&2; git checkout -- apps/desktop/package.json apps/desktop/package-lock.json; exit 1; }

# The lock mirrors these version numbers, and npm rewrites it on the next
# install if they disagree — which lands as "uncommitted tracked changes" in
# the NEXT lane, about a file nobody edited. The diff is bounded here because
# a script that rewrites a 300KB lock deserves a check that it changed only
# what it said it would.
echo "==> package-lock.json"
node tools/sync-lock-versions.mjs
LOCKDIFF=$(git diff --numstat -- package-lock.json | awk '{print $1 + $2}')
if [ -n "$LOCKDIFF" ] && [ "$LOCKDIFF" -gt 30 ]; then
  echo "guard: the lock sync changed $LOCKDIFF lines — that is more than version fields" >&2
  git checkout -- package-lock.json
  exit 1
fi

if ! git diff --quiet -- apps/app/app.json package-lock.json apps/desktop/package.json apps/desktop/package-lock.json; then
  git commit -q -m "CalMind $NEW" --only -- apps/app/app.json package-lock.json apps/desktop/package.json apps/desktop/package-lock.json
  echo "==> committed the bump"
fi

# ------------------------------------------------------------------- the deploy
if [ "$FULL" = 1 ]; then
  ./server/deploy.sh prod test --yes-prod
else
  ./server/deploy.sh prod test --yes-prod --quick
fi

# ------------------------------------------------------------------ tag, push
git tag -a "$TAG" -m "CalMind $NEW"
# Push only this app's tag. --atomic keeps it from landing if origin/main
# moved under a long deploy and rejects our update.
#
# And if it is neither, the local tag comes straight back off. The version is
# then still untagged, so a re-run REUSES it — which is right, because the
# deploy above already shipped exactly these bytes under that number.
if ! git push --atomic origin main "refs/tags/$TAG"; then
  git tag -d "$TAG" >/dev/null
  echo "" >&2
  echo "THE DEPLOY SHIPPED, but the push was rejected — so nothing was tagged." >&2
  echo "  main has moved on the remote. Pull, then re-run: the lane reuses ${NEW}." >&2
  exit 1
fi
echo "==> pushed, tagged $NEW"

# ------------------------------------------------------------ MindSuite's minor
# Every app release moves MindSuite to its next minor, with a note naming this
# tag (../tools/mindsuite-release.mjs). Not fatal: the app is live and tagged,
# so a missed record is reported with the command that makes it, and the lane
# ends non-zero for it below.
SUITE_FAILED=""
if ! node "${MINDSUITE_RELEASE_TOOL:-../tools/mindsuite-release.mjs}" record CalMind "$TAG"; then
  SUITE_FAILED="MindSuite does not name $TAG yet; from the suite root: node tools/mindsuite-release.mjs record CalMind $TAG"
  echo "" >&2
  echo "$NEW IS LIVE AND TAGGED, BUT $SUITE_FAILED" >&2
fi

# ------------------------------------------------------------- the device builds
# After the push, and NOT fatal. The release is done by here — the web is
# live, the tag is on the remote — so a phone that is not plugged in is a
# thing to be told about, not a failed release to unpick. The iOS install
# carries the watch companion onto a paired Apple Watch when one is
# reachable.
#
# One at a time, never in parallel: two heavy build/device processes at once
# has caused real failures on this machine twice.
DEVICE_FAILED=""
if [ "$WANT_IOS" = 1 ]; then
  sh tools/build-platforms.sh --ios || DEVICE_FAILED="$DEVICE_FAILED --ios"
fi
if [ "$WANT_ANDROID" = 1 ]; then
  sh tools/build-platforms.sh --android || DEVICE_FAILED="$DEVICE_FAILED --android"
fi
if [ "$WANT_MAC" = 1 ]; then
  sh tools/build-platforms.sh --mac || DEVICE_FAILED="$DEVICE_FAILED --mac"
fi
if [ "$WANT_CI_DESKTOP" = 1 ]; then
  sh tools/build-platforms.sh --windows || DEVICE_FAILED="$DEVICE_FAILED --windows"
fi
if [ -n "$DEVICE_FAILED" ]; then
  echo "" >&2
  echo "$NEW IS LIVE AND TAGGED. These device builds did not finish:$DEVICE_FAILED" >&2
  echo "  Re-run just those, once the device is ready:" >&2
  echo "    sh tools/build-platforms.sh$DEVICE_FAILED" >&2
fi

# A device build or MindSuite record that failed after the push still makes the lane exit non-zero.
if [ -n "$DEVICE_FAILED" ] || [ -n "$SUITE_FAILED" ]; then
  echo "==> $NEW is live and tagged; the lane ends non-zero for the device/MindSuite work reported above"
  exit 1
fi

echo "==> dtp done: $NEW is live on prod and test"
