#!/bin/sh
# Suite checks. Feature branches can use --fast [PlanMind|TaskMind].
set -eu
FAST=0
TARGET=
case "$#:$*" in
  0:) ;;
  '1:--fast') FAST=1 ;;
  '2:--fast PlanMind'|'2:--fast TaskMind') FAST=1; TARGET=$2 ;;
  *) echo 'usage: npm run preflight -- [--fast [PlanMind|TaskMind]]' >&2; exit 2 ;;
esac

cd "$(dirname "$0")/.."
ROOT=$(pwd -P)
AGENTSUITE_DIR="${AGENTSUITE_DIR:-$(cd .. && pwd)/AgentSuite}"
CHECK="$AGENTSUITE_DIR/tools/check-workflows.py"
[ -f "$CHECK" ] || { echo "AgentSuite workflow checker is missing; set AGENTSUITE_DIR." >&2; exit 1; }

check_names() {
  sh tools/suite/check-names.sh tree
  sh tools/suite/check-names.sh literals
}

for APP in CalMind MealMind PlanMind TaskMind ReadMind AcctMind; do
  [ -f "$APP/AGENTS.md" ]
  # Both sides through `pwd -P`: on Windows git prints C:/GIT/... while the
  # shell's pwd is /c/GIT/..., the same directory spelled two ways. An empty
  # TOP (git failed) must not reach `cd ""`, which some shells treat as a no-op.
  TOP=$(git -C "$APP" rev-parse --show-toplevel) && [ -n "$TOP" ] &&
    [ "$(cd "$TOP" && pwd -P)" = "$ROOT" ] ||
    { echo "$APP is not in the suite Git checkout" >&2; exit 1; }
done
if git ls-files -s | awk '$1 == 160000 { found=1 } END { exit !found }'; then
  echo "MindSuite contains a Git submodule." >&2; exit 1
fi
for APP in CalMind MealMind PlanMind TaskMind ReadMind AcctMind; do
  sh -n "$APP/tools/dtp.sh"
