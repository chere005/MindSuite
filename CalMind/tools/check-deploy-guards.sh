#!/bin/sh
# Do the deploy scripts' guards still refuse what they claim to refuse?
#
# Every check here works by BREAKING a copy of the real script and watching it
# stop — never by reading it. Two of the gates this repo shipped could not
# fail at all: the PHP lint piped every file through one grep and ended in
# `|| true` (so the pipeline's status was grep's, which SUCCEEDS when it finds
# an error), and the post-gate bundle check read the bundle name but never
# captured one to compare it against. Both printed reassuring output for
# months. So: no assertion here passes unless the tampered copy exits non-zero.
#
# Nothing here needs SSH_DEST, credentials or a network — the guards run
# before deploy.conf is read, deliberately, so this is runnable by anyone. The
# cases that must get PAST that read (the bare run, the lint, typecheck and
# carry-over gates) read a placeholder deploy.conf in $TMP, never the real
# one: they pass on a checkout that has none, and never name the real host.
#
#   sh tools/check-deploy-guards.sh
set -e
MIND_DEPLOY_LOCK=off; export MIND_DEPLOY_LOCK   # never the real deploy lock
cd "$(dirname "$0")/.."

TMP=$(mktemp -d "${TMPDIR:-/tmp}/deployguards.XXXXXX")
trap 'rm -rf "$TMP" server/_guardcheck-*.sh' EXIT
PASS=0; FAIL=0
printf 'SSH_DEST="guardcheck@ssh.invalid"\n' > "$TMP/deploy.conf"
# Every copy reads that placeholder instead of server/deploy.conf.
CONF_SED="s|\./server/deploy\.conf|$TMP/deploy.conf|g; s|server/deploy\.conf|$TMP/deploy.conf|g"
ok()  { PASS=$((PASS+1)); printf '  \033[32m✓\033[0m %s\n' "$1"; }
bad() { FAIL=$((FAIL+1)); printf '  \033[31m✗\033[0m %s\n' "$1"; }

# A tampered copy has to live in server/, because every script does
# `cd "$(dirname "$0")/.."` to find the repo.
#
# EVERY copy also has its ssh and rsync calls replaced with echo. This is not
# belt-and-braces: the point of each case is that a guard has been removed, so
# the copy WILL reach the transfer step whenever the check is doing its job and
# finding a real hole. The first version of this file did not do it, and the
# run that proved the --yes consent gate works — by removing the consent gate —
# went on to rsync the real files to the production well-known dir. Identical
# bytes, so nothing served changed; it was still a production write from a test.
# A test harness must not be one bug away from the thing it is testing.
try() { # try <label> <sed expr> <script> <args...>
  label="$1"; expr="$2"; script="$3"; shift 3
  copy="server/_guardcheck-$$.sh"
  sed -e "$expr" \
      -e 's|^\( *\)ssh |\1echo "   [guardcheck] would ssh: " |' \
      -e 's|^\( *\)rsync |\1echo "   [guardcheck] would rsync: " |' \
      -e "$CONF_SED" \
      "server/$script" > "$copy"
  chmod +x "$copy"
  if "./$copy" "$@" >"$TMP/out" 2>&1; then
    bad "$label — it RAN (exit 0); the guard did not fire"
    sed -n '1,4p' "$TMP/out" | sed 's/^/      /'
  else
    ok "$label"
  fi
  rm -f "$copy"
}

echo "deploy-test.sh — destinations"
try "refuses the site root"                 's|^WEB_DEST=.*|WEB_DEST="/home/public"|'            deploy-test.sh --dry-run --no-web
try "refuses the live PHP suite's /calmind" 's|^WEB_DEST=.*|WEB_DEST="/home/public/calmind"|'    deploy-test.sh --dry-run --no-web
try "refuses the suite's /dev/calmind"      's|^WEB_DEST=.*|WEB_DEST="/home/public/dev/calmind"|' deploy-test.sh --dry-run --no-web
try "refuses a stray web destination"       's|^WEB_DEST=.*|WEB_DEST="/home/public/somewhere"|'  deploy-test.sh --dry-run --no-web
try "refuses a lib outside the instance"    's|^LIB_DEST=.*|LIB_DEST="/home/protected/lib"|'     deploy-test.sh --dry-run --no-web

