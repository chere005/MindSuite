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
#   1. bump the MINOR version (x.y.0 → x.(y+1).0) in the four files that move
#      together — apps/app/app.json, desktop/package.json,
#      desktop/src-tauri/tauri.conf.json, desktop/src-tauri/Cargo.toml (the
#      lock follows via cargo) — and commit the bump. UNLESS the current
#      version is still untagged: a previous run bumped and then failed
#      before tagging, and that version is reused rather than skipped past.
#      ios.buildNumber is NOT touched — it moves by hand per device build;
#      the web deploy is what this lane ships, and web first, always.
#   2. deploy: ./server/deploy.sh prod test --yes-prod [--quick]
#      · dtp is the quick lane (seconds-cost gates plus the spot test —
#        the owner: "even if it means some things could occasionally break")
#      · tdtp is the full lane: every suite, gestures and WebKit included
#      Both ship prod AND test off one run of the gates ("dtp should be
#      prod now generally" — 2026-08-21). A failed deploy stops everything:
#      nothing is tagged, nothing is pushed, never tag around a failure.
#   3. the macOS bundle, from a fresh export of what the deploy just shipped
#      — BEFORE the tag, so a broken desktop build leaves the version
#      untagged and a re-run reuses it, exactly as a failed deploy does
#   3b. PREFLIGHT (tools/preflight.sh): the Release workflow's builds
#      (Windows, macOS, Linux) run on GitHub against this very commit, in a
#      mode where a red job fails nothing and mails nobody; a red preflight
#      stops the lane BEFORE the tag, like a failed deploy. --skip-preflight
#      is the way around it, and it is said out loud.
#   4. tag CalMind/X.Y.0 (namespaced, no v) (annotated);  5. git push of main and the app tag
#   6. the tag push starts the Release workflow (.github/workflows/calmind-release.yml):
#      the lane finds that run, watches it, and reports the run's URL and the
#      published release's URL. A Release failure does not un-ship the deploy:
#      it is reported loudly with the exact re-run command and the lane ends
#      non-zero, like an owed device build (below)
#   7. the device builds — iOS on the phone (the watch companion rides
#      along), Android on an emulator — AFTER the push and reported rather
#      than fatal, because the release has already happened and an unplugged
#      phone must not read as a failed one. One at a time, never in
#      parallel: two heavy build/device processes at once has caused real
#      failures on this machine twice.
#   8. the update feed (../tools/publish-update-from-release.sh): once the release
#      is published, its files are signed with the update key (this Mac's
#      keychain only) and latest.json is written to the fixed CalMind-updates
#      feed; without --mac the release's signed app is installed too. Not fatal.
#
# THIS REPO SHIPS ITSELF. Steps 3 and 7 were CoreMind's alone
# (bin/build-platforms.sh CalMind) until 2026-08-23, and MealMind fell into
# the hole that leaves first: a release tagged and pushed while the Mac
# bundle stayed a day behind. The owner, 2026-08-23: "all apps should have a
# deploy on their own mechanism inside their repo" — so tools/
# build-platforms.sh is this repo's, this lane runs it, and the suite lane
# (tools/suite/dtp.sh) orchestrates ACROSS apps by calling each app's own lane.
#
# WHICH PLATFORMS: naming one selects only it. Naming none means all three
# for tdtp and NONE for dtp. `--web` is how you say "the release and no
# platform builds" explicitly.
#
# DTP IS THE FAST LANE, TDTP THE THOROUGH ONE (the owner, 2026-11-02: "dtp needs to
# be significantly faster … make sure tdtp is thorough"). A dtp of 1.47.0 took
# 18 minutes, 14 of them waiting on GitHub: the 7-minute preflight and the
# 7-minute Release watch. So dtp now: no platform builds unless named; the
# preflight only when the commits since the last tag touch what the Release
# builds from (desktop/, .github/, a package or Cargo manifest) — a web-only
# change has already passed tsc and the export by then; and the Release run is
# started by the tag but not watched. tdtp keeps every one of those, plus the
# contract/watch/widget/deploy-guard/desktop checks the deploy never ran.
set -e
cd "$(dirname "$0")/.."
export GH_BOT_TAG_PREFIX=CalMind GH_BOT_WORKFLOW=calmind-release.yml

