#!/bin/sh
# Exercise the real deploy modes in a scratch client. Every network/build executable is a local stub.
set -eu
MIND_DEPLOY_LOCK=off; export MIND_DEPLOY_LOCK   # never the real deploy lock
cd "$(dirname "$0")/.."
TMP=$(mktemp -d "${TMPDIR:-/tmp}/chef-targets.XXXXXX")
trap 'rm -rf "$TMP"' EXIT
FIXTURE="$TMP/client"
mkdir -p "$FIXTURE/tools" "$FIXTURE/app/src" "$FIXTURE/app/assets" "$FIXTURE/app/dist" "$TMP/bin"
cp deploy.sh "$FIXTURE/deploy.sh"
cp tools/python.sh "$FIXTURE/tools/python.sh"
printf '%s\n' 'SSH_DEST=fixture.invalid' > "$FIXTURE/deploy.conf"
printf '%s\n' "export const space = 'chef';" > "$FIXTURE/app/src/api.ts"
printf '%s\n' 'fixture' > "$FIXTURE/app/dist/favicon.ico"
printf '%s\n' 'fixture' > "$FIXTURE/tools/web.htaccess"
printf '%s\n' 'EXPO_PUBLIC_API_URL=https://seancheren.com/calmind/api/index.php' > "$FIXTURE/.env"
# The live site, as far as deploy.sh can ask it.
cat > "$TMP/bin/curl" <<'STUB'
#!/bin/sh
printf 'curl %s\n' "$*" >> "$CHEF_TARGET_LOG"
url=""; for a in "$@"; do case "$a" in http*) url=$a ;; esac; done
case " $* " in
  *'"action":"spaces"'*) printf '%s\n' '{"ok":true,"spaces":["chef"]}'; exit 0 ;;
esac
case "$url" in
  *)
    case " $* " in
      *' -o /dev/null '*) printf 200 ;;
      *) if [ -n "${CHEF_TARGET_WRONG_PAGE:-}" ]; then sed 's|<title>MealMind</title>|<title>CalMind</title>|' "$CHEF_TARGET_FIXTURE/app/dist/index.html"
         else cat "$CHEF_TARGET_FIXTURE/app/dist/index.html"; fi ;;
    esac ;;
esac
STUB
cat > "$TMP/bin/ssh" <<'STUB'
#!/bin/sh
printf 'ssh %s\n' "$*" >> "$CHEF_TARGET_LOG"
exit 0
STUB
cat > "$TMP/bin/npm" <<'STUB'
#!/bin/sh
printf 'npm %s\n' "$*" >> "$CHEF_TARGET_LOG"
case "$*" in
  'run export:web')
    printf 'export-env dotenv=%s api=%s\n' "${EXPO_NO_DOTENV:-missing}" "${EXPO_PUBLIC_API_URL:-}" >> "$CHEF_TARGET_LOG"
    mkdir -p app/dist/_expo/static/js/web
    printf '%s\n' '<!doctype html><head><title>MealMind</title><meta name="viewport" content="viewport-fit=cover"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"><link rel="manifest" href="manifest.webmanifest"><script src="_expo/static/js/web/index-fixture.js"></script></head><body>mealmind-bg navigator.serviceWorker.register</body>' > app/dist/index.html
    printf '%s\n' "const space = 'chef';" > app/dist/_expo/static/js/web/index-fixture.js ;;
esac
STUB
# The two-device check passes unless CHEF_TARGET_TWO says otherwise.
# The rounded-corner check answers for the scales it was asked for, unless CHEF_TARGET_ROUND says otherwise. Every other node call passes.
cat > "$TMP/bin/node" <<'STUB'
#!/bin/sh
printf 'node %s\n' "$*" >> "$CHEF_TARGET_LOG"
if [ "${1:-}" = tools/two-devices.mjs ]; then
  case "${CHEF_TARGET_TWO:-pass}" in
    fail)    echo 'FAILED: 13 two-device checks, 1 off.'; exit 1 ;;
    nothing) exit 0 ;;
    empty)   echo 'ok: 0 two-device checks, 0 off.'; exit 0 ;;
    *)       echo 'ok: 13 two-device checks, 0 off.'; exit 0 ;;
  esac