echo "deploy-prod.sh — destination and consent"
try "refuses a DEST that is not well-known" 's|^DEST=.*|DEST="/home/public"|'                    deploy-prod.sh --dry-run
# The bare form must refuse: this one is about argv, so the copy is unmodified.
try "refuses to run without --yes"          's|^#unchanged$|#unchanged|'                         deploy-prod.sh

echo "deploy.sh — targets, consent and the path table"
# The multi-destination lane (2026-08-20). deploy-prod.sh's header argued that
# a mode flag is one typo away from choosing production; these are the checks
# that make the typo have to be a different, deliberate typo.
try "refuses prod without --yes-prod"        's|^#unchanged$|#unchanged|'                         deploy.sh prod --dry-run --no-web
try "refuses an unknown instance"            's|^#unchanged$|#unchanged|'                         deploy.sh staging --dry-run --no-web
try "refuses a prod row aimed at the root"   's|WEB_DEST="/home/public/calmind" ;;|WEB_DEST="/home/public" ;;|' deploy.sh prod --yes-prod --dry-run --no-web
try "refuses a table row that moved"         's|WEB_DEST="/home/public/dev/calmind" ;;|WEB_DEST="/home/public/test/calmind" ;;|' deploy.sh dev --dry-run --no-web
try "refuses a lib outside its instance"     's|LIB_DEST="/home/protected/calmind-prod/lib"|LIB_DEST="/home/protected/lib"|' deploy.sh prod --yes-prod --dry-run --no-web

# …and the bare form must be TEST, which is the one case here that has to
# SUCCEED to prove anything. Checked by reading what it announces, since a
# neutered copy gets all the way through.
#
# The copy skips the typechecks and the core and server suites, the same way
# it skips ssh and rsync. They prove nothing about WHICH instance a bare run
# aims at, and they are not being skipped anywhere that counts: test:dev runs
# them itself, and the real deploy runs them again on the tree it ships. Left
# in, they made one test:dev run the server suite a third time — and a red
# suite failed THIS case as "did not announce test alone", a wrong reason. A
# sed that stops matching after an edit to deploy.sh only runs the real
# suites here again: slower, never weaker. The lint stays; it is sub-second.
copy="server/_guardcheck-bare-$$.sh"
sed -e 's|^\( *\)ssh |\1echo "   [guardcheck] would ssh: " |' \
    -e 's|^\( *\)rsync |\1echo "   [guardcheck] would rsync: " |' \
    -e "$CONF_SED" \
    -e 's|^npm run test:core .*|: # suites skipped in the guard copy|' \
    -e 's|^php server/tools/test.php .*|: # suites skipped in the guard copy|' \
    -e 's|if ! npx tsc --noEmit -p "\$P"|if ! true|' \
    server/deploy.sh > "$copy"
chmod +x "$copy"
if "./$copy" --dry-run --no-web --no-gestures >"$TMP/bare" 2>&1 && grep -q '==> targets: test$' "$TMP/bare"; then
  ok "a bare run is the test instance"
else
  bad "a bare run did not announce test alone — check $TMP/bare"
fi
rm -f "$copy"

