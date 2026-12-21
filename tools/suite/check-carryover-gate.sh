#!/bin/sh
# Do the suite lanes stop at CalMind's carry-over gate before any app ships?
#
#   sh tools/suite/check-carryover-gate.sh
#
# Copies tools/suite/{dtp,deploy,plan}.sh into a scratch suite (a Git checkout on main with an origin) whose app
# lanes are stubs that only record being run, and whose CalMind/tools/carryover-gate.sh is a stub that records its
# arguments and exits STUB_GATE_RC. A red gate, or none, must end dtp.sh and deploy.sh non-zero with no lane run,
# for `all`, `CalMind` and `--only PlanMind` (with --dry-run, --quick and --full too); a green one lets the lanes
# run; --plan only prints. No network, no deploy, nothing of the machine's own is read.
set -e
MIND_DEPLOY_LOCK=off; export MIND_DEPLOY_LOCK   # never the real deploy lock
cd "$(dirname "$0")/../.."
TMP=$(mktemp -d "${TMPDIR:-/tmp}/gatecheck.XXXXXX")
trap 'rm -rf "$TMP"' EXIT
PASS=0; FAIL=0
ok()  { PASS=$((PASS + 1)); printf '  ok   %s\n' "$1"; }
bad() { FAIL=$((FAIL + 1)); printf '  FAIL %s\n' "$1"; }

S="$TMP/suite"; LOG="$TMP/calls"
mkdir -p "$S/tools/suite/node_modules/vitest" "$S/CalMind/tools" "$S/CalMind/server"
cp tools/suite/dtp.sh tools/suite/deploy.sh tools/suite/plan.sh "$S/tools/suite/"
: > "$S/tools/suite/node_modules/vitest/vitest.mjs"
lane() { printf '#!/bin/sh\necho "lane %s $*" >> "$CHECK_LOG"\n' "$1" > "$2"; chmod +x "$2"; }
for A in CalMind MealMind AcctMind PlanMind TaskMind ReadMind; do
  mkdir -p "$S/$A/tools"
  lane "$A dtp" "$S/$A/tools/dtp.sh"; lane "$A tdtp" "$S/$A/tools/tdtp.sh"
done
lane 'CalMind deploy' "$S/CalMind/server/deploy.sh"
for A in MealMind AcctMind ReadMind; do lane "$A deploy" "$S/$A/deploy.sh"; done
for A in PlanMind TaskMind; do lane "$A deploy" "$S/$A/tools/deploy.sh"; done
# The gate is untracked, so taking it away leaves the checkout clean (the pre-flight would refuse a dirty one first).
printf '/CalMind/tools/carryover-gate.sh\n/tools/suite/node_modules/\n' > "$TMP/exclude"
git -C "$S" init -q -b main
cp "$TMP/exclude" "$S/.git/info/exclude"
git -C "$S" add -A
git -C "$S" -c user.name=check -c user.email=check@example.invalid commit -qm scratch
git init -q --bare "$TMP/origin.git"
git -C "$S" remote add origin "$TMP/origin.git"
stub_gate() { printf '#!/bin/sh\necho "gate $*" >> "$CHECK_LOG"\nexit "${STUB_GATE_RC:-1}"\n' > "$S/CalMind/tools/carryover-gate.sh"; }

# run <gate rc|missing> <script> <args…>: the script's exit status in $RC, its calls in $CALLS, its output in $OUT.
run() {
  G=$1; SCRIPT=$2; shift 2
  : > "$LOG"
  if [ "$G" = missing ]; then rm -f "$S/CalMind/tools/carryover-gate.sh"; else stub_gate; fi
  RC=0
  OUT=$(cd "$S" && env -u MIND_DIR CHECK_LOG="$LOG" STUB_GATE_RC="$G" PRIVATE_TARGETS_FILE="$TMP/none" sh "tools/suite/$SCRIPT" "$@" 2>&1) || RC=$?
  CALLS=$(cat "$LOG")
}
no_lane() { case "$CALLS" in *lane*) return 1 ;; esac; }

