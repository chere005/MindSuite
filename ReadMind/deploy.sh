#!/usr/bin/env bash
# Deploy ReadMind — one source tree onto three instances of the same host:
#
#   prod   /home/public/ReadMind        lib -> /home/protected/readmind-lib
#   test   /home/public/test/ReadMind   lib -> /home/protected/readmind-lib-test
#   dev    /home/public/dev/ReadMind    lib -> /home/protected/readmind-lib-dev
#
#   ./deploy.sh            -> TEST only (the safe default, suite-wide)
#   ./deploy.sh prod       -> production only
#   ./deploy.sh all        -> all three
#   ./deploy.sh --dry-run  -> say what would happen, change nothing
#   ./deploy.sh --quick    -> the rounded-corner check at five scales, not all twenty-two (tools/dtp.sh's, the fast lane)
#
# The instance split rides seancheren-site's .htaccess: test./dev. subdomains
# rewrite into /test/ and /dev/, so ReadMind only has to BE there. Data dirs
# (readmind-data{,-test,-dev}) are created web-writable and never synced —
# same one-way, no-delete, no-secrets rules as every deploy in the suite.
set -euo pipefail
cd "$(dirname "$0")"

CONF="deploy.conf"
# A machine with no login to the host deploys through its deploy lock, which scans what is sent. Used when the lock is on and
# there is no deploy.conf. Where the lock is comes from the untracked machine env, .local/machine.env or MIND_MACHINE_ENV
# (DEPLOY_LOCK_ON: the file that says it is on; DEPLOY_LOCK_PUSH: its push tool); without them there is no lock.
# MIND_DEPLOY_LOCK=off (the tests) turns it off.
lock_key() { [ "${MIND_DEPLOY_LOCK:-}" != off ] || return 0; _f=${MIND_MACHINE_ENV:-./.local/machine.env}; [ -f "$_f" ] || return 0
  ( . "$_f" >/dev/null 2>&1; eval "printf '%s' \"\${$1:-}\"" ) || :
}
LOCK_ON=$(lock_key DEPLOY_LOCK_ON); LOCK_PUSH=$(lock_key DEPLOY_LOCK_PUSH)
GATE=0
if [[ ! -f $CONF && -n $LOCK_ON && -e $LOCK_ON && $(command -v ssh) == /usr/bin/ssh ]]; then
  [[ -n $LOCK_PUSH ]] || { echo "the deploy lock is on but the machine env sets no DEPLOY_LOCK_PUSH" >&2; exit 1; }
  GATE=1
else
  [[ -f $CONF ]] || { echo "no $CONF — copy deploy.conf.sample and set HOST" >&2; exit 1; }
  # shellcheck disable=SC1090
  source "$CONF"
  [[ -n ${HOST:-} ]] || { echo "$CONF sets no HOST" >&2; exit 1; }
fi

MODE="test"; DRY=""; QUICK=""
# BatchMode everywhere: an ssh that wants to ask a question must FAIL, not
# wait — the first deploy hung ten silent minutes on exactly that. The flag
# set is the site deploy's proven -rLptzv, verbatim: openrsync (macOS) against
# the host's rsync wedged silently under --delete-excluded, so nothing here
# deletes; stale files are removed by hand the day one exists.
SSH="ssh -o BatchMode=yes -o ConnectTimeout=15"
for a in "$@"; do
  case "$a" in
    test|prod|all) MODE="$a" ;;
    --dry-run)     DRY="--dry-run" ;;
    --quick)       QUICK="--quick" ;;
    *) echo "unknown arg: $a" >&2; exit 1 ;;
  esac
done

echo "==> lint"
for f in public/*.php lib/*.php tools/*.php; do
  php -l "$f" >/dev/null || { echo "SYNTAX ERROR in $f" >&2; exit 1; }
done
echo "    all PHP OK."

# ROUNDED CORNERS, measured at every display scale and window size
# (tools/round-check.mjs; AgentSuite/rounded.md has the rule). The owner found
# stair-stepped pills on Windows at 125% after several UI passes had called the
# screens done (2026-12-22): nobody had looked at that scale, and no suite
# could. It runs before anything is sent, whichever instance is the target.
# --quick (dtp, the fast lane) measures the five scales and sizes that catch a
# thin outline; tdtp and a deploy by hand measure all twenty-two. The count is
# checked as well as the exit status: a run that measured nothing must not
# pass. A dry run sends nothing, so it measures nothing.
if [[ -z $DRY ]]; then
  if [[ -n $QUICK ]]; then echo "==> rounded corners at the five scales that catch a thin outline"
  else echo "==> rounded corners at every display scale"; fi
  R0=$(date +%s)
  RLOG=$(mktemp "${TMPDIR:-/tmp}/readmind-round.XXXXXX")
  if ! node tools/round-check.mjs $QUICK >"$RLOG" 2>&1; then
    echo "rounded-corner check failed — not deploying. A corner looks pixelated at some scale, or the check could not run:" >&2
    grep -E '^FAIL|^ +(top|bottom) (left|right): |^ +see: |Error|Timeout|not found|Cannot find|in use' "$RLOG" | tail -40 >&2 || true
    echo "full output: $RLOG" >&2
    exit 1
  fi
  RSAID=$(sed -n 's/^ok: 0 rounded-corner defects; \([1-9][0-9]*\) corners on \([1-9][0-9]*\) boxes measured in \([1-9][0-9]*\) views.*/\1 corners on \2 boxes in \3 views/p' "$RLOG" | tail -1)
  if [[ -z $RSAID ]]; then
    echo "the rounded-corner check exited 0 without saying that it measured a corner — not deploying" >&2
    echo "full output: $RLOG" >&2
    exit 1
  fi
  echo "    $RSAID, in $(( $(date +%s) - R0 ))s"
  rm -f "$RLOG"
fi

push() {  # $1 public dest, $2 lib dest, $3 data dir, $4 label
  echo "==> [$4] public/ -> $1  lib/ -> $2"
  if [[ $GATE == 1 ]]; then
    "$LOCK_PUSH" $DRY "readmind-$(tr '[:upper:]' '[:lower:]' <<< "$4")" public=public lib=lib
    return
  fi
  rsync -rLptzv $DRY -e "$SSH" --exclude '.DS_Store' public/ "$HOST:$1/"
  rsync -rLptzv $DRY -e "$SSH" --exclude '.DS_Store' lib/ "$HOST:$2/"
  [[ -n $DRY ]] && return 0
  # The data dir belongs to the web user; the deploy only makes sure it exists
  # and that both users can reach it. Never synced, never deleted.
  $SSH "$HOST" "mkdir -p $1 $2 $3 && chgrp -R web $3 2>/dev/null; chmod 2770 $3 2>/dev/null;
    find $1 $2 -type d -exec chmod a+rx {} + && find $1 $2 -type f -exec chmod a+r {} +"
}

case "$MODE" in
  test) push /home/public/test/ReadMind /home/protected/readmind-lib-test /home/protected/readmind-data-test TEST ;;
  prod) push /home/public/ReadMind      /home/protected/readmind-lib      /home/protected/readmind-data      PROD ;;
  all)
    push /home/public/ReadMind      /home/protected/readmind-lib      /home/protected/readmind-data      PROD
    push /home/public/test/ReadMind /home/protected/readmind-lib-test /home/protected/readmind-data-test TEST
    push /home/public/dev/ReadMind  /home/protected/readmind-lib-dev  /home/protected/readmind-data-dev  DEV
    ;;
esac
echo "==> Done ($MODE). Data dirs were not touched."