FULL=0; PICKED=0; WANT_MAC=0; WANT_IOS=0; WANT_ANDROID=0; SKIP_PREFLIGHT=0; MAJOR=0
for a in "$@"; do
  case "$a" in
    --full)    FULL=1 ;;
    --major)   MAJOR=1 ;;   # the next MAJOR (x+1.0.0) instead of the minor: a suite-wide major (MindSuite 1.0.0)
    # The preflight is the Release workflow's builds on this commit, before
    # the tag. Skipping it ships a tag whose Windows/macOS/Linux build nobody
    # has seen; the flag exists for when GitHub itself is the problem.
    --skip-preflight) SKIP_PREFLIGHT=1 ;;
    --mac)     WANT_MAC=1;     PICKED=1 ;;
    --ios)     WANT_IOS=1;     PICKED=1 ;;
    --android) WANT_ANDROID=1; PICKED=1 ;;
    # The release on its own. Not the same as naming no flag at all, which
    # means every platform — this is the way to say none.
    --web)     PICKED=1 ;;
    *) echo "unknown flag: $a" >&2; exit 1 ;;
  esac
done
# --full is not a platform: `tdtp` with no other flag means all three, `dtp`
# with no other flag means the web release alone.
[ "$PICKED" = 1 ] || [ "$FULL" = 0 ] || { WANT_MAC=1; WANT_IOS=1; WANT_ANDROID=1; }

# ---------------------------------------------------------------- the branch
# The push below names main explicitly, so a lane run from any other branch
# would deploy and tag a tree it then does not push — while printing
# "pushed" and exiting 0.
BRANCH=$(git rev-parse --abbrev-ref HEAD)
if [ "$BRANCH" != "main" ]; then
  echo "refusing: this lane ships main, and HEAD is on '$BRANCH'" >&2
  exit 1
fi
# A release the bot could not finish mails nobody (quiet CI), so the lane is
# where it is heard about: say so before shipping another. Never fatal.
sh tools/gh-bot.sh last-release || true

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

if [ "$FULL" = 1 ]; then
  echo "==> tdtp: the between-runs suite first (the deploy runs the browser gates itself)"
  sh tools/test-dev.sh || { echo "test:dev failed — nothing shipped" >&2; exit 1; }
  # The checks nothing else in the lane ran. test:widget sat red for six weeks
  # (2ade327 changed the feed, the check still expected the old one) because no
  # lane called it. test:desktop runs after the Mac bundle, below, since it
  # reads the stage that build makes.
  for S in test:contract test:watch test:widget test:deploy test:simfresh; do
    echo "==> tdtp: $S"
    npm run -s "$S" || { echo "$S failed — nothing shipped" >&2; exit 1; }
  done
fi

# ---------------------------------------------------- can the update feed be signed?
# Checked BEFORE anything ships: the update step further down runs after the tag, and a tauri CLI too old to bind a version
# (tauri-cli 2.12+, run npm ci), or a keychain key that is not the one CalMind's tauri.conf.json trusts, would otherwise be
# found only once the release is live and every installed copy is waiting for a feed that cannot be written. A kept previous
# key (a rotation) needs MIND_SIGN_WITH_PREV_KEY=1 for its transitional release (docs/PUBLISH.md).
FEED_PREV=""; [ "${MIND_SIGN_WITH_PREV_KEY:-0}" = 1 ] && FEED_PREV="--sign-with-prev-key"
if [ -f ../tools/publish-update.mjs ]; then
  # shellcheck disable=SC2086
  node ../tools/publish-update.mjs --app CalMind --preflight $FEED_PREV \
    || { echo "refusing: the update feed could not be signed (the lines above) — nothing has shipped." >&2; exit 1; }
fi

# What the Release workflow builds from, changed since the last tag? Read
# BEFORE the bump commit, which touches those manifests every time.
LAST_TAG=$(git describe --tags --abbrev=0 --match 'CalMind/[0-9]*.[0-9]*.[0-9]*' 2>/dev/null || true)
RELEASE_INPUTS=1
if [ -n "$LAST_TAG" ] &&
    git diff --quiet "$LAST_TAG" HEAD -- ':(top).github/workflows/calmind-release.yml' &&
    ! git diff --name-only --relative "$LAST_TAG" HEAD -- . \
      | grep -qE '^desktop/|(^|/)package(-lock)?\.json$|(^|/)Cargo\.(toml|lock)$|(^|/)app\.config\.js$'; then
  RELEASE_INPUTS=0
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
  for F in apps/app/app.json desktop/package.json desktop/src-tauri/tauri.conf.json; do
    perl -i -pe "s|\"version\": \"\Q$CUR\E\"|\"version\": \"$NEW\"|" "$F"
  done
  perl -i -pe "s|^version = \"\Q$CUR\E\"|version = \"$NEW\"|" desktop/src-tauri/Cargo.toml
