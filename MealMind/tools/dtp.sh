#!/bin/sh
# dtp — deploy, tag, push. The release gesture for MealMind.
# tdtp — the same lane with the full test run in front: tools/tdtp.sh, which
# calls this with --full. (the owner's shorthand, 2026-08-22: dtp = deploy, tag,
# push; tdtp = test, deploy, tag, push.)
#
# What a run does, in order:
#   0. refuse a tree with uncommitted TRACKED changes — the tag must name
#      exactly what shipped
#   1. (--full only) typecheck + core suite + app suite, before anything is
#      touched, and the content key of the tree they passed on
#   2. bump the MINOR version (x.y.0 → x.(y+1).0) in the two files that move
#      together (package.json, app/app.json; the lock follows), and commit the
#      bump — UNLESS the current version is still untagged, which means a
#      previous run bumped and then failed before tagging: that version is
#      reused, not skipped past. Re-running a failed dtp is therefore safe and
#      does not burn a number.
#   3. ./deploy.sh --yes-prod       (the gates live in there; a failed deploy
#                                    stops everything — never tag around one;
#                                    its typecheck and core suite stand down
#                                    only for the very tree step 1 passed;
#                                    a dtp adds --quick: rounded corners at
#                                    three display scales, not fourteen)
#   4. tag MealMind/X.Y.0 (namespaced, no v) (annotated)
#   5. git push --atomic of main and the tag
#   6. tools/mindsuite-release.mjs record (MindSuite's minor)
#   7. the device builds — iOS on the phone, Android on an emulator — AFTER
#      the push and never fatal TO THE RELEASE, because the release has
#      already happened and an unplugged phone must not un-ship it. The lane
#      still exits non-zero if one did not finish (see the foot of this file).
#
# There is no desktop build here: MealMind's desktop app is MindSuite Desktop
# (../Desktop, its own release lane). The Tauri shell, its Release workflow,
# preflight and update feed were retired; --mac is refused.
#
# THIS REPO SHIPS ITSELF (the owner: "This repo should be able to ship itself
# (and needed dependencies) on its own... coremind is to ship all apps
# simultaneously"): its own lane builds its own device apps.
#
# WHICH PLATFORMS: naming one selects only it; naming none means iOS and
# Android for tdtp and none for dtp. `--web` is how you say "the
# release and no platform builds".
#
# A dtp bumps the MINOR version — standing rule, every app in the suite.
# ios.buildNumber / android.versionCode are NOT touched here: those move by
# hand per device build.
set -e
cd "$(dirname "$0")/.."
FULL=0; PICKED=0; WANT_IOS=0; WANT_ANDROID=0; MAJOR=0
for a in "$@"; do
  case "$a" in
    --full)    FULL=1 ;;
    --major)   MAJOR=1 ;;   # the next MAJOR (x+1.0.0) instead of the minor: a suite-wide major (MindSuite 1.0.0)
    --mac|--windows|--linux)
      echo "$a is gone: MealMind's desktop app is MindSuite Desktop now (../Desktop, its own release lane)" >&2; exit 1 ;;
    --ios)     WANT_IOS=1;     PICKED=1 ;;
    --android) WANT_ANDROID=1; PICKED=1 ;;
    # The release on its own — what a bare dtp does anyway; a bare tdtp
    # builds every platform, and this is the way to say none.
    --web)     PICKED=1 ;;
    *) echo "unknown flag: $a" >&2; exit 1 ;;
  esac
done
# --full is not a platform: `tdtp` with no other flag means iOS and Android, `dtp`
# with no other flag means the web release alone (the owner, 2026-11-02: "dtp needs
# to be significantly faster … make sure tdtp is thorough"). Name a platform
# to build it in a dtp.
[ "$PICKED" = 1 ] || [ "$FULL" = 0 ] || { WANT_IOS=1; WANT_ANDROID=1; }

# Set below by the --full pass and by nothing else. Inherited from a shell or a
# parent lane, it would tell deploy.sh that checks passed which THIS run never
# ran, so it goes before anything can read it.
unset CHEF_GATES_PASSED

# ---------------------------------------------------------------- the branch
# The push below names main explicitly, so a lane run from any other branch
# would deploy and tag a tree it then does not push — while printing
# "pushed" and exiting 0.
BRANCH=$(git rev-parse --abbrev-ref HEAD)
if [ "$BRANCH" != "main" ]; then
  echo "refusing: this lane ships main, and HEAD is on '$BRANCH'" >&2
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
  echo "==> tdtp: the full run, before anything is touched"
  # KEYED BEFORE AND AFTER. deploy.sh runs the same typecheck and core suite
  # again a few seconds from now, on a tree the bump below changes only in
  # version fields that neither tool reads. tools/gate-key.mjs hashes
  # everything the two can read, and deploy.sh stands down only for a tree
  # that still hashes to what passed here. A key taken only AFTER the checks
  # would describe whatever a mid-run save left, not what was checked, so the
  # tree has to hash the same at both ends of the run or nothing is handed on.
  KEY_BEFORE=$(node tools/gate-key.mjs) || KEY_BEFORE=""
  for P in packages/core app; do
    npx tsc --noEmit -p "$P" || { echo "$P typecheck failed — nothing shipped" >&2; exit 1; }
  done
  npm run -s test:core -- --reporter=dot || { echo "core suite failed — nothing shipped" >&2; exit 1; }
  # The app's own suite — the row-drag maths, the one screen logic with
  # tests of its own. No lane path ran it until 2026-10-01; `npm test` did.
  npm run -s test:app -- --reporter=dot || { echo "app suite failed — nothing shipped" >&2; exit 1; }
  # The deploy script's own guards — no lane ran them (2026-11-02).
  npm run -s test:deploy || { echo "deploy-guard check failed — nothing shipped" >&2; exit 1; }
  KEY_AFTER=$(node tools/gate-key.mjs) || KEY_AFTER=""
  if [ -n "$KEY_BEFORE" ] && [ "$KEY_BEFORE" = "$KEY_AFTER" ]; then
    CHEF_GATES_PASSED="$KEY_BEFORE"
    export CHEF_GATES_PASSED
    echo "    passed on tree $(printf '%.12s' "$KEY_BEFORE")… — deploy.sh checks again unless the tree still hashes to that"
  else
    echo "    (the tree changed while they ran, or could not be keyed — deploy.sh runs its own checks)"
  fi
