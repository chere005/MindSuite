#!/bin/sh
# dtp — deploy, tag, push. The release gesture for AcctMind.
# tdtp — the same lane with the full test run in front: tools/tdtp.sh, which
# calls this with --full. (the owner's shorthand, 2026-08-22: dtp = deploy, tag,
# push; tdtp = test, deploy, tag, push. This supersedes the earlier
# one-lane write-down in AGENTS.md's Shorthand — see that entry.)
#
# What a run does, in order:
#   0. refuse a tree with uncommitted TRACKED changes — the tag must name
#      exactly what shipped — and refuse shared-file DRIFT (the gate below)
#   1. (--full only) `npm test` — typecheck, core, peer, version, server,
#      deploy guards, and the full gesture run, before anything is touched
#   2. bump the MINOR version (x.y.0 → x.(y+1).0) in the three files
#      tools/check-version.mjs holds together, restart ios.buildNumber at 1
#      (its own rule: the build number restarts with the version), PROVE it
#      with check-version.mjs, and commit the bump. UNLESS the current
#      version is still untagged — a previous run failed before tagging — in
#      which case that version is reused rather than skipped past.
#   3. deploy: ./deploy.sh --quick for dtp, ./deploy.sh (full) for tdtp.
#      Both write the sandbox and then production, running their own gates —
#      tdtp's without a second full gesture run when its export is the one
#      step 1 just passed, byte for byte (see "the gesture verdict" below).
#      A failed deploy stops everything — never tag around one.
#   4. tag AcctMind/x.y.0 (annotated, namespaced, no v)
#   5. git push of main and the app tag
#   6. ../tools/mindsuite-release.mjs record: MindSuite's next minor names the tag
#   7. the device builds — iOS on the phone, Android on an emulator — AFTER
#      the push and reported rather than fatal, because the release has
#      already happened and an unplugged phone must not read as a failed one
#
# NO DESKTOP HERE. AcctMind's desktop app is MindSuite Desktop (../Desktop),
# which hosts this app's web build and ships from its own release lane; the
# standalone Tauri shell, its Release workflow and its update feed are gone.
#
# THIS REPO SHIPS ITSELF: the device builds are tools/build-platforms.sh,
# HERE, and this lane runs it (the owner: "all apps should have a deploy on
# their own mechanism inside their repo").
#
# WHICH PLATFORMS: --ios and --android; naming one selects only it. Naming none
# means both for tdtp and neither for dtp. `--web` is how you say "the release
# and no platform builds". --mac, --windows and --linux are refused.
set -e
cd "$(dirname "$0")/.."

FULL=0; PICKED=0; WANT_IOS=0; WANT_ANDROID=0; MAJOR=0
for a in "$@"; do
  case "$a" in
    --full)    FULL=1 ;;
    --major)   MAJOR=1 ;;   # the next MAJOR (x+1.0.0) instead of the minor: a suite-wide major (MindSuite 1.0.0)
    --mac|--windows|--linux)
      echo "$a is gone: AcctMind's desktop app is MindSuite Desktop now (../Desktop, its own release lane)" >&2; exit 1 ;;
    --ios)     WANT_IOS=1;     PICKED=1 ;;
    --android) WANT_ANDROID=1; PICKED=1 ;;
    # The release on its own. Not the same as naming no flag at all, which
    # means every platform for tdtp — this is the way to say none.
    --web)     PICKED=1 ;;
    *) echo "unknown flag: $a" >&2; exit 1 ;;
  esac
done
# --full is not a platform: `tdtp` with no other flag means iOS and Android, `dtp`
# with no other flag means the web release alone (the owner, 2026-11-02: "dtp needs
# to be significantly faster … make sure tdtp is thorough"). Name a platform
# to build it in a dtp.
[ "$PICKED" = 1 ] || [ "$FULL" = 0 ] || { WANT_IOS=1; WANT_ANDROID=1; }

# ---------------------------------------------------------------- the branch
# The push below names main explicitly, so a lane run from any other branch
# would deploy and tag a tree it then does not push — while printing
# "pushed" and exiting 0.
BRANCH=$(git rev-parse --abbrev-ref HEAD)
if [ "$BRANCH" != "main" ]; then
  echo "refusing: this lane ships main, and HEAD is on '$BRANCH'" >&2
  exit 1
