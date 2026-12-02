#!/bin/sh
# Release only after explicit dtp/tdtp authorization.
# Order: the version (checked; bumped to the next minor when the current one is already tagged), deploy the web (the gates run
# inside deploy.sh), then tag and push at once (a live version is never left untagged), then the iOS and Android builds (what a
# phone that was away still owes is reported, not fatal), then MindSuite's record of the tag. Everything after the push is reported
# rather than fatal to the version that already shipped; the lane then ends non-zero. The desktop is MindSuite Desktop's own lane.
#
#   sh tools/dtp.sh                  deploy (the spot e2e), tag, push, build and install iOS and Android
#   sh tools/dtp.sh --full           tdtp: the same with every e2e spec
#   sh tools/dtp.sh --web            the release alone, no phone builds
#   sh tools/dtp.sh --ios            name the phone builds to run (--ios --android); --platforms is both
set -eu
cd "$(dirname "$0")/.."
FULL=0; PLATFORMS=1; PICKED=""
for arg in "$@"; do
  case "$arg" in
    --full) FULL=1 ;;
    --web) PLATFORMS=0 ;;
    --platforms) PICKED="--ios --android" ;;
    --ios|--android) PICKED="$PICKED $arg" ;;
    *) echo "unknown flag: $arg" >&2; exit 1 ;;
  esac
done
[ "$(git branch --show-current)" = main ] || { echo 'Release main only.' >&2; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo 'Commit the reviewed source before releasing.' >&2; exit 1; }
# Every file that carries the version must agree (package.json, app.json's expo.version the phones report, the lock).
CUR=$(node tools/version.mjs check) || { echo 'The version files disagree (above); nothing was deployed.' >&2; exit 1; }
tagged() {
  git show-ref --verify --quiet "refs/tags/TaskMind/$1" ||
    git show-ref --verify --quiet "refs/tags/TaskMind/legacy-origin/$1" ||
    git show-ref --verify --quiet "refs/tags/TaskMind/legacy/$1"
}

OWED_FILE=
cleanup() {
  if [ -n "$OWED_FILE" ]; then rm -f "$OWED_FILE" || :; fi
}
trap cleanup EXIT
trap 'cleanup; trap - EXIT INT; kill -s INT $$; exit 130' INT
trap 'cleanup; trap - EXIT TERM; kill -s TERM $$; exit 143' TERM

# Never deploy production and then fail to push: origin must not be ahead, and the tag must be free there.
git fetch -q origin main || { echo 'Could not fetch origin/main; nothing was deployed.' >&2; exit 1; }
git merge-base --is-ancestor origin/main HEAD || { echo 'origin/main has commits this checkout lacks: pull first. Nothing was deployed.' >&2; exit 1; }
# A tagged version is bumped to the next minor (app.json's ios.buildNumber and android.versionCode move with it) and committed;
# an untagged one (an earlier run that stopped before its tag) is reused.
if tagged "$CUR"; then
  VERSION=$(node tools/version.mjs bump) || { echo 'The version bump failed; nothing was deployed.' >&2; exit 1; }
  git commit -q -m "TaskMind $VERSION" --only -- package.json apps/app/package.json packages/core/package.json apps/app/app.json package-lock.json
  echo "==> version: $CUR (tagged) -> $VERSION (committed)"
else
  VERSION=$CUR
  echo "==> version: $VERSION (untagged)"
fi
TAG="TaskMind/$VERSION"
! tagged "$VERSION" || { echo "The tag $TAG already exists here; nothing was deployed." >&2; exit 1; }
_rt=0; git ls-remote --exit-code --tags origin "refs/tags/$TAG" >/dev/null 2>&1 || _rt=$?
[ "$_rt" = 2 ] || { echo "origin already has (or could not be asked about) the tag $VERSION: bump the version. Nothing was deployed." >&2; exit 1; }
# deploy.sh runs the gates itself (check:core, npm test, the build, then the spot e2e for dtp or every spec for tdtp), so
# npm test is not run here as well.
if [ "$FULL" = 1 ]; then sh tools/deploy.sh --prod --yes-prod; else sh tools/deploy.sh --prod --yes-prod --quick; fi
# The version is live now: tag and push it at once, whatever the device builds do next.
git tag "$TAG"
git push --atomic origin main "refs/tags/$TAG"
echo "TaskMind $VERSION is deployed, tagged and pushed."
# ---- after the push: reported, never fatal to the version that is live and tagged
DEVICE_FAILED=0
if [ "$PLATFORMS" = 1 ]; then
  # build-platforms.sh says what it still owes through this file: a failed build, or a phone that was offline or locked.
  OWED_FILE=$(mktemp "${TMPDIR:-/tmp}/taskmind-owed.XXXXXX")
  _rc=0; TASKMIND_OWED_FILE=$OWED_FILE sh tools/build-platforms.sh $PICKED || _rc=$?
  _owed=$(sed 's/^/  - /' "$OWED_FILE")
  if [ "$_rc" != 0 ]; then
    DEVICE_FAILED=1
    echo "The web shipped (TaskMind $VERSION is live, tagged and pushed), but the device build failed (exit $_rc). Still owed:" >&2
    printf '%s\n' "${_owed:-  - the device builds (see the output above)}" >&2
    echo "Run: sh tools/build-platforms.sh$PICKED" >&2
  elif [ -n "$_owed" ]; then
    printf 'The device builds are done, but still owed:\n%s\nRun: sh tools/build-platforms.sh%s\n' "$_owed" "$PICKED" >&2
  fi
fi
# MindSuite's minor follows every app release, with a note naming this tag (../tools/mindsuite-release.mjs).
# Not fatal: the version is live and tagged; a missed record is reported and ends the lane non-zero.
SUITE_OWED=0
node "${MINDSUITE_RELEASE_TOOL:-../tools/mindsuite-release.mjs}" record TaskMind "$TAG" || {
  SUITE_OWED=1; echo "MindSuite does not name $TAG yet; from the suite root: node tools/mindsuite-release.mjs record TaskMind $TAG" >&2; }
[ "$SUITE_OWED" = 0 ] && [ "$DEVICE_FAILED" = 0 ] || exit 1