fi
[ "${1:-}" = tools/round-check.mjs ] || exit 0
case "${CHEF_TARGET_ROUND:-pass}" in
  fail)    echo 'FAILED: 1 of 14 scales passed; 900 corners measured.'; exit 1 ;;
  crash)   echo 'ok: 14 of 14 scales passed; 900 corners measured.'; echo 'ok: 3 of 3 scales passed; 900 corners measured.'; exit 1 ;;
  nothing) exit 0 ;;
  empty)   echo 'ok: 14 of 14 scales passed; 0 corners measured.'; echo 'ok: 3 of 3 scales passed; 0 corners measured.'; exit 0 ;;
  short)   echo 'ok: 2 of 2 scales passed; 900 corners measured.'; exit 0 ;;
  three)   echo 'ok: 3 of 3 scales passed; 900 corners measured.'; exit 0 ;;
esac
case " $* " in
  *' --only '*)  echo 'ok: 1 of 1 scales passed; 900 corners measured.' ;;
  *' --quick '*) echo 'ok: 3 of 3 scales passed; 900 corners measured.' ;;
  *)             echo 'ok: 14 of 14 scales passed; 900 corners measured.' ;;
esac
STUB
for cmd in npx rsync sips sleep; do
  cat > "$TMP/bin/$cmd" <<'STUB'
#!/bin/sh
printf '%s %s\n' "${0##*/}" "$*" >> "$CHEF_TARGET_LOG"
exit 0
STUB
  chmod +x "$TMP/bin/$cmd"
done
chmod +x "$TMP/bin/curl" "$TMP/bin/npm" "$TMP/bin/ssh" "$TMP/bin/node"
export CHEF_TARGET_FIXTURE="$FIXTURE" CHEF_TARGET_LOG="$TMP/calls"
PATH="$TMP/bin:$PATH"; export PATH
unset CHEF_GATES_PASSED EXPO_PUBLIC_API_URL CHEF_TARGET_WRONG_PAGE CHEF_TARGET_ROUND
PASS=0; FAIL=0
ok() { PASS=$((PASS+1)); printf '  ok   %s\n' "$1"; }
bad() { FAIL=$((FAIL+1)); printf '  FAIL %s\n' "$1"; cat "$TMP/output"; }
run() { : > "$CHEF_TARGET_LOG"; (cd "$FIXTURE" && sh deploy.sh "$@") > "$TMP/output" 2>&1; }
selected() { # <label> <origin> <root> <mode...>
  label=$1; origin=$2; root=$3; shift 3
  if run "$@" && grep -q "curl .*${origin}/calmind/api/index.php" "$CHEF_TARGET_LOG" &&
      grep -q "rsync .*fixture.invalid:${root}/" "$CHEF_TARGET_LOG"; then ok "$label"; else bad "$label"; fi
}
selected 'production is the default dry-run target' https://seancheren.com /home/public/MealMind --dry-run
if grep -q '^rsync .*--dry-run' "$CHEF_TARGET_LOG" && ! grep -q '^curl .*test.seancheren.com' "$CHEF_TARGET_LOG"; then ok 'production dry-run stays dry and never asks TEST'; else bad 'production dry-run mode'; fi
selected 'explicit TEST dry-run uses only the TEST root and API' https://test.seancheren.com /home/public/test/MealMind --test --dry-run
if grep -q '^rsync .*--dry-run' "$CHEF_TARGET_LOG" && ! grep -q 'https://seancheren.com/' "$CHEF_TARGET_LOG"; then ok 'TEST dry-run stays dry and never asks production'; else bad 'TEST dry-run mode'; fi
if grep -q '^export-env dotenv=1 api=$' "$CHEF_TARGET_LOG"; then ok 'web export disables dotenv so a local production override cannot enter TEST'; else bad 'web export dotenv guard'; fi
selected 'TEST deployment verifies the same TEST origin after transfer' https://test.seancheren.com /home/public/test/MealMind --test
if grep -q '^curl .*https://test.seancheren.com/MealMind/index.html' "$CHEF_TARGET_LOG" && ! grep -q 'https://seancheren.com/' "$CHEF_TARGET_LOG"; then ok 're-entrant TEST verification never falls back to production'; else bad 'TEST verification target'; fi
if ! grep -Eq -- '--delete|/home/protected/' "$CHEF_TARGET_LOG"; then ok 'TEST refresh never deletes files or touches protected data'; else bad 'TEST preserves data and prior files'; fi
selected 'explicit production deployment retains its target' https://seancheren.com /home/public/MealMind --yes-prod
for target in prod test; do
  if [ "$target" = test ]; then args=--test; origin=https://test.seancheren.com; else args=; origin=https://seancheren.com; fi
  if run $args --verify && grep -q "^curl .*${origin}/MealMind/index.html" "$CHEF_TARGET_LOG" && ! grep -Eq '^(npm|npx|node|rsync|ssh) ' "$CHEF_TARGET_LOG"; then ok "$target verification performs no build or transfer"; else bad "$target verification mode"; fi