fi
# ----------------------------------------------------------- the shared-files gate
# Refuse to release a tree whose shared files have drifted from their origin
# (tools/shared-files.json, one group per file). The gate REFUSES rather than
# repairs: auto-rewriting source mid-release would ship bytes nobody reviewed,
# so the dependency is made loud instead, with the one command that fixes it.
# Only byte-identical groups are listed there; forks are not, so they never
# fail it. It FAILS CLOSED: the checker is in this same repository, so a
# missing checker is a broken checkout, not a reason to skip the gate, and a
# checker that errors, finds a bad manifest or compares nothing exits non-zero.
SHARED_CHECK="../tools/check-shared.mjs"
if [ ! -f "$SHARED_CHECK" ]; then
  echo "refusing: $SHARED_CHECK is missing, so the shared-files gate cannot run." >&2
  echo "  Nothing has shipped. Restore it from the suite checkout, then re-run." >&2
  exit 1
fi
if ! node "$SHARED_CHECK" --app AcctMind; then
  echo "" >&2
  echo "refusing: shared files have drifted from their origin, or the check could not run (lines above)." >&2
  echo "  Nothing has shipped. Bring the copies back in step, then re-run:" >&2
  echo "    node ../tools/check-shared.mjs --fix <group>   (the id in the FAIL line)" >&2
  exit 1
fi

# ------------------------------------------------ MindSuite Desktop keeps up
# MindSuite Desktop carries this app's web build, the one copy in the suite
# (../tools/check-hosted.mjs). A new AcctMind waits until the last one is in
# a released MindSuite, so the two are never more than this release apart.
node ../tools/check-hosted.mjs --published || {
  echo "refusing: MindSuite Desktop has not caught up with the last AcctMind. Nothing has shipped." >&2
  exit 1
}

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

# THE GESTURE VERDICT, CARRIED TO THE DEPLOY. tdtp's npm test runs the full
# gesture suite on a fresh export, and deploy.sh's full gate used to run all
# of it again on ITS fresh export — the same bytes, since the bump below
# moves nothing in the web bundle: about two minutes spent sampling one thing
# twice. So the verdict is keyed by tools/dist-key.mjs (the export's bytes,
# the suite's own files, the Playwright and node that ran it, the settings it
# reads), and deploy.sh skips its repeat only when its own export keys the
# same. Any difference — a mid-lane source edit, a version string that one
# day lands in the bundle, an edited spec — and the suite runs again.
#
# ONLY THIS LANE'S VERDICT. The key lives in the environment, never on disk,
# prefixed with this shell's pid, which deploy.sh compares against its own
# parent's: an export left in a terminal, or a value inherited from whoever
# started this lane, cannot stand in for a run that happened here — and the
# unset below makes sure nothing inherited is even looked at.
#
# AND ONLY THE BYTES IT RAN ON. The key can only be taken after npm test,
# so an export or a spec edited while the suite ran would otherwise be keyed
# as passed. Every process of the run writes the key it STARTS on into a
# receipt (e2e/freshness.ts, only when ACCTMIND_GESTURES_SEEN names one), and
# the verdict is carried only if every line equals the key at the end.
#
# AND ONLY WHEN THE SUITE SERVED ITSELF. playwright.config.ts REUSES whatever
# already answers on its port (reuseExistingServer outside CI), so a server
# left up there — another checkout's e2e/serve.mjs, say — would have been
# what the suite drove, and its verdict is about that server's bytes, not
# these. The port must refuse a connection before npm test and again after
# it, or nothing is carried and deploy.sh runs the whole suite, as it always
# did. Read from the config, so the two cannot drift apart.
unset ACCTMIND_GESTURES_GREEN
e2e_port_free() {
  _port=$(sed -n 's/^const PORT = \([0-9][0-9]*\);.*/\1/p' playwright.config.ts)
  [ -n "$_port" ] || return 1
  node -e "require('net').connect($_port, '127.0.0.1').on('connect', () => process.exit(1)).on('error', (e) => process.exit(e.code === 'ECONNREFUSED' ? 0 : 1)).setTimeout(3000, () => process.exit(1))"
}