echo "deploy-test.sh — the PHP lint gate"
# The gate that could not fail. Break a real file, in a copy of the tree the
# script lints, and require the deploy to stop.
cp server/lib/store.php "$TMP/store.php"
printf '<?php\nthis is not php {{{\n' > server/lib/store.php
# Through a copy like the rest: transfers stubbed, the placeholder deploy.conf.
gate_copy() { # gate_copy <script> <copy>
  sed -e 's|^\( *\)ssh |\1echo "   [guardcheck] would ssh: " |' \
      -e 's|^\( *\)rsync |\1echo "   [guardcheck] would rsync: " |' \
      -e "$CONF_SED" "server/$1" > "$2"
  chmod +x "$2"
}
copy="server/_guardcheck-lint-$$.sh"; gate_copy deploy-test.sh "$copy"
if "./$copy" --dry-run --no-web >"$TMP/lint" 2>&1; then
  bad "a PHP syntax error still deploys"
else
  grep -q 'not deploying' "$TMP/lint" && ok "a PHP syntax error stops the deploy" \
    || bad "it stopped, but not at the lint gate — check $TMP/lint"
fi
cp "$TMP/store.php" server/lib/store.php
rm -f "$copy"

echo "deploy-test.sh — the core typecheck gate"
# vitest strips types without checking them, so the suite is green against a
# fixture whose shape no client could ever write. tsc is the only thing that
# sees that, and until this gate existed nothing ran tsc — it had drifted to
# six errors unnoticed. Same method as the lint above: break the real tree,
# require the deploy to stop, put it back.
# REFUSE IF THE PROBE IS ALREADY THERE. A previous run that died between the
# append and the restore leaves the line in place — and then THIS run copies
# the already-broken file to $TMP as its "original" and faithfully restores
# the break at the end. It happened (2026-08-21): the probe survived into the
# shared tree and would have failed the other session's typecheck for a reason
# nothing here named. Two sessions share this repo, so a tool that can leave a
# type error behind has to say so rather than tidy it away silently.
if grep -q '_guardcheckProbe' packages/core/src/types.ts; then
  echo "packages/core/src/types.ts already carries a guardcheck probe — an earlier run" >&2
  echo "did not restore it. Remove the line (git checkout -- packages/core/src/types.ts)" >&2
  echo "and run this again." >&2
  exit 1
fi
cp packages/core/src/types.ts "$TMP/types.ts"
printf '\nconst _guardcheckProbe: number = "not a number";\n' >> packages/core/src/types.ts
copy="server/_guardcheck-tsc-$$.sh"; gate_copy deploy-test.sh "$copy"
if "./$copy" --dry-run --no-web >"$TMP/tsc" 2>&1; then
  bad "a core TYPE error still deploys"
else
  grep -q 'typecheck failed' "$TMP/tsc" && ok "a core type error stops the deploy" \
    || bad "it stopped, but not at the typecheck gate — check $TMP/tsc"
fi
cp "$TMP/types.ts" packages/core/src/types.ts
rm -f "$copy"

echo "carry-over gate — a broken rule stops every deploy path"
# CalMind's most critical feature (packages/mind-core/src/day.ts, CARRY-OVER).
# Break the real rule — overdue reminders no longer carried onto today — and
# require the gate, and every deploy copy on every flag that could skip a
# browser test, to stop before any ssh or rsync. Same refusal as the types.ts
# probe above if an earlier run left the break behind.
DAY=../packages/mind-core/src/day.ts
CARRY_LINE='  const late = !!p.due && p.due < today && date === today;'
if grep -q '_guardcheckCarry' "$DAY"; then
  echo "$DAY already carries a guardcheck probe — an earlier run did not restore it." >&2
  echo "Remove it (git checkout -- packages/mind-core/src/day.ts) and run this again." >&2
  exit 1
fi
if ! grep -qxF "$CARRY_LINE" "$DAY"; then
  bad "the carry-over line moved in day.ts — update this probe (it must be able to break the rule)"