done
if run --test --yes-prod; then bad 'conflicting instance flags are refused'; else ok 'conflicting instance flags are refused'; fi
if run; then bad 'production still requires explicit consent'; else ok 'production still requires explicit consent'; fi
if EXPO_PUBLIC_API_URL=https://seancheren.com/calmind/api/index.php run --test --dry-run; then bad 'TEST refuses an inherited production API override'; else
  if grep -q 'EXPO_PUBLIC_API_URL unset' "$TMP/output" && ! grep -Eq '^(npm|npx|node|rsync|ssh) ' "$CHEF_TARGET_LOG"; then ok 'TEST refuses an inherited production API override before any build or transfer'; else bad 'TEST inherited API override guard'; fi
fi
# sh keeps an assignment made in front of a FUNCTION call (POSIX), so the one above is still set.
unset EXPO_PUBLIC_API_URL
printf '%s\n' 'SSH_DEST=fixture.invalid' 'WEB_DEST=/home/public/MealMind' > "$FIXTURE/deploy.conf"
if run --test; then bad 'config cannot replace the guarded TEST destination'; else
  if ! grep -q '^rsync ' "$CHEF_TARGET_LOG"; then ok 'config cannot replace the guarded TEST destination'; else bad 'config destination guard'; fi
fi
printf '%s\n' 'SSH_DEST=fixture.invalid' > "$FIXTURE/deploy.conf"

export CHEF_TARGET_WRONG_PAGE=1
if run --yes-prod; then bad 'a wrong page at /MealMind/ stops the deploy'; else ok 'a wrong page at /MealMind/ stops the deploy'; fi
unset CHEF_TARGET_WRONG_PAGE

# ROUNDED CORNERS. The owner has reported pixelated corners again and again (2026-12-22), so nothing ships unmeasured.
corners() { # <label> <stops|goes on> <what the check does> <how it must be asked> <mode...>
  label=$1; want=$2; says=$3; asked=$4; shift 4
  if ( CHEF_TARGET_ROUND=$says; export CHEF_TARGET_ROUND; run "$@" ); then rc=0; else rc=$?; fi
  if [ "$(grep -c '^node tools/round-check.mjs' "$CHEF_TARGET_LOG")" != 1 ] || ! grep -qx "node tools/round-check.mjs$asked --jobs [0-9]*" "$CHEF_TARGET_LOG"; then bad "$label: the check was not asked for, once, as it should be"
  elif ! awk '/^npm run export:web$/{e=NR} /^node tools\/round-check.mjs/{r=NR} /^(rsync|ssh|push) /&&!u{u=NR} END{exit !(e && e<r && (!u || r<u))}' "$CHEF_TARGET_LOG"; then bad "$label: the check does not run on the new export before the upload"
  elif [ "$want" = 'goes on' ]; then if [ "$rc" = 0 ] && grep -q '^rsync ' "$CHEF_TARGET_LOG"; then ok "$label"; else bad "$label: it stopped"; fi
  elif [ "$rc" = 0 ] || grep -Eq '^(rsync|ssh|push) ' "$CHEF_TARGET_LOG"; then bad "$label: it went on"
  elif grep -q 'refusing: the rounded-corner check did not pass' "$TMP/output"; then ok "$label"; else bad "$label: it stopped, but not at the corner check"; fi
}
for mode in --yes-prod --test --dry-run '--test --dry-run'; do
  corners "a pixelated corner stops $mode"         stops fail ''         $mode
  corners "a pixelated corner stops $mode --quick" stops fail ' --quick' $mode --quick
