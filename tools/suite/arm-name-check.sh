#!/bin/sh
# Turns the suite's hooks (tools/githooks: the name checks) on in EVERY clone of the public repository on this machine, the
# ones made later included. Git never runs hooks a clone brings along, and a setting per clone was forgotten once: a commit
# with private names reached the public main from a clone where nobody had set core.hooksPath (2026-12-20).
#
#   sh tools/suite/arm-name-check.sh [NEEDLES]   once per machine; safe to repeat. NEEDLES is this machine's needle list
#                                                (default: MIND_NEEDLES, else the path check-names.sh uses)
#   sh tools/suite/arm-name-check.sh --check     is it on in this clone? exit 0 yes (or not a clone of the public
#                                                repository), 1 no. tools/preflight.sh runs it.
#
# How: the global Git config includes one small file (includeIf hasconfig:remote.*.url, Git 2.36+) for repositories with a
# remote at the public address, and for no others. The file sets core.hooksPath to the clone's own tools/githooks and says
# where the needle list is. It never prints a needle.
set -eu
MIND_PWD=$(pwd -P)
cd "$(dirname "$0")/../.."
SLUG=chere005/MindSuite

if [ "${1:-}" = --check ]; then
  git config --get-regexp '^remote\..*\.url$' 2>/dev/null | grep -Eiq "github\.com(:[0-9]+)?[:/]$SLUG(\.git)?/?$" || exit 0
  hooks=$(git rev-parse --git-path hooks)
  for h in pre-commit commit-msg pre-push; do
    if [ ! -x "$hooks/$h" ] || ! cmp -s "$hooks/$h" "tools/githooks/$h"; then
      echo "the name check is off in this clone ($h is not tools/githooks/$h): run sh tools/suite/arm-name-check.sh" >&2
      git config --local --get core.hooksPath >/dev/null 2>&1 &&
        echo "  this clone sets its own core.hooksPath, which wins: git config --local --unset core.hooksPath" >&2
      exit 1
    fi
  done
  list=${MIND_NEEDLES:-$(git config --type=path --get mindsuite.needles || echo "$HOME/Library/Application Support/MindSuite/needles.txt")}
  [ -s "$list" ] || { echo "the name check has no needle list on this machine: see docs/PERSONAL-DATA.md" >&2; exit 1; }
  exit 0
fi

list=${1:-${MIND_NEEDLES:-$HOME/Library/Application Support/MindSuite/needles.txt}}
case "$list" in /*|[A-Za-z]:[/\\]*) ;; *) list=$MIND_PWD/$list ;; esac
[ -s "$list" ] || { echo "arm-name-check: no needle list there; build one first (docs/PERSONAL-DATA.md)" >&2; exit 2; }
inc=${XDG_CONFIG_HOME:-$HOME/.config}/mindsuite/hooks.gitconfig
mkdir -p "$(dirname "$inc")"
git config --file "$inc" core.hooksPath tools/githooks
git config --file "$inc" mindsuite.needles "$list"
for pat in "https://github.com/$SLUG" "https://*@github.com/$SLUG" "git@github.com:$SLUG" "ssh://git@github.com/$SLUG"; do
  for end in '' .git; do
    git config --global --replace-all "includeIf.hasconfig:remote.*.url:$pat$end.path" "$inc"
  done
done
echo "the name check is on in every clone of $SLUG on this machine"