else
  cp "$DAY" "$TMP/day.ts"
  trap 'cp "$TMP/day.ts" "$DAY"; rm -rf "$TMP" server/_guardcheck-*.sh' EXIT
  sed "s|^$CARRY_LINE\$|  const late = false; // _guardcheckCarry|" "$TMP/day.ts" > "$DAY"
  grep -q '_guardcheckCarry' "$DAY" || bad "the probe did not apply"

  if sh tools/carryover-gate.sh --core >"$TMP/gate" 2>&1; then
    bad "carryover-gate.sh --core PASSED with carry-over broken"
  else
    grep -q 'carry-over gate' "$TMP/gate" && ok "carryover-gate.sh --core fails when carry-over breaks" \
      || bad "it failed, but not saying why — check $TMP/gate"
  fi

  # Each copy keeps the gate and drops only what proves nothing here (as the
  # bare-run copy above): the suites, the typecheck, the transfers.
  gate_try() { # gate_try <label> <script> <args...>
    label="$1"; script="$2"; shift 2
    copy="server/_guardcheck-carry-$$.sh"
    sed -e 's|^\( *\)ssh |\1echo "   [guardcheck] would ssh: " |' \
        -e 's|^\( *\)rsync |\1echo "   [guardcheck] would rsync: " |' \
        -e "$CONF_SED" \
        -e 's|^npm run test:core .*|: # suites skipped in the guard copy|' \
        -e 's|^php server/tools/test.php .*|: # suites skipped in the guard copy|' \
        -e 's|if ! npx tsc --noEmit -p "\$P"|if ! true|' \
        "server/$script" > "$copy"
    chmod +x "$copy"
    if "./$copy" "$@" >"$TMP/carry" 2>&1; then
      bad "$label — it RAN (exit 0) with carry-over broken"
    elif grep -q '\[guardcheck\] would' "$TMP/carry"; then
      bad "$label — it stopped, but only after an ssh/rsync — check $TMP/carry"
    elif ! grep -q 'carry-over gate failed' "$TMP/carry"; then
      bad "$label — it stopped, but not at the carry-over gate — check $TMP/carry"
    else
      ok "$label"
    fi
    rm -f "$copy"
  }
  gate_try "deploy.sh --quick stops"                 deploy.sh --dry-run --quick
  gate_try "deploy.sh --no-gestures stops"           deploy.sh --dry-run --no-gestures
  gate_try "deploy.sh --no-web stops"                deploy.sh --dry-run --no-web --no-gestures
  gate_try "deploy.sh prod+test --quick stops"       deploy.sh prod test --yes-prod --dry-run --quick
  gate_try "deploy-test.sh --quick stops"            deploy-test.sh --dry-run --quick
  gate_try "deploy-test.sh --no-web stops"           deploy-test.sh --dry-run --no-web --no-gestures

  cp "$TMP/day.ts" "$DAY"
  trap 'rm -rf "$TMP" server/_guardcheck-*.sh' EXIT

  # With the rule whole but the gate script gone, the deploy refuses too: a
  # missing gate is a failure, never a pass.
  copy="server/_guardcheck-nogate-$$.sh"
  sed -e 's|tools/carryover-gate\.sh|tools/_guardcheck-missing-gate.sh|g' \
      -e 's|^\( *\)ssh |\1echo "   [guardcheck] would ssh: " |' \
      -e 's|^\( *\)rsync |\1echo "   [guardcheck] would rsync: " |' \
      -e "$CONF_SED" \
      -e 's|^npm run test:core .*|: # suites skipped in the guard copy|' \
      -e 's|^php server/tools/test.php .*|: # suites skipped in the guard copy|' \
      -e 's|if ! npx tsc --noEmit -p "\$P"|if ! true|' \
      server/deploy.sh > "$copy"
  chmod +x "$copy"
  if "./$copy" --dry-run --no-web --no-gestures >"$TMP/nogate" 2>&1; then
    bad "deploy.sh RAN with its carry-over gate script missing"
  elif grep -q '\[guardcheck\] would' "$TMP/nogate"; then
    bad "deploy.sh with no gate script stopped only after an ssh/rsync — check $TMP/nogate"
  elif ! grep -q 'carry-over gate failed' "$TMP/nogate"; then
    bad "deploy.sh with no gate script stopped, but not at the carry-over gate (no server/deploy.conf?) — check $TMP/nogate"
  else
    ok "deploy.sh refuses when the gate script is missing"
  fi
  rm -f "$copy"