done
corners 'a check that fails after printing a pass stops it'     stops crash   ''         --yes-prod
corners 'a check that says nothing stops it'                    stops nothing ''         --yes-prod
corners 'a check that says nothing stops --quick'               stops nothing ' --quick' --yes-prod --quick
corners 'a check that measured no corner stops it'              stops empty   ''         --yes-prod
corners 'two of the three quick scales are not enough'          stops short   ' --quick' --yes-prod --quick
corners 'the three quick scales are not enough for a full run'  stops three   ''         --yes-prod
corners 'smooth corners at every scale let it go on'            'goes on' pass ''         --yes-prod
corners 'smooth corners at three scales let --quick go on'      'goes on' pass ' --quick' --yes-prod --quick
# TWO DEVICES. A build that loses what was written on one of them goes nowhere.
for says in fail nothing empty; do
  for mode in --yes-prod '--yes-prod --quick' --test; do
    if ( CHEF_TARGET_TWO=$says; export CHEF_TARGET_TWO; run $mode ); then bad "a two-device check that says '$says' stops $mode"
    elif grep -Eq '^(rsync|ssh|push) ' "$CHEF_TARGET_LOG"; then bad "a two-device check that says '$says' stops $mode before the upload"
    elif grep -q 'refusing: the two-device check did not pass' "$TMP/output"; then ok "a two-device check that says '$says' stops $mode"
    else bad "a two-device check that says '$says' stops $mode: it stopped, but not there"; fi
  done
done
# dtp hands over to the quick deploy and tdtp to the full one, and set -e keeps the tag behind a deploy that passed.
if [ "$(grep -E '^ *\./deploy\.sh' tools/dtp.sh | sed 's/^ *//' | tr '\n' '|')" = './deploy.sh --yes-prod|./deploy.sh --yes-prod --quick|' ] &&
   grep -q '^set -e$' tools/dtp.sh && grep -q 'dtp\.sh" --full' tools/tdtp.sh; then ok 'dtp and tdtp go through deploy.sh, tdtp through all of it'; else : > "$TMP/output"; bad 'dtp and tdtp go through deploy.sh, tdtp through all of it'; fi

# The deploy lock's way: no deploy.conf, no ssh; the staged folder goes to the lock's push tool, both named by the machine env.
rm "$FIXTURE/deploy.conf" "$TMP/bin/ssh"
mkdir -p "$TMP/stages"; : > "$TMP/locked"
printf '%s\n' '#!/bin/sh' 'printf "push %s\n" "$*" >> "$CHEF_TARGET_LOG"' > "$TMP/lock-push"
chmod +x "$TMP/lock-push"
printf 'DEPLOY_LOCK_ON=%s\nDEPLOY_LOCK_PUSH=%s\n' "$TMP/locked" "$TMP/lock-push" > "$TMP/machine.env"
locked() { ( MIND_DEPLOY_LOCK=; MIND_MACHINE_ENV="$TMP/machine.env"; TMPDIR="$TMP/stages"; export MIND_DEPLOY_LOCK MIND_MACHINE_ENV TMPDIR; run "$@" ); }
if locked --test && grep -q '^push mealmind-test site=.*/home/public/test/MealMind$' "$CHEF_TARGET_LOG" && grep -q '^curl .*test.seancheren.com/MealMind/index.html' "$CHEF_TARGET_LOG"; then
  ok 'through the lock: TEST is pushed, then proven'; else bad 'through the lock: TEST'; fi
if locked --dry-run && grep -q '^push --dry-run mealmind-prod site=' "$CHEF_TARGET_LOG" && ! grep -q '^curl .*/MealMind/index.html' "$CHEF_TARGET_LOG"; then
  ok 'through the lock: a dry run stays dry'; else bad 'through the lock: dry run'; fi
if [ -z "$(ls -A "$TMP/stages")" ]; then ok 'through the lock: nothing is left behind'; else bad 'through the lock: a stage was left behind'; fi

printf '%s\n' "$PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