for SCRIPT in dtp.sh deploy.sh; do
  for ARGS in "all" "CalMind" "--only PlanMind"; do
    case $SCRIPT in dtp.sh) EXTRA="--full" ;; deploy.sh) EXTRA="--dry-run --quick" ;; esac
    for MORE in "" "$EXTRA"; do
      # shellcheck disable=SC2086
      run 1 "$SCRIPT" $ARGS $MORE
      if [ "$RC" != 0 ] && no_lane && [ "$CALLS" = "gate --core" ]; then ok "$SCRIPT $ARGS $MORE: a red gate stops it before any lane"
      else bad "$SCRIPT $ARGS $MORE: red gate — status $RC, calls: $CALLS"; fi
      # shellcheck disable=SC2086
      run missing "$SCRIPT" $ARGS $MORE
      case "$OUT" in *"carryover-gate.sh is missing"*) MSG=1 ;; *) MSG=0 ;; esac
      if [ "$RC" != 0 ] && no_lane && [ "$MSG" = 1 ]; then ok "$SCRIPT $ARGS $MORE: no gate refuses before any lane"
      else bad "$SCRIPT $ARGS $MORE: missing gate — status $RC, calls: $CALLS"; fi
    done
  done
  run 0 "$SCRIPT" --only PlanMind
  if [ "$RC" = 0 ] && [ "$(printf '%s\n' "$CALLS" | head -1)" = "gate --core" ] && printf '%s\n' "$CALLS" | grep -q '^lane PlanMind '; then ok "$SCRIPT --only PlanMind: a green gate runs first, then the lane"
  else bad "$SCRIPT --only PlanMind: green gate — status $RC, calls: $CALLS"; fi
  run 0 "$SCRIPT" CalMind
  if [ "$RC" = 0 ] && [ "$(printf '%s\n' "$CALLS" | head -1)" = "gate --core" ] && printf '%s\n' "$CALLS" | grep -q '^lane CalMind ' && printf '%s\n' "$CALLS" | grep -q '^lane MealMind '; then ok "$SCRIPT CalMind: a green gate, then CalMind and MealMind"
  else bad "$SCRIPT CalMind: green gate — status $RC, calls: $CALLS"; fi
  run 1 "$SCRIPT" all --plan
  if [ "$RC" = 0 ] && [ -z "$CALLS" ]; then ok "$SCRIPT all --plan: prints the order, runs nothing"
  else bad "$SCRIPT all --plan — status $RC, calls: $CALLS"; fi
done

# The real gate takes no skip: no flag but its modes, no variable that skips.
G=CalMind/tools/carryover-gate.sh
if [ -f "$G" ] && ! grep -v '^[[:space:]]*#' "$G" | grep -Eq '\$\{?[A-Z_]*(SKIP|QUICK|GESTURES|NO_GATE|FORCE)'; then ok "$G reads no skip variable"
else bad "$G is missing or reads a skip variable"; fi
OUT=$(sh "$G" --skip 2>&1) && bad "$G --skip was accepted" || case "$OUT" in *"unknown argument"*) ok "$G refuses an unknown flag" ;; *) bad "$G --skip: $OUT" ;; esac
# desktop-release.yml's Windows job passes the pinned tree as D:\a\_temp\CalMindPin: a drive path is absolute.
for P in 'Z:\nowhere\CalMindPin' 'Z:/nowhere/CalMindPin'; do
  OUT=$(sh "$G" --core-of "$P" 2>&1) && bad "$G --core-of $P passed" || case "$OUT" in */Z:*) bad "$G --core-of $P was joined to the caller's directory: $OUT" ;; *) ok "$G --core-of $P stays absolute" ;; esac
done

echo "$PASS passed, $FAIL failed"
[ "$FAIL" = 0 ]
