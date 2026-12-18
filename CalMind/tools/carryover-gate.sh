#!/bin/sh
# CARRY-OVER GATE — CalMind's most critical feature: reminders are part of the
# calendar, and an open reminder from an earlier day is MOVED to today until
# ticked: on today only, never on its due date or any earlier day
# (packages/mind-core/src/day.ts, header; vectors in
# packages/mind-core/spec/carryover.json).
#
# Every CalMind deploy and release path runs this before it uploads anything
# (server/deploy.sh, server/deploy-test.sh, tools/dtp.sh, tools/build-platforms.sh, apps/desktop release:mac,
# the desktop release workflow, MindSuite's suite lane and Desktop release) and
# stops on a non-zero exit. There is no skip flag and no skip variable; a
# missing tool, file or dependency is a failure, never a pass. Never weaken it.
#
#   sh tools/carryover-gate.sh [--core]      the vectors through dayItems, dayItemsRange, widgetDays,
#                                            the Reminders pane and the tick (~5 s)
#   sh tools/carryover-gate.sh --dist [DIR]  e2e/carryover-gate.spec.ts on apps/app/dist, or on the
#                                            exported bundle in DIR (absolute or relative to the caller)
#   sh tools/carryover-gate.sh --native      the widget and watch feed seams (real Swift), and the widget's
#                                            bundled core: fresh, and equal under JavaScriptCore to node
#   sh tools/carryover-gate.sh --server      the server's widget_pull selection (lib/widgetpull.php): core over
#                                            what it sends equals core over the whole store
#   sh tools/carryover-gate.sh --core-of DIR the same vectors and replayer against DIR's
#                                            packages/mind-core/src (a pinned tree); a pin
#                                            older than the rule fails: repin, never relax
set -e
CALLER=$(pwd)
cd "$(dirname "$0")/.."