fi

echo "rounded corners — a quick release measures them too"
# The owner has reported pixelated corners again and again (2026-12-22), so the fast lane may not skip the check. An npx that
# passes everything except the rounded-corner run stands in for the browser; the export and the suites are proven elsewhere.
mkdir -p "$TMP/bin"
cat > "$TMP/bin/npx" <<'NPX'
#!/bin/sh
case "$*" in
  *playwright.round.config.ts*) echo "ROUND ${CALMIND_ROUND:-all}" >> "$GUARD_CALLS"; echo "$GUARD_ROUND_SAYS"; exit "$GUARD_ROUND_RC" ;;
esac
exit 0
NPX
chmod +x "$TMP/bin/npx"
round_try() { # round_try <label> <stops|runs> <rc> <what the check prints> <script> <args...>
  label="$1"; want="$2"; rc="$3"; says="$4"; script="$5"; shift 5
  copy="server/_guardcheck-round-$$.sh"
  sed -e 's|^\( *\)ssh |\1echo "   [guardcheck] would ssh: " |' \
      -e 's|^\( *\)rsync |\1echo "   [guardcheck] would rsync: " |' \
      -e "$CONF_SED" \
      -e 's|^npm run test:core .*|: # suites skipped in the guard copy|' \
      -e 's|^php server/tools/test.php .*|: # suites skipped in the guard copy|' \
      -e 's|^  npm run export:web$|  : # exported already|' \
      -e 's|sh tools/carryover-gate.sh --[a-z]*|true|' \
      "server/$script" > "$copy"
  chmod +x "$copy"; : > "$TMP/calls"
  if PATH="$TMP/bin:$PATH" GUARD_CALLS="$TMP/calls" GUARD_ROUND_RC="$rc" GUARD_ROUND_SAYS="$says" "./$copy" "$@" >"$TMP/round" 2>&1; then ran=0; else ran=$?; fi
  if ! grep -qx 'ROUND quick' "$TMP/calls"; then
    bad "$label — the rounded-corner check was never asked for — check $TMP/round"
  elif [ "$want" = runs ]; then
    if [ "$ran" = 0 ]; then ok "$label"; else bad "$label — it stopped (exit $ran) — check $TMP/round"; fi
  elif [ "$ran" = 0 ]; then
    bad "$label — it RAN (exit 0)"
  elif grep -q '\[guardcheck\] would' "$TMP/round"; then
    bad "$label — it stopped, but only after an ssh/rsync — check $TMP/round"
  elif ! grep -q 'rounded-corner check failed' "$TMP/round"; then
    bad "$label — it stopped, but not at the rounded-corner check — check $TMP/round"
  else
    ok "$label"
  fi
  rm -f "$copy"
}
if [ -f apps/app/dist/index.html ]; then
  round_try "deploy.sh --quick stops on a pixelated corner"           stops 1 "  1 failed" deploy.sh --dry-run --quick
  round_try "deploy.sh prod+test --quick stops on it too"             stops 1 "  1 failed" deploy.sh prod test --yes-prod --dry-run --quick
  round_try "deploy.sh --quick stops when the check measured nothing" stops 0 ""           deploy.sh --dry-run --quick
  round_try "deploy-test.sh --quick stops on a pixelated corner"      stops 1 "  1 failed" deploy-test.sh --dry-run --quick
  round_try "deploy.sh --quick goes on when every corner is smooth"   runs  0 "  3 passed (20s)" deploy.sh --dry-run --quick
else
  bad "no export to test the rounded-corner step with (npm run export:web)"
fi

echo
echo "────────────────────────────────"
echo "$PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] || exit 1