fi

# ------------------------------------------------------------------ the version
CUR=$(node -p "require('./package.json').version")
# x.y.z, three digit parts, nothing else. The glob this replaces claimed to
# reject anything else and accepted '', '1', '1.2' and '1.2.3.4' — and an
# EMPTY version flowed on into `git rev-parse refs/tags/v` and a tag named `v`.
printf '%s\n' "$CUR" | grep -qE '^[0-9]+\.[0-9]+\.[0-9]+$' \
  || { echo "package.json version '$CUR' is not x.y.z" >&2; exit 1; }

# A version is this app's whether it shipped from this repo or, before the
# monorepo, from its own (MealMind/legacy/).
if git show-ref --verify --quiet "refs/tags/MealMind/$CUR" ||
   git show-ref --verify --quiet "refs/tags/MealMind/legacy/$CUR"; then
  if [ "$MAJOR" = 1 ]; then NEW=$(echo "$CUR" | awk -F. '{printf "%d.0.0", $1+1}')
  else NEW=$(echo "$CUR" | awk -F. '{printf "%d.%d.0", $1, $2+1}'); fi
  echo "==> version: $CUR (tagged) -> $NEW"
else
  # A previous run bumped, then failed before tagging. Ship THAT version
  # rather than burning a number per retry.
  NEW="$CUR"
  echo "==> version: $CUR is still untagged from an earlier run — reusing it"
fi

# A leftover $NEW would make `git tag -a` fail AFTER the deploy has already
# shipped. Checked HERE, while nothing has been touched yet.
TAG="MealMind/$NEW"
if git show-ref --verify --quiet "refs/tags/$TAG" ||
   git show-ref --verify --quiet "refs/tags/MealMind/legacy/$NEW"; then
  echo "refusing: the tag $NEW already exists — nothing has shipped yet." >&2
  echo "  It is the residue of an interrupted lane: look at it, then delete it" >&2
  echo "  or move the version on." >&2
  exit 1
fi

# The two files that move together (AGENTS.md). Each substitution is
# VERIFIED below — a sed that matches nothing reports success, which is
# AcctMind's hard-learned lesson, not a hypothetical.
if [ "$NEW" != "$CUR" ]; then
  for F in package.json app/app.json; do
    perl -i -pe "s|\"version\": \"\Q$CUR\E\"|\"version\": \"$NEW\"|" "$F"
  done
fi
for F in package.json app/app.json; do
  grep -q "\"version\": \"$NEW\"" "$F" || { echo "guard: $F does not carry $NEW" >&2; exit 1; }
done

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

if ! git diff --quiet -- package.json app/app.json package-lock.json; then
  git commit -q -m "MealMind $NEW" --only -- package.json app/app.json package-lock.json
  echo "==> committed the bump"
fi

# ------------------------------------------------------------------- the deploy
# dtp measures rounded corners at the three scales that catch a thin outline,
# tdtp at all of them; the two deploys are otherwise the same.
if [ "$FULL" = 1 ]; then
  ./deploy.sh --yes-prod
else
  ./deploy.sh --yes-prod --quick
fi

# -------------------------------------------------------------- tag, push
git tag -a "$TAG" -m "MealMind $NEW"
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
if ! node "${MINDSUITE_RELEASE_TOOL:-../tools/mindsuite-release.mjs}" record MealMind "$TAG"; then
  SUITE_FAILED="MindSuite does not name $TAG yet; from the suite root: node tools/mindsuite-release.mjs record MealMind $TAG"
  echo "" >&2
  echo "$NEW IS LIVE AND TAGGED, BUT $SUITE_FAILED" >&2
fi

# ------------------------------------------------------------- the device builds
# After the push, and never fatal TO THE RELEASE. The release is done by here
# — the web is live, the tag is on the remote — so a phone that is not plugged
# in is a thing to be told about, not a failed release to unpick. It is still
# collected and carried to the exit status at the foot of this file; the two
# are different questions and were run together until 2026-08-23.
#
# One at a time, never in parallel: two heavy build/device processes at once
# has caused real failures on this machine twice (AGENTS.md). These two calls
# are sequential by construction; what keeps ANOTHER session's build off them
# is the heavy-build lock each block of build-platforms.sh takes.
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

# A build or MindSuite-record failure after the push still makes the lane exit non-zero.
if [ -n "$DEVICE_FAILED" ] || [ -n "$SUITE_FAILED" ]; then
  echo "==> $NEW is live and tagged; the lane ends non-zero for the failures above"
  exit 1
fi
echo "==> dtp done: $NEW is live"