fail() { echo "carry-over gate: $*" >&2; exit 1; }
# A Windows runner passes D:\a\... or D:/a/...: absolute too, never joined to the caller's directory.
abs() { case "$1" in /*|[A-Za-z]:[\\/]*) printf '%s' "$1" ;; *) printf '%s/%s' "$CALLER" "$1" ;; esac; }

MODE=${1:---core}
DIR=
case "$MODE" in
  --server|--core|--native) [ $# -le 1 ] || fail "unexpected argument: $2" ;;
  --dist) [ $# -le 2 ] || fail "unexpected argument: $3"; [ $# -lt 2 ] || DIR=$(abs "$2") ;;
  --core-of) [ $# -eq 2 ] || fail "--core-of needs one directory"; DIR=$(abs "$2") ;;
  *) fail "unknown argument: $MODE (use --core, --dist [DIR], --native, --server or --core-of DIR)" ;;
esac

SPEC=$(cd .. && pwd)/packages/mind-core/spec/carryover.json
command -v node >/dev/null 2>&1 || fail "node is missing"
[ -f "$SPEC" ] || fail "$SPEC is missing"
CASES=$(node -e 'const s = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); if (!Array.isArray(s.cases) || s.cases.length === 0) process.exit(1); console.log(s.cases.length)' "$SPEC") \
  || fail "$SPEC has no cases"

TMP=$(mktemp -d "${TMPDIR:-/tmp}/carryover-gate.XXXXXX")
trap 'rm -rf "$TMP"' EXIT

# Reads a vitest JSON report; passes only when every expected file ran, nothing
# failed or was skipped, and at least $3 tests passed.
vitest_verdict() { # report, files (comma list), min passed
  node -e '
    const [file, want, min] = process.argv.slice(1);
    let r;
    try { r = JSON.parse(require("fs").readFileSync(file, "utf8")); } catch { console.error("no test report"); process.exit(1); }
    const ran = (r.testResults || []).map((t) => t.name.replace(/\\/g, "/"));
    for (const w of want.split(",")) {
      const hit = ran.filter((n) => n.endsWith(w));
      if (hit.length !== 1) { console.error(`${w} did not run`); process.exit(1); }
    }
    if (r.numFailedTests || r.numFailedTestSuites || r.numPendingTests || r.numTodoTests || !r.success) {
      console.error(`failed ${r.numFailedTests}, skipped ${r.numPendingTests + r.numTodoTests}`); process.exit(1);
    }
    if (r.numPassedTests < Number(min)) { console.error(`only ${r.numPassedTests} tests passed, expected at least ${min}`); process.exit(1); }
    console.log(`carry-over gate: ${r.numPassedTests} passed`);
  ' "$1" "$2" "$3"
}

case "$MODE" in
--core)
  [ -x node_modules/.bin/vitest ] || fail "node_modules is missing (npm install at CalMind)"
  # One test per vector in each of the two files, plus their own checks.
  if ! npm -w @calmind/core run test -- --run carryover.gate --reporter=dot --reporter=json --outputFile.json="$TMP/core.json"; then
    fail "the carry-over tests failed"
  fi
  vitest_verdict "$TMP/core.json" "packages/mind-core/test/carryover.gate.test.ts,CalMind/packages/core/test/carryover.gate.test.ts" $((CASES * 2)) \
    || fail "the carry-over tests did not all run and pass"
  ;;

--core-of)
  [ -x node_modules/.bin/vitest ] || fail "node_modules is missing (npm install at CalMind)"
  SUBJECT=$DIR/packages/mind-core/src/index.ts
  [ -f "$SUBJECT" ] || fail "$SUBJECT is missing"
  ROOT=$(cd .. && pwd)/packages/mind-core
  # Git Bash on Windows: node needs C:/... paths in the config it reads, not /c/...
  if command -v cygpath >/dev/null 2>&1; then ROOT=$(cygpath -m "$ROOT"); SUBJECT=$(cygpath -m "$SUBJECT"); fi
  # This checkout's vectors and replayer; only the rule under test comes from DIR.
  cat > "$TMP/vitest.config.mjs" <<EOF
process.env.TZ = 'America/Chicago';
export default {
  root: '$ROOT',
  resolve: { alias: [{ find: /^\.\.\/src\/index\$/, replacement: '$SUBJECT' }] },
  server: { fs: { strict: false } },
  test: { include: ['test/carryover.gate.test.ts'], pool: 'threads' },
};
EOF
  if ! node_modules/.bin/vitest run --config "$TMP/vitest.config.mjs" --reporter=dot --reporter=json --outputFile.json="$TMP/coreof.json"; then
    fail "the carry-over tests failed against $DIR"
  fi
  vitest_verdict "$TMP/coreof.json" "packages/mind-core/test/carryover.gate.test.ts" "$CASES" \
    || fail "the carry-over tests did not all run and pass against $DIR"
  ;;

--dist)
  [ -x node_modules/.bin/playwright ] || fail "playwright is missing (npm install at CalMind)"
  if [ -n "$DIR" ]; then
    [ -f "$DIR/index.html" ] || fail "$DIR holds no index.html"
    CALMIND_E2E_DIST=$DIR
    export CALMIND_E2E_DIST
  else
    unset CALMIND_E2E_DIST
    [ -f apps/app/dist/index.html ] || fail "no web export (npm run export:web)"
  fi
  if ! PLAYWRIGHT_JSON_OUTPUT_NAME="$TMP/dist.json" node_modules/.bin/playwright test e2e/carryover-gate.spec.ts --reporter=list,json; then
    fail "the carry-over browser test failed${DIR:+ on $DIR}"
  fi
  node -e '
    let r;
    try { r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); } catch { console.error("no test report"); process.exit(1); }
    const s = r.stats || {};
    if (s.expected !== 2 || s.unexpected || s.skipped || s.flaky) { console.error(`expected 2 passed, got ${JSON.stringify(s)}`); process.exit(1); }
  ' "$TMP/dist.json" || fail "the carry-over browser test did not run both tests"
  echo "carry-over gate: the bundle${DIR:+ in $DIR} passed"
  ;;

--native)
  command -v swift >/dev/null 2>&1 || fail "swift is missing (the widget and watch seams lift real Swift)"
  command -v python3 >/dev/null 2>&1 || fail "python3 is missing"
  sh tools/check-widget-feed.sh || fail "the widget feed seam failed"
  sh tools/check-watch-feed.sh || fail "the watch feed seam failed"
  sh tools/check-widget-core.sh || fail "the widget's bundled core is stale or differs under JavaScriptCore"
  echo "carry-over gate: widget and watch seams passed"
  ;;

--server)
  command -v php >/dev/null 2>&1 || fail "php is missing (the widget_pull selection is PHP)"
  [ -f server/lib/widgetpull.php ] || fail "server/lib/widgetpull.php is missing"
  npx tsx tools/widget-pull-gate.mjs || fail "the server's widget_pull selection changes what core draws"
  echo "carry-over gate: the widget_pull selection passed"
  ;;
esac