if [ "$FULL" = 1 ]; then
  echo "==> tdtp: the full run, before anything is touched"
  E2E_FREE=0
  if e2e_port_free; then E2E_FREE=1; fi
  # The receipt: every process of the gesture run writes the key it STARTED
  # on (e2e/freshness.ts), because the key below can only be taken after.
  SEEN=$(mktemp "${TMPDIR:-/tmp}/acctmind-gestures-seen.XXXXXX" 2>/dev/null) || SEEN=""
  ACCTMIND_GESTURES_SEEN="$SEEN" npm test || { [ -z "$SEEN" ] || rm -f "$SEEN"; echo "the full run failed — nothing shipped" >&2; exit 1; }
  CARRY=""
  if [ "$E2E_FREE" != 1 ] || ! e2e_port_free; then
    CARRY="something else answered on the suite's port, so the suite may have driven that"
  elif ! GESTURES_KEY=$(node tools/dist-key.mjs apps/app/dist); then
    CARRY="the export could not be keyed"
  elif [ -z "$SEEN" ] || [ "$(sort -u "$SEEN" 2>/dev/null)" != "$GESTURES_KEY" ]; then
    CARRY="the run's receipt does not show it starting on these bytes (an export or a spec changed while it ran, or no receipt was written)"
  fi
  [ -z "$SEEN" ] || rm -f "$SEEN"
  if [ -z "$CARRY" ]; then
    ACCTMIND_GESTURES_GREEN="$$:$GESTURES_KEY"
    export ACCTMIND_GESTURES_GREEN
    echo "==> gestures passed on export key $(printf '%.12s' "$GESTURES_KEY"); deploy.sh repeats them only if its own export keys differently"
  else
    echo "==> the gesture verdict is NOT carried to the deploy: $CARRY — deploy.sh runs the full suite"
  fi
fi

# ------------------------------------------------------------------ the version
CUR=$(node -p "require('./package.json').version")
# x.y.z, three digit parts, nothing else. The glob this replaces claimed to
# reject anything else and accepted '', '1', '1.2' and '1.2.3.4' — and an
# EMPTY version flowed on into `git rev-parse refs/tags/v` and a tag named `v`.
printf '%s\n' "$CUR" | grep -qE '^[0-9]+\.[0-9]+\.[0-9]+$' \
  || { echo "package.json version '$CUR' is not x.y.z" >&2; exit 1; }

if git show-ref --verify --quiet "refs/tags/AcctMind/$CUR" ||
   git show-ref --verify --quiet "refs/tags/AcctMind/legacy-origin/$CUR" ||
   git show-ref --verify --quiet "refs/tags/AcctMind/legacy/$CUR"; then
  if [ "$MAJOR" = 1 ]; then NEW=$(echo "$CUR" | awk -F. '{printf "%d.0.0", $1+1}')
  else NEW=$(echo "$CUR" | awk -F. '{printf "%d.%d.0", $1, $2+1}'); fi
  echo "==> version: $CUR (tagged) -> $NEW, build number restarts at 1"
else
  NEW="$CUR"
  echo "==> version: $CUR is still untagged from an earlier run — reusing it"
fi

# A leftover $NEW would make `git tag -a` fail AFTER the deploy has already
# shipped. Checked HERE, while nothing has been touched yet.
TAG="AcctMind/$NEW"
if git show-ref --verify --quiet "refs/tags/$TAG" ||
   git show-ref --verify --quiet "refs/tags/AcctMind/legacy-origin/$NEW" ||
   git show-ref --verify --quiet "refs/tags/AcctMind/legacy/$NEW"; then
  echo "refusing: the tag $NEW already exists — nothing has shipped yet." >&2
  echo "  It is the residue of an interrupted lane: look at it, then delete it" >&2
  echo "  or move the version on." >&2
  exit 1
fi

# Each substitution is VERIFIED — by check-version.mjs, which exists because
# a sed that matched nothing once shipped a build number nothing had set.
if [ "$NEW" != "$CUR" ]; then
  for F in package.json apps/app/package.json; do
    perl -i -pe "s|\"version\": \"\Q$CUR\E\"|\"version\": \"$NEW\"|" "$F"
  done
  perl -i -pe "s|version: '\Q$CUR\E'|version: '$NEW'|" apps/app/app.config.js
  BUILD=$(node -p "require('./apps/app/app.config.js').expo.ios.buildNumber")
  if [ "$BUILD" != "1" ]; then
    perl -i -pe "s|buildNumber: '\Q$BUILD\E'|buildNumber: '1'|" apps/app/app.config.js
  fi
  # PROVEN, not assumed. check-version.mjs asserts the build number EXISTS and
  # (when ios/ is present) matches the plist — never that the restart landed.
  # So this one substitution was the only one in the lane nothing checked,
  # which is precisely the sed-that-matched-nothing class this repo banned
  # after it shipped a build number nothing had set.
  grep -q "buildNumber: '1'" apps/app/app.config.js \
    || { echo "guard: app.config.js does not carry buildNumber '1' after the restart" >&2; exit 1; }
