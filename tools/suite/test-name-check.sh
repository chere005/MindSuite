#!/bin/sh
# Proves the name check runs in a FRESH clone of the public repository with no setting made in that clone: the hooks refuse a
# commit, a message and a push that carry a needle, never print it, and still let clean work through. Disposable repositories,
# a synthetic needle, its own global Git config; the public address is rewritten to a local bare repository, so no network.
#
#   sh tools/suite/test-name-check.sh      exit 0 every case passed, 1 one failed
set -u
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_NAMESPACE MIND_NEEDLES MIND_NEEDLE_ALLOW MIND_NAMES_OPTIONAL MIND_NAMES_STRICT XDG_CONFIG_HOME
HERE=$(cd "$(dirname "$0")/../.." && pwd -P)
T=$(mktemp -d "${TMPDIR:-/tmp}/test-name-check.XXXXXX") && T=$(cd "$T" && pwd -P) || exit 1
trap 'rm -rf "$T"' EXIT INT TERM
export HOME="$T/home" GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL="$T/home/.gitconfig" AGENTSUITE_DIR="$T/agentsuite"
mkdir -p "$HOME/lists" "$AGENTSUITE_DIR/githooks"
printf '#!/bin/sh\ncat >/dev/null\nexit 0\n' > "$AGENTSUITE_DIR/githooks/pre-push"   # stands in for the quiet-CI hook
URL=https://github.com/chere005/MindSuite.git
NEEDLE=$(printf 'zqx%s' vornak)
printf '%s\n' "$NEEDLE" > "$HOME/lists/needles.txt"
git config --global user.name Tester
git config --global user.email tester@example.test
git config --global commit.gpgsign false
git config --global init.defaultBranch main
git config --global "url.$T/public.git.insteadOf" "$URL"

PASS=0; FAILS=0
ok() { PASS=$((PASS + 1)); echo "  ok   $1"; }
bad() { FAILS=$((FAILS + 1)); echo "  FAIL $1"; grep -Fiv "$NEEDLE" "$T/out" 2>/dev/null | head -n 8 | sed 's/^/        /'; }
# passes|refuses LABEL command...   (a refusal must also keep the needle out of its output)
passes() { l=$1; shift; if "$@" > "$T/out" 2>&1; then ok "$l"; else bad "$l"; fi; }
refuses() {
  l=$1; shift
  if "$@" > "$T/out" 2>&1; then bad "$l (it went through)"
  elif grep -Fiq "$NEEDLE" "$T/out"; then bad "$l (the output names the needle)"
  else ok "$l"; fi
}
tip() { git -C "$T/public.git" rev-parse --verify -q "refs/heads/${1:-main}"; }

# the public repository: the hooks and what they read, one clean commit
git init -q "$T/seed"
mkdir -p "$T/seed/tools/suite" "$T/seed/tools/githooks"
cp "$HERE"/tools/githooks/* "$T/seed/tools/githooks/"
for f in arm-name-check.sh check-names.sh python.sh placeholder-ids.txt; do cp "$HERE/tools/suite/$f" "$T/seed/tools/suite/"; done
: > "$T/seed/tools/suite/names-strict"
git -C "$T/seed" add -A && git -C "$T/seed" commit -q -m first
git clone -q --bare "$T/seed" "$T/public.git"

echo "before the machine is armed"
git clone -q "$URL" "$T/before"
refuses "--check says the hooks are off in a clone" sh "$T/before/tools/suite/arm-name-check.sh" --check
refuses "arming needs a needle list" sh "$T/before/tools/suite/arm-name-check.sh" "$T/none.txt"

echo "a fresh clone on an armed machine, nothing set in the clone"
passes "arming" sh "$T/before/tools/suite/arm-name-check.sh" "$HOME/lists/needles.txt"
passes "arming again" sh "$T/before/tools/suite/arm-name-check.sh" "$HOME/lists/needles.txt"
passes "a clone made before arming is covered too" sh "$T/before/tools/suite/arm-name-check.sh" --check
C="$T/fresh"
git clone -q "$URL" "$C"
[ -z "$(git -C "$C" config --local --get core.hooksPath)$(git -C "$C" config --local --get mindsuite.publicRemote)" ] &&
  ok "the clone itself sets neither core.hooksPath nor mindsuite.publicRemote" || bad "the clone was set up by hand"
passes "--check says they are on" sh "$C/tools/suite/arm-name-check.sh" --check
echo "a note about $NEEDLE" > "$C/note.txt"; git -C "$C" add note.txt
refuses "a commit with a name in a file" git -C "$C" commit -m note
git -C "$C" rm -q --cached note.txt; rm "$C/note.txt"
echo fine > "$C/fine.txt"; git -C "$C" add fine.txt
refuses "a commit with a name in its message" git -C "$C" commit -m "thanks $NEEDLE"
passes "a clean commit" git -C "$C" commit -m fine
passes "a clean push" git -C "$C" push -q origin main
[ "$(tip)" = "$(git -C "$C" rev-parse HEAD)" ] && ok "and it arrived" || bad "the clean push did not arrive"

echo "a name already committed (hooks skipped), as on 2026-12-20"
WAS=$(tip)
echo "a note about $NEEDLE" > "$C/note.txt"; git -C "$C" add note.txt; git -C "$C" commit -q --no-verify -m note
git -C "$C" rm -q note.txt; git -C "$C" commit -q --no-verify -m "remove the note"
refuses "a push whose files are clean but whose history is not" git -C "$C" push origin main
refuses "the same history as another branch" git -C "$C" push origin main:refs/heads/topic
git -C "$C" worktree add -q "$T/linked" -b linked
refuses "a push from a linked worktree" git -C "$T/linked" push origin linked
refuses "a push by address instead of remote name" git -C "$C" push "$URL" main
[ "$(tip)" = "$WAS" ] && [ -z "$(tip topic)$(tip linked)" ] && ok "nothing arrived" || bad "a refused push arrived"

echo "it cannot be skipped quietly"
git clone -q "$URL" "$T/nolist"
echo more > "$T/nolist/more.txt"; git -C "$T/nolist" add more.txt; git -C "$T/nolist" commit -q -m more
mv "$HOME/lists/needles.txt" "$HOME/lists/away.txt"
refuses "a push with the needle list missing" env MIND_NAMES_OPTIONAL=1 git -C "$T/nolist" push origin main
refuses "--check with the needle list missing" sh "$T/nolist/tools/suite/arm-name-check.sh" --check
mv "$HOME/lists/away.txt" "$HOME/lists/needles.txt"
git -C "$T/nolist" config core.hooksPath "$T/agentsuite/githooks"
refuses "--check when the clone's own core.hooksPath hides the hooks" sh "$T/nolist/tools/suite/arm-name-check.sh" --check

echo "other repositories are left alone"
git init -q "$T/other"; git -C "$T/other" remote add origin https://github.com/chere005/Another.git
[ -z "$(git -C "$T/other" config --get core.hooksPath)" ] && ok "no hooks path in a repository with another remote" || bad "another repository was armed"

echo
echo "name check tests: $PASS passed, $FAILS failed"
[ "$FAILS" = 0 ]