done
for SCRIPT in tools/suite/*.sh; do
  sh -n "$SCRIPT"
done
git diff --check
git diff --cached --check
# the hooks that keep names out of the public repository must be on in the clone a release leaves from
sh tools/suite/arm-name-check.sh --check
. tools/suite/python.sh
mind_python
$MIND_PYTHON "$CHECK" "$ROOT"
if [ "$FAST" = 1 ]; then
  BASE=$(git merge-base HEAD refs/heads/main) || {
    echo 'Fast preflight needs the feature branch and local main to share a commit.' >&2
    exit 1
  }
  git diff --check "$BASE" HEAD
  sh tools/suite/check-personal-data.sh
  check_names
  sh tools/suite/check-names.sh staged
  # CalMind's carry-over gate is still wired into every lane that ships CalMind (static, a second)
  node --test tools/test-carryover-gate-wiring.mjs
  for APP in PlanMind TaskMind; do
    if [ -n "$TARGET" ]; then
      [ "$TARGET" = "$APP" ] || continue
    else
      # Include branch commits and local edits. A shared TypeScript change can
      # affect both apps, even when their own directories have no changes.
      CHANGED=$(git diff --name-only --no-renames "$BASE" -- "$APP/" packages/mind-core/)
      UNTRACKED=$(git ls-files --others --exclude-standard -- "$APP/" packages/mind-core/)
      [ -n "$CHANGED$UNTRACKED" ] || continue
    fi
    echo "==> $APP core tests"
    (cd "$APP" && npm run --silent test:core)
  done
  echo 'Fast preflight passed.'
  exit 0
fi

node tools/check-shared.mjs
node tools/suite/check-sibling-copies.mjs
node tools/check-app-ids.mjs
node tools/store/gen-notices.mjs --check
node tools/check-icons.mjs
for APP in CalMind MealMind AcctMind; do
  $MIND_PYTHON "$AGENTSUITE_DIR/tools/check-palette.py" "$APP"
done
# the sibling checkouts keep the same full set in a plain layout (skipped when a checkout is absent)
for SIBLING in DisplayMind; do
  [ -f "$ROOT/../$SIBLING/assets/logo.svg" ] && node tools/check-icons.mjs --root "$ROOT/../$SIBLING"
done
# one node --test runs the files in parallel processes (each works in its own temp dir)
node --test tools/test-typography.mjs tools/test-carryover-gate-wiring.mjs tools/test-wide-palette.mjs tools/test-sidebar-text.mjs tools/test-mac-architecture.mjs tools/test-check-shared.mjs tools/test-check-sibling-copies.mjs tools/test-check-app-ids.mjs tools/test-check-icons.mjs tools/test-mindsuite-release.mjs tools/test-fast-preflight.mjs tools/test-try.mjs tools/store/test-gen-notices.mjs
node tools/mindsuite-release.mjs check --repo "$ROOT"
# @mind/core has no install of its own; it borrows the tsc and vitest installed in tools/suite.
[ -f tools/suite/node_modules/vitest/vitest.mjs ] ||
  { echo "packages/mind-core needs the suite's Node tools: run npm ci --prefix tools/suite (a checkout from before the CoreMind fold can instead mv CoreMind/node_modules tools/suite/node_modules)." >&2; exit 1; }
(cd packages/mind-core && npm run --silent check)
bash tools/ci/test-macos-signing.sh
bash tools/ci/test-mac-sign-install.sh
# MindSuite Desktop (Electron shell): updater, guard, feed, publishers (Mac and Windows/Linux), platform choices, that it
# carries AcctMind and no other app, entitlement and sign-in tests (one MindSuite sign-in, iCloud sharing) need no install; the release tools are syntax-checked
node --test Desktop/test/calmind-gate.test.cjs Desktop/test/updater.test.cjs Desktop/test/sister-updates.test.cjs Desktop/test/release.test.cjs Desktop/test/publish.test.cjs Desktop/test/release-ci.test.cjs Desktop/test/platform.test.cjs Desktop/test/stage.test.cjs Desktop/test/pagereader.test.cjs \
  Desktop/test/web-contents.test.cjs Desktop/test/calmind-host.test.cjs Desktop/test/native-signin.test.cjs Desktop/test/suite-signin.test.cjs Desktop/test/closing.test.cjs Desktop/test/acctmind.test.cjs
node --check Desktop/tools/release-lib.cjs
node --check Desktop/tools/release-ci.cjs
node --check Desktop/tools/release-mac.cjs
node --check Desktop/tools/publish-desktop.cjs
node --check Desktop/tools/calmind-carryover-gate.cjs
node --check Desktop/tools/check-no-copies.cjs
# MindSuite Desktop and AcctMind, the one app it carries, never drift apart
node --test tools/test-check-hosted.mjs
bash -n Desktop/tools/mac-sign-install.sh
# The standalone CalMind desktop app (CalMind/apps/desktop): its unit tests (identity, handler, window, sign-in, release
# tools, and the guard that it needs nothing of Desktop/) need no install; the release tools are syntax-checked
(cd CalMind/apps/desktop && npm run -s check)
for f in CalMind/apps/desktop/tools/*.cjs; do node --check "$f"; done
for f in CalMind/apps/desktop/tools/*.sh; do bash -n "$f"; done
sh tools/suite/check-plan.sh
# the suite lanes stop at CalMind's carry-over gate before any app ships (stub lanes, a scratch checkout)
sh tools/suite/check-carryover-gate.sh
# CalMind's carry-over gate itself: its spec vectors through the rule every surface draws from
npm run -s test:carryover
sh tools/suite/check-personal-data.sh --self-test
sh tools/suite/check-personal-data.sh
sh tools/suite/check-names.sh --self-test
sh tools/suite/test-name-check.sh
check_names
sh tools/suite/check-machine-env.sh
sh tools/suite/check-locked-install.sh CalMind MealMind AcctMind PlanMind TaskMind
sh tools/suite/check-retry-installs.sh CalMind MealMind AcctMind PlanMind TaskMind
# the shared-auth PHP suites (packages/mind-server/tools), formerly run only by the core lane's --full
npm run -s test:auth