fi

echo "==> proving the bump (check-version.mjs --sources-only)"
# --sources-only: apps/app/ios is prebuild OUTPUT and is stale by definition
# the moment the version moves, so the full check can only fail here. The full
# one still runs in `npm test` — and in tdtp, which runs npm test first.
node tools/check-version.mjs --sources-only \
  || { echo "the bump left the versions disagreeing — fix before shipping" >&2; exit 1; }
if [ -d apps/app/ios ]; then
  echo "    note: apps/app/ios now carries the OLD version — the device step"
  echo "          (tools/build-platforms.sh) detects that and prebuilds fresh."
fi
[ "$(node -p "require('./package.json').version")" = "$NEW" ] \
  || { echo "guard: package.json does not carry $NEW" >&2; exit 1; }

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

if ! git diff --quiet -- package.json apps/app/package.json apps/app/app.config.js package-lock.json; then
  git commit -q -m "AcctMind $NEW" --only -- package.json apps/app/package.json apps/app/app.config.js package-lock.json
  echo "==> committed the bump"
fi

# ------------------------------------------------------------------- the deploy
if [ "$FULL" = 1 ]; then
  ./deploy.sh
else
  ./deploy.sh --quick
fi

# ------------------------------------------------------------------ tag, push
git tag -a "$TAG" -m "AcctMind $NEW"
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
if ! node "${MINDSUITE_RELEASE_TOOL:-../tools/mindsuite-release.mjs}" record AcctMind "$TAG"; then
  SUITE_FAILED="MindSuite does not name $TAG yet; from the suite root: node tools/mindsuite-release.mjs record AcctMind $TAG"
  echo "" >&2
  echo "$NEW IS LIVE AND TAGGED, BUT $SUITE_FAILED" >&2
fi

# ------------------------------------------------------------- the device builds
# After the push, and NOT fatal. The release is done by here — the web is
# live, the tag is on the remote — so a phone that is not plugged in is a
# thing to be told about, not a failed release to unpick.
#
# One at a time, never in parallel: two heavy build/device processes at once
# has caused real failures on this machine twice. These two run in turn here,
# and tools/build-platforms.sh's heavy-build lock keeps every OTHER session's
# builds from running beside them (tools/heavy-lock.sh).
DEVICE_FAILED=""
if [ "$WANT_IOS" = 1 ]; then
  sh tools/build-platforms.sh --ios || DEVICE_FAILED="$DEVICE_FAILED --ios"
fi
if [ "$WANT_ANDROID" = 1 ]; then
  sh tools/build-platforms.sh --android || DEVICE_FAILED="$DEVICE_FAILED --android"
fi
if [ -n "$DEVICE_FAILED" ]; then
  echo "" >&2
  echo "$NEW IS LIVE AND TAGGED. These device builds did not finish:$DEVICE_FAILED" >&2
  echo "  Re-run just those, once the device is ready:" >&2
  echo "    sh tools/build-platforms.sh$DEVICE_FAILED" >&2
fi

# A device build or MindSuite record failure after the push still makes the lane exit non-zero.
if [ -n "$DEVICE_FAILED" ] || [ -n "$SUITE_FAILED" ]; then
  [ -z "$DEVICE_FAILED" ] || echo "==> $NEW is live and tagged; the lane ends non-zero for the device builds above"
  [ -z "$SUITE_FAILED" ] || echo "==> $NEW is live and tagged; the lane ends non-zero because $SUITE_FAILED"
  exit 1
fi

echo "==> dtp done: $NEW is live on test and prod"
node ../tools/check-hosted.mjs --owed || echo "==> still owed: a MindSuite Desktop release, so that it carries AcctMind $NEW"