fi
for F in apps/app/app.json desktop/package.json desktop/src-tauri/tauri.conf.json; do
  grep -q "\"version\": \"$NEW\"" "$F" || { echo "guard: $F does not carry $NEW" >&2; exit 1; }
done
grep -q "^version = \"$NEW\"" desktop/src-tauri/Cargo.toml \
  || { echo "guard: Cargo.toml does not carry $NEW" >&2; exit 1; }

# Cargo.lock follows the crate — otherwise the next desktop build dirties it.
if command -v cargo >/dev/null 2>&1; then
  (cd desktop/src-tauri && cargo update -p calmind-desktop --quiet)
else
  echo "   (no cargo on PATH — Cargo.lock will catch up on the next desktop build)"
fi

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

if ! git diff --quiet -- apps/app/app.json desktop/package.json \
    desktop/src-tauri/tauri.conf.json desktop/src-tauri/Cargo.toml desktop/src-tauri/Cargo.lock package-lock.json; then
  git commit -q -m "CalMind $NEW" --only -- apps/app/app.json desktop/package.json \
    desktop/src-tauri/tauri.conf.json desktop/src-tauri/Cargo.toml desktop/src-tauri/Cargo.lock package-lock.json
  echo "==> committed the bump"
fi

# ------------------------------------------------------------------- the deploy
if [ "$FULL" = 1 ]; then
  ./server/deploy.sh prod test --yes-prod
else
  ./server/deploy.sh prod test --yes-prod --quick
fi

# ------------------------------------------------------------------ the desktop
# A fresh export of exactly what the deploy just shipped, then the Tauri
# bundle — build-platforms.sh makes its own clean dist rather than trusting
# whatever is in apps/app/dist by now. BEFORE the tag, so a broken desktop
# build leaves the version untagged and a re-run reuses it, exactly as a
# failed deploy does.
if [ "$WANT_MAC" = 1 ]; then
  if ! sh tools/build-platforms.sh --mac; then
    echo "" >&2
    echo "THE WEB SHIPPED, but the macOS bundle failed — so nothing was tagged." >&2
    echo "  Fix it and re-run: the lane reuses ${NEW}, which is the version" >&2
    echo "  already live." >&2
    exit 1
  fi
  if [ "$FULL" = 1 ] && ! npm run -s test:desktop; then
    echo "THE WEB SHIPPED, but the desktop asset check failed — so nothing was tagged." >&2
    exit 1
  fi
fi

# ------------------------------------------------------------------- preflight
# The Release workflow's Windows, macOS and Linux builds, run on GitHub against
# THIS commit before it is tagged (tools/preflight.sh pushes it to a throwaway
# preflight/<sha> branch, which triggers nothing, and dispatches the workflow in
# its no-publish, no-email mode). It runs after the Mac bundle and before the
# tag, so a red result leaves the version untagged and a re-run reuses it,
# exactly as a failed deploy does. NEVER tag around a failed preflight.
if [ "$SKIP_PREFLIGHT" = 1 ]; then
  echo "   WARNING: --skip-preflight — the Release builds have NOT been tried on this commit" >&2
elif [ "$FULL" = 0 ] && [ "$RELEASE_INPUTS" = 0 ]; then
  echo "==> preflight: skipped (dtp; nothing the Release builds from changed since $LAST_TAG — tdtp always runs it)"
else
  echo "==> preflight: the Release builds on this commit (GitHub runners; takes a while)"
  if ! sh tools/preflight.sh "$TAG"; then
    echo "" >&2
    echo "THE WEB SHIPPED, but the preflight failed — so nothing was tagged." >&2
    echo "  Fix what it named, commit, and re-run: the lane reuses ${NEW}, which is the" >&2
    echo "  version already live. (--skip-preflight tags anyway; it is for when GitHub" >&2
    echo "  itself is down, not for a red build.)" >&2
    exit 1
  fi
fi

# --------------------------------------------------------------- tag, push, CI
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

# ------------------------------------------------------------ the Release run
# The tag push started .github/workflows/calmind-release.yml, whose run only hands the
# work to github-actions[bot] (quiet CI: nothing it does can mail anyone). The
# bot's run builds; one that leaves a platform missing dispatches the next
# itself (3 runs at most). NOT fatal to the lane's work: the deploy has shipped
# and the tag is on the remote, so an unpublished release is reported loudly
# with the command that retries it, and the lane ends non-zero for it (below).
RELEASE_FAILED=""
if [ "$FULL" = 0 ]; then
  # dtp does not wait on it (seven minutes of the old dtp were spent here); the
  # next lane run says so at its start if it never published (gh-bot.sh last-release).
  echo "==> Release for $NEW handed to the bot (not watched by dtp): $(gh repo view --json url --jq .url 2>/dev/null)/actions/workflows/calmind-release.yml"
elif command -v gh >/dev/null 2>&1; then
  echo "==> following the release of $NEW (built by github-actions[bot])"
  if ! sh tools/gh-bot.sh release "$TAG"; then
    RELEASE_FAILED="$NEW was not published; tools/gh-bot.sh named the run and the failed jobs above. Fix, then: gh workflow run calmind-release.yml --ref $TAG -f tag=$TAG"
  fi
else
  RELEASE_FAILED="gh is not installed, so the Release run was not watched — see the Actions tab; the release is only published when every installer is on it"
fi
if [ -n "$RELEASE_FAILED" ]; then
  echo "" >&2
  echo "$NEW IS LIVE AND TAGGED, BUT THE RELEASE IS NOT DONE:" >&2
  echo "  $RELEASE_FAILED" >&2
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
if [ -n "$DEVICE_FAILED" ]; then
  echo "" >&2
  echo "$NEW IS LIVE AND TAGGED. These device builds did not finish:$DEVICE_FAILED" >&2
  echo "  Re-run just those, once the device is ready:" >&2
  echo "    sh tools/build-platforms.sh$DEVICE_FAILED" >&2
fi

# ------------------------------------------------------------- the update feed
# The installed copies update themselves from ONE fixed feed (CalMind-updates, docs/PUBLISH.md "Updates"). Its entry is
# signed HERE, with the update key that lives only in this Mac's separate keychain (CI has no key), from the published
# release's own files: the lane waits for the bot's run to publish the release (up to 30 minutes, overlapping the device
# builds above), checks the downloads against SHA256SUMS.txt, signs the dmg's app and the Windows installers, uploads them,
# writes latest.json LAST and reads it back. Without --mac this lane built nothing for the Mac, so the same release's
# signed, notarized app is also INSTALLED over /Applications/CalMind.app (--install); with --mac the build above already
# installed a signed copy. NOT fatal, like the release and the devices: the web is live and the tag is pushed.
UPDATE_FAILED=""
if [ -n "$RELEASE_FAILED" ]; then
  UPDATE_FAILED="the update feed was not published because the release is not (see above); then: sh ../tools/publish-update-from-release.sh CalMind $TAG $NEW --install"
elif [ ! -f ../tools/publish-update-from-release.sh ]; then
  UPDATE_FAILED="../tools/publish-update-from-release.sh is missing (run the lane from the suite checkout)"
else
  echo "==> update feed for $NEW (waits for the published release)"
  FEED_INSTALL="--install"; [ "$WANT_MAC" = 1 ] && FEED_INSTALL=""
  FEED_INSTALL="$FEED_INSTALL $FEED_PREV"
  # shellcheck disable=SC2086
  if ! sh ../tools/publish-update-from-release.sh CalMind "$TAG" "$NEW" $FEED_INSTALL; then
    UPDATE_FAILED="the update feed for $NEW was not published; retry from the suite root: sh tools/publish-update-from-release.sh CalMind $TAG $NEW $FEED_INSTALL"
  fi
fi
if [ -n "$UPDATE_FAILED" ]; then
  echo "" >&2
  echo "$NEW IS LIVE AND TAGGED, BUT THE UPDATE FEED IS NOT DONE:" >&2
  echo "  $UPDATE_FAILED" >&2
fi

# A release or build failure after the push still makes the lane exit non-zero.
if [ -n "$DEVICE_FAILED" ] || [ -n "$RELEASE_FAILED" ] || [ -n "$SUITE_FAILED" ] || [ -n "$UPDATE_FAILED" ]; then
  echo "==> $NEW is live and tagged; the lane ends non-zero for the release/device/MindSuite work reported above"
  exit 1
fi

echo "==> dtp done: $NEW is live on prod and test"
