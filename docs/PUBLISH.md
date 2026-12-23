# Publishing MindSuite

The public repository is a NEW GitHub repository whose whole history is one root commit with a neutral identity. The
current private repository is renamed `MindSuite-history`, stays private, and is never made public or force-pushed.
Nothing here deploys an app. Commands run from the root of the clean checkout unless a step says otherwise.

`[agent]` steps are local, scripted and rehearsed by `sh tools/publish/test-publish.sh`. `[owner]` steps need the
owner's GitHub login or a secret only the owner holds; the `gh` lines are the owner's commands and were not run by the
rehearsal. Placeholders: `OWNER` is the GitHub handle (the publisher identity, allowed by decision), `W` a scratch
directory outside every repository.

## Never

- `git push --mirror`, `--all` or `--tags` from any MindSuite checkout, to any remote.
- Pushing `main`, a work branch, an old tag or a `<App>/legacy/<version>` marker tag to the public remote.
- Making `MindSuite-history` or any `<App>-legacy` repository public.
- A commit made with this machine's identity after the root exists (step 9).

## 1. Preconditions `[agent]`

All of these must hold on `main` before the root is made. `squash-reroot.sh` itself checks only the strict marker, the
versions its tags claim, and that the identity and messages are name-free; the rest is yours to run.

```
sh tools/suite/check-names.sh tree            # 0, strict (tools/suite/names-strict is committed)
sh tools/suite/check-names.sh literals        # 0
sh tools/suite/check-personal-data.sh         # "N value(s) ..., N digest(s) ..., 0 finding(s)" with N > 0 for both
test -f tools/suite/names-strict              # the strict flip is committed
sh tools/preflight.sh                          # green; then the full suite once, logs under ~/GIT/mono-evidence/N7/
python3 ~/GIT/AgentSuite/tools/check-workflows.py .   # "6 workflow(s) follow the quiet-CI contract"
git remote                                     # prints nothing: the checkout has no remote yet
```

The version files must already be at the last release shipped before this repository existed (section "Version sync"),
because the root's markers are checked against them.

## 2. Local files that are not in git and must be on the publishing machine

Without them the scans cannot run, and they exit 2 (nothing is claimed) rather than pass.

| File | Used by | If it is missing |
| --- | --- | --- |
| `.local/personal-data.sha256` at the suite root (in the checkout that runs the scan, or the main checkout a worktree hangs off) | `check-personal-data.sh`, `public-scan.sh` | copy it; it is never committed (a tracked digest list is a dictionary oracle) |
| `~/Library/Application Support/MindSuite/needle-allow.sha256` | `check-names.sh` | copy it: it holds the allowlist lines (lockfile integrity hashes, the domain token, copyright and author lines) that keep the scan at zero |
| `~/Library/Application Support/MindSuite/personal-allow.sha256` (optional) | `check-personal-data.sh`, `public-scan.sh` | copy it if a published repo relies on it (path-scoped false positives, such as dictionary words); without it those lines fail |
| `~/Library/Application Support/MindSuite/needles.txt` (mode 600) | `check-names.sh` | rebuild: `sh tools/suite/needles-init.sh` |
| `.local-scrub-rules-usernames.txt` and `.local-scrub-rules.txt` in the old checkout root (or `MIND_SCRUB_DIR`) | `needles-init.sh` | copy them BEFORE the old checkout is deleted: the needle list cannot be rebuilt without them |
| `<App>/.local/machine.env` for AcctMind, CalMind, MealMind, PlanMind, TaskMind, and each app's `deploy.conf` (CalMind: `server/deploy.conf`) | `check-personal-data.sh` compares every tracked byte with their values | copy them from the old checkout; the clean checkout has none, so its machine-value rule reads 0 values until they are there |
| `.private-targets` (optional) | the lanes | only if private lane targets are used |

Check: `sh tools/suite/check-personal-data.sh` must print `... compared, N digest(s) from 1 local hash list(s), 0 finding(s)`
with the first N above zero.

## 3. Make the root `[agent]`

The clean repository's own history (the commits since its first root) exists nowhere else: the renamed old repository
holds the older history only. Keep a bundle of it before the root replaces `main`:

```
mkdir -p "$HOME/MindSuiteMigrationBackup/$(date +%F)"
git bundle create "$HOME/MindSuiteMigrationBackup/$(date +%F)/MindSuite-clean-pre-publish.bundle" --all
```

The 2026-11-12 publication ran (CoreMind has since been folded into the suite root, and `squash-reroot.sh` no longer
takes a CoreMind marker):

```
sh tools/publish/squash-reroot.sh \
  --marker AcctMind/0.62.0 --marker CalMind/1.62.0 --marker MealMind/1.39.0 --marker CoreMind/1.32.0 \
  --marker PlanMind/0.28.0 --marker ReadMind/0.5.0 --marker TaskMind/0.1.0 \
  --export "$W/export.git"
```

The versions above are the ones the tree must carry; the script refuses a marker that differs (CalMind: its
`apps/app/app.json`). It writes:

- branch `public-main`: one commit, no parent, the tree of `main` byte for byte, author, committer and tagger
  `MindSuite <noreply@users.noreply.github.com>` (override with `PUBLISH_NAME` / `PUBLISH_EMAIL`; the email must be a
  noreply address and must differ from this machine's git identity), UTC timestamp, message
  `MindSuite: initial public commit`. The global and system git config are switched off for every call that makes an
  object, so the machine's identity, signing key and hooks never reach it.
- the identity and messages are checked with `check-names.sh message` first; no needle list means exit 2 and nothing is created.
- one local annotated marker tag `<App>/legacy/<version>` per `--marker`. The release lanes read it as "this version is
  taken" (they bump past it; ReadMind derives its next version from it). The Release workflows' tag filters
  (`<App>/<x.y.z>*`) do not match it, and it is never exported or pushed.
- no old tag is carried: the seed tags `<App>/<version>` point into the old history and stay behind. `--tag APP/X.Y.Z`
  would add a real release tag on the root, which starts that app's Release workflow when pushed; the default is none,
  because each app's lane creates the tag of its first release.
- `--export DIR`: a bare repository holding exactly what step 5 pushes: `refs/heads/main` and any `--tag` tags.
- the N7 acceptance, locally: one commit, same tree, no parent, neutral lines.

It refuses to run in a repository that has a remote, and a rehearsal on a scratch clone passes `--rehearsal` to accept a
tree that has no `names-strict` marker yet (never publish that root).

## 4. Scan what would be pushed `[agent]`

```
sh tools/publish/public-scan.sh --from "$W/export.git" --expect-commits 1
```

Exit 0 and `RESULT: clean in every class` are required. Counts only; `--list` adds the checkers' masked file:line lines.
Classes: `refs` (any ref but `refs/heads/main`, the release tags `<App>/x.y.z` and the `<App>-updates` feed tags, unless `--expect-ref` names the list), `shape`, `identity` (name and email of every author, committer and
tagger), `history` (every commit message, ref name, tag object, path name and blob), `tree` and `literals` at HEAD, and
`personal` (check-personal-data over every blob). It always uses the checkers of this checkout, in strict mode.

## 5. GitHub, owner only `[owner]`

Rename first: creating a repository under a name that was renamed away replaces GitHub's redirect from the old name.

```
gh repo rename MindSuite-history --repo OWNER/MindSuite --yes     # stays private
gh repo view OWNER/MindSuite-history --json visibility -q .visibility          # PRIVATE
gh repo create OWNER/MindSuite --private                           # no README, licence, .gitignore or template
gh repo view OWNER/MindSuite --json visibility,defaultBranchRef -q .visibility # PRIVATE
```

Actions secrets and variables do not move. No workflow reads an Apple secret any more (the Tauri Release workflows that did were
retired with the Tauri shells; MindSuite Desktop and the CalMind desktop app sign and notarize their Mac halves locally, and `desktop-release.yml` and
`calmind-desktop-release.yml` need only the automatic `GITHUB_TOKEN`). The names, kept for history only; a value would come from the owner's Apple developer account or keychain,
entered at the prompt, never on a command line, in a file or in a chat:

```
gh secret set APPLE_CERTIFICATE            --repo OWNER/MindSuite
gh secret set APPLE_CERTIFICATE_PASSWORD   --repo OWNER/MindSuite
gh secret set APPLE_SIGNING_IDENTITY       --repo OWNER/MindSuite
gh secret set APPLE_ID                     --repo OWNER/MindSuite
gh secret set APPLE_NOTARIZATION_PASSWORD  --repo OWNER/MindSuite
gh secret set APPLE_TEAM_ID                --repo OWNER/MindSuite
gh secret list --repo OWNER/MindSuite      # the six names
```

## 6. First push `[agent]`, after step 5

The release lanes push to a remote named `origin` (`git push --atomic origin main refs/tags/<tag>`; MindSuite Desktop's release
tools), so the new repository is `origin` from the start.

```
git remote add origin https://github.com/OWNER/MindSuite.git
git config --add mindsuite.publicRemote origin
git push origin public-main:refs/heads/main
```

The pre-push hook (`tools/githooks/pre-push`) runs first because the remote is listed as public: AgentSuite's workflow
check, then `check-names.sh history public-main` over the whole ancestry with no skip when the needle list is missing,
and it refuses any remote ref outside the patterns in "Lanes and the public remote". Exactly one ref, one commit, no
tag is pushed.

## 7. Scan the pushed mirror while it is still private `[owner]` then `[agent]`

```
gh repo clone OWNER/MindSuite "$W/pub" -- --mirror
sh tools/publish/public-scan.sh --mirror "$W/pub" --expect-commits 1       # RESULT: clean in every class
git -C "$W/pub" for-each-ref --format='%(refname)'                          # exactly: refs/heads/main
gh api 'repos/OWNER/MindSuite/commits?per_page=5' -q length                 # 1
```

GitHub-side text (counts only, through the same checker):

```
{ gh api repos/OWNER/MindSuite --jq '.description, (.topics | join(" ")), .homepage'
  gh label list --repo OWNER/MindSuite --json name,description --jq '.[] | .name, .description'
  gh api repos/OWNER/MindSuite/releases --paginate --jq '.[] | .name, .tag_name, .body, (.assets[].name)'
  gh api 'repos/OWNER/MindSuite/issues?state=all&per_page=100' --paginate --jq '.[] | .title, .body'
  gh api repos/OWNER/MindSuite/actions/workflows --jq '.workflows[].name'
  gh api 'repos/OWNER/MindSuite/actions/runs?per_page=100' --jq '.workflow_runs[].display_title'
} > "$W/meta.txt"
sh tools/suite/check-names.sh message "$W/meta.txt"                        # 0 hit(s)
```

## 8. Flip public and scan as a stranger `[owner]` then `[agent]`

```
gh repo edit OWNER/MindSuite --visibility public --accept-visibility-change-consequences
sh tools/publish/public-scan.sh --url https://github.com/OWNER/MindSuite.git --expect-commits 1
curl -fsS https://github.com/OWNER/MindSuite -o "$W/page.html"
curl -fsS https://raw.githubusercontent.com/OWNER/MindSuite/main/README.md -o "$W/readme.md"
sh tools/suite/check-names.sh message "$W/page.html"                       # 0 hit(s)
sh tools/suite/check-names.sh message "$W/readme.md"                       # 0 hit(s)
```

`--url` is an anonymous https clone (no credentials, no user git config); it exits 2 if the repository is still private.
Delete `$W` afterwards: it holds a copy of the repository.

## 9. After publication `[agent]`

```
OLD=$(git rev-parse main)
git checkout main && git status --short            # prints nothing
git reset --hard public-main                       # same tree, so only history changes: main is the public root
git rebase --onto public-main "$OLD" <branch>      # for every branch that must survive (git worktree list)
git config user.name MindSuite
git config user.email noreply@users.noreply.github.com
```

Every commit is public. Set the repository-local identity above (or another neutral one, and pass its pattern to
`public-scan.sh --allow-identity`) before the first new commit; the checkout's own git identity is a real name.

Before the first lane run after publication, read "Lanes and the public remote" below.

## Which Actions runs the pushes start

The one release workflow triggers only on `push` of a tag `MindSuiteDesktop/<x.y.z>` (`desktop-release.yml`: the Windows and
Linux half of a Desktop release) and on `workflow_dispatch`. App tags (`CalMind/`, `MealMind/`, `AcctMind/`, `PlanMind/`,
`TaskMind/<x.y.z>`) start no workflow: their Tauri desktop builds were folded into MindSuite Desktop (see "The retired Tauri desktop
apps"), and CalMind's own desktop app is built by the dispatch-only `calmind-desktop-release.yml`, which CalMind's lane dispatches
for a tag that ships it (see "The CalMind desktop app"). `planmind-posix.yml` is a dispatch-only placeholder for PlanMind's Windows POSIX gate. So:

- The first push (`refs/heads/main`) starts no run at all.
- A `MindSuiteDesktop/<x.y.z>` tag push starts `desktop-release.yml`. The run the person triggers has one job, `handoff`, which
  re-dispatches the workflow as `github-actions[bot]` with `GITHUB_TOKEN` and finishes in about ten seconds; every real
  job runs only in the bot's run. GitHub mails the outcome of a run to whoever triggered it, so a failed, cancelled or
  timed-out build mails nobody, and every job is `continue-on-error`. `python3 ~/GIT/AgentSuite/tools/check-workflows.py .`
  enforces it, and the pre-push hook runs it.
- Never `gh run rerun` (the re-run is the person's, so its bot-only jobs skip); re-dispatch with
  `gh workflow run <file> --ref <ref> -f ...`.
- Dry run without publishing anything: `gh workflow run desktop-release.yml --repo OWNER/MindSuite --ref main -f preflight=true`.
  Runs on a private repository spend billed minutes; on a public one they are free, so do the dry run after step 8.

## Lanes and the public remote

For a remote listed in `mindsuite.publicRemote`, `tools/githooks/pre-push` accepts exactly these remote refs and
refuses everything else (fail closed):

| Ref | Who pushes it |
| --- | --- |
| `refs/heads/main` | step 6, every lane (`git push --atomic origin main refs/tags/<tag>`), and `tools/mindsuite-release.mjs` (`<sha>:refs/heads/main` with its MindSuite tag, also run by the DisplayMind releases) |
| `refs/tags/<App>/<x.y.z>`, App one of AcctMind, CalMind, MealMind, PlanMind, ReadMind, TaskMind (and CoreMind, whose existing tags are history: it was folded into the suite root on 2026-11-29 and tags nothing new) | the app's lane (three numeric parts, nothing after them) |
| `refs/tags/MindSuite/<x.y.z>` | `tools/mindsuite-release.mjs`, after every app release (the suite's own version) |
| `refs/heads/preflight/desktop/<sha>` (7 to 40 hex digits) | a Desktop release's Windows and Linux preflight (`desktop-release.yml -f preflight=true`), deleted after it (the retired Tauri shells' `preflight/planmind` and `preflight/taskmind` branches are refused) |

A `<App>/legacy/<version>` marker, any other branch or tag, an old-style tag (`v1.2.3`, `<app>-v1.2.3`, a two-part
version) and the deletion of anything but a preflight branch are refused. Every pushed object still gets a
full-ancestry `check-names.sh history` scan, and a missing needle list refuses the push instead of skipping it.
`sh tools/publish/test-publish.sh` proves the allowed and refused cases. The old `mindsuite.publicRef` list is no
longer read.

## Version sync

The lanes decide the next version from the tags in the repository. The new repository has none: the lanes of AcctMind,
MealMind, CalMind and CoreMind REUSE a version that is not tagged, PlanMind and TaskMind tag the version in
`package.json` (and refuse one that is already tagged), and ReadMind (version = newest tag) would start at 0.1.0. They all read `<App>/legacy/<version>` as
"taken", which is why step 3 makes the markers. They only work if the files carry what was actually shipped:

| App | Where the version lives | In the tree | Shipped before this repository | Needed first |
| --- | --- | --- | --- | --- |
| AcctMind | `package.json` | 0.62.0 | 0.62.0 | marker only |
| CalMind | `apps/app/app.json`, `desktop/package.json`, `desktop/src-tauri/tauri.conf.json`, `desktop/src-tauri/Cargo.toml`, `desktop/src-tauri/Cargo.lock`, `package-lock.json` | 1.62.0 | 1.60.0, 1.61.0 and 1.62.0 | marker only (the six files were bumped from 1.59.0 to 1.62.0 by the commit below); the lane's first release is 1.63.0 |
| MealMind | `package.json` | 1.39.0 | 1.39.0 | marker only |
| CoreMind | `package.json` | 1.32.0 | 1.32.0 | marker only |
| PlanMind | `package.json` | 0.28.0 | 0.28.0 | marker only |
| ReadMind | none: the newest tag | 0.5.0 | 0.5.0 | marker only |
| TaskMind | `package.json` | 0.1.0 | 0.1.0 | marker only |

The table is the state at publication. Since the Tauri desktop builds were folded into MindSuite Desktop (2026-11-29),
CalMind's version lives in `apps/app/app.json` (and `package-lock.json`) only; MealMind and AcctMind lost their `desktop/`
version files the same way.

The CalMind bump was the lane's own substitution, six lines in six files (the same shape as the old `CalMind 1.60.0`
commit), committed before step 3 ("CalMind: version files at 1.62.0"); for the record:

```
cd CalMind
for F in apps/app/app.json desktop/package.json desktop/src-tauri/tauri.conf.json; do
  perl -i -pe 's|"version": "1\.59\.0"|"version": "1.62.0"|' "$F"; done
perl -i -pe 's|^version = "1\.59\.0"|version = "1.62.0"|' desktop/src-tauri/Cargo.toml
perl -0pi -e 's/(name = "calmind-desktop"\nversion = ")1\.59\.0(")/${1}1.62.0${2}/' desktop/src-tauri/Cargo.lock
node tools/sync-lock-versions.mjs          # package-lock.json: 1 line (packages["desktop"])
git diff --stat                            # 6 files changed, 6 insertions(+), 6 deletions(-)
```

The content of the old `CalMind 1.60.0` (the iOS title-field fix), `1.61.0` and `1.62.0` (the mail work and the
address-independent caps) is already in the clean tree; nothing else shipped from the old repository after the seed. The site (a separate repository) released
0.58.0 and 0.59.0 in the same window; its `tools/mindsuite-canon.sha256` pins equal this tree's canon files, and its
canon-equality test reads the canon from `dirname($COREMIND_DIR)/packages/mind-server/lib`; since CoreMind/ was folded
into the suite root (2026-11-29), `COREMIND_DIR` must name a directory directly under the MindSuite root (e.g.
`<MindSuite>/tools`); no site change is required.

## Signing, installers and updates

The shared signing pieces MindSuite Desktop uses (`mac-sign-install.sh`, `notarize-dmg.sh`, `verify-macos-dmg.sh`). Every app's
own Tauri desktop shell consumed them until it was folded into MindSuite Desktop (CalMind, MealMind and AcctMind on 2026-11-29,
then PlanMind and TaskMind). Both current Mac apps support Apple silicon and Intel. Windows installers are NOT Authenticode signed (decision).

### The Mac build users run (local and release)

| Piece | What it does | Tested by |
| --- | --- | --- |
| `Desktop/tools/mac-sign-install.sh --universal <built .app>` | Signs a copy inside out with a Developer ID, hardened runtime, secure timestamp and optional entitlements. It requires the configured team and both arm64 and x86_64 in every Mach-O. It notarizes, staples and verifies before installing. The installer stages the copy beside the target, quits the running copy, swaps them atomically and verifies again. It rolls back on failure. Use `--no-install --out DIR` to keep the result without installing or `--verify-only APP` to check an existing app. | `bash tools/ci/test-mac-sign-install.sh` (stubs), plus one real run |
| `tools/ci/notarize-dmg.sh <dmg>` | Notarizes and staples the dmg wrapper (the app inside is notarized on its own). CI: `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`; local: `--profile DisplayMind`. | `bash tools/ci/test-macos-signing.sh` |
| `tools/ci/verify-macos-dmg.sh <dmg> <App> --universal` | Checks the team signature, notarization and staple on the disk image and its app, along with the app’s Developer ID, hardened runtime, timestamp and both architectures in every Mach-O. | same |

The identity is never in a tracked file. `.local/machine.env` (shape: `tools/machine.env.sample`) may hold
`MAC_SIGN_IDENTITY="Developer ID Application: Name (TEAMID)"` and `NOTARY_PROFILE`; without `MAC_SIGN_IDENTITY` the script takes the
single Developer ID Application identity of `APPLE_TEAM_ID` and passes its full name on (it never picks among several, and
never accepts a partial name or a hash). `--identity`, `MIND_SIGN_IDENTITY`, `--notary-profile` and `MIND_NOTARY_PROFILE` override.

MindSuite Desktop's `release-mac.cjs` runs `notarize-dmg.sh` before `verify-macos-dmg.sh`; a new release path keeps both steps.

### Release pages and the Latest flag

Every app publishes to its own release page, `<App>/<x.y.z>`, and NO app release is ever marked Latest: the workflows run
`gh release edit "$TAG" --draft=false --latest=false` (a version containing `-` is a pre-release). The repo-wide Latest flag moves
between apps, so nothing may rely on `releases/latest/...`; update feeds have a fixed address instead.

### The retired Tauri update feeds

Each Tauri shell updated itself from a fixed pre-release `<App>-updates` (`latest.json`, minisign-signed archives), published by
`tools/publish-update.mjs` with a per-app key in a separate keychain on the owner's Mac. Every shell's last release (the one
carrying `farewell.rs`) is on its feed, pointing users to MindSuite Desktop: PlanMind 1.7.0 and TaskMind 1.3.0 were the last.
The feed tools, the shared `updater.rs`, its harness and the `tauri-plugin-mind-signin` package were removed with the last
shells (git history keeps them); the `<App>-updates` releases stay as they are and nothing publishes to them. MindSuite
Desktop's own feed is below ("The update feed").

### Tests

`bash tools/ci/test-mac-sign-install.sh` and `bash tools/ci/test-macos-signing.sh` (fast, stubs), both in `tools/preflight.sh`.

## MindSuite Desktop (the Electron shell)

`Desktop/` is an Electron app that hosts every app of the suite in one window: CalMind from the installed CalMind desktop app (see "The CalMind desktop app"), MealMind, PlanMind and TaskMind as the live site, and AcctMind from its bundled web export (each in a session of its own). Besides it, only CalMind has a desktop app of its own (the other Tauri desktop apps were folded into it; see "The retired Tauri desktop apps"). It ships on macOS (Apple silicon and Intel), Windows (x64) and Linux (x64). A release `MindSuiteDesktop/<x.y.z>` has two halves on one release page
and one feed release: the Mac half is signed, notarized, packaged and published by the local lane (`Desktop/tools/release-mac.cjs`,
`publish-desktop.cjs`); the Windows and Linux half is built, smoked and published by `.github/workflows/desktop-release.yml`, which
the tag push starts (below, "Windows and Linux").

### The CalMind desktop app

CalMind kept a desktop app of its own (the owner, 2026-12-01: CalMind is more standalone than the other apps; MindSuite's CalMind
is a viewer of the canonical app). `CalMind/apps/desktop` is an Electron app around CalMind's web export, built, tested and
released from `CalMind/` alone (it requires nothing of `Desktop/`; `CalMind/apps/desktop/test/desktop.test.cjs` and
`Desktop/test/calmind-host.test.cjs` guard both directions). Bundle id `com.seancheren.calmind.desktop`, the retired Tauri app's,
so it installs over one; version = `CalMind/apps/app/app.json`'s; release page = the `CalMind/<x.y.z>` tag's, titled
"CalMind x.y.z (desktop)"; update feed = the fixed release `CalMindDesktop-updates` (never the Tauri `CalMind-updates`, whose
copies must not be offered an Electron update).

- CalMind ships a universal Mac app for Apple silicon and Intel. After the push, `tools/build-platforms.sh --mac` runs
  `npm run export:web` and then, in `apps/desktop`, `npm ci`, the unit tests, `release:mac` (stage, build under the heavy-build lock, Developer ID + hardened
  runtime with `allow-jit` only, notarize, staple, zip + `latest-mac.yml`, notarized dmg, `SHA256SUMS`, `release.json`),
  `publish:mac` and `install:mac` (`/Applications/CalMind.app`).
- Windows (NSIS) and Linux (AppImage + deb), x64: `.github/workflows/calmind-desktop-release.yml`, dispatched by the lane's
  `--windows`/`--linux` (and every tdtp) for the pushed tag. Quiet CI; a sparse checkout of `CalMind/` and `packages/` only.
- MindSuite Desktop opens this installed app as its CalMind tab and carries none of it (`Desktop/calmind-host.cjs`), so a CalMind
  release needs no MindSuite release. `MINIMUM` there is the oldest CalMind it opens; that version is released first.

### The retired Tauri desktop apps

CalMind, MealMind and AcctMind each had a standalone Tauri desktop app (`<App>/desktop/`), built for macOS by the app's lane
and for Windows, macOS and Linux by `<app>-release.yml` on GitHub, with a signed update feed (`<App>-updates`). On 2026-11-29
their desktop builds were folded into MindSuite Desktop. Their last Tauri desktop release (the one carrying `farewell.rs`)
showed a notice on every launch pointing to MindSuite Desktop and its download page (AcctMind's also handed its ledger over).
After it, the shells, their release workflows, the Release preflight and the desktop half of each lane were removed: those
apps ship web (the prod deploy), iOS and Android, their lanes refuse `--mac`, and an `<App>/x.y.0` tag of theirs starts no
workflow. Their old `<App>-updates` feed releases stay as they are; nothing publishes to them any more. PlanMind's and
TaskMind's Tauri shells (`native/`: macOS, Windows, iOS and Android) went the same way after their farewell releases (PlanMind
1.7.0, TaskMind 1.3.0): their phone apps are now the Expo apps' (`tools/build-platforms.sh --ios/--android`), their lanes ship
web, iOS and Android and refuse `--mac`/`--windows`, and the shared Tauri pieces (updater, feed tools, release workflows, the
Release preflight) left with them.

### What a release is

Run `npm run release:mac` in `Desktop/` on an Apple silicon Mac. Under the heavy-build lock the lane stages the hosted apps and
builds one universal app. Then `tools/mac-sign-install.sh --universal --no-install` signs, notarizes and staples it, checking
that every Mach-O contains both arm64 and x86_64. Both architectures use the same
`MindSuite-<v>-universal-mac.zip`, `latest-mac.yml` and `MindSuite-<v>-universal.dmg`. The disk image is notarized and stapled by
`tools/ci/notarize-dmg.sh` and checked by `tools/ci/verify-macos-dmg.sh`. The lane then writes `SHA256SUMS` and `release.json`. A release needs a
clean tracked tree under `Desktop/`. `--scratch` runs the same steps but marks the result as not releasable (and `--no-dmg`, with
`--scratch` only, skips the dmg and its Apple submission); `publish-desktop.cjs` refuses a scratch build. The signing identity,
team and notary profile (`DisplayMind`) resolve exactly as for the Tauri apps (the profile once, then used for the app and the dmg), from `Desktop/.local/machine.env`
(`APPLE_TEAM_ID`, optional `MAC_SIGN_IDENTITY`, `NOTARY_PROFILE`) or `MIND_SIGN_IDENTITY` / `MIND_NOTARY_PROFILE`.

Entitlements (`Desktop/entitlements.mac.plist`, used for the app and the Electron helpers): `com.apple.security.cs.allow-jit`
(V8 and WebAssembly). Nothing else: no
`allow-unsigned-executable-memory`, no `disable-library-validation`, no camera, no microphone. `release-mac.cjs` reads the signed
app's entitlements back and refuses any other set.

### The apps inside it

MindSuite never carries a second version of an app. CalMind is the installed app, on every platform; MealMind, PlanMind and
TaskMind are the live site; AcctMind, which works with no network at all, is the one web export it packs. These hold it, with
no switch to turn them off:

- `Desktop/tools/check-no-copies.cjs`, run on the staged folder and on the packaged app by `release-mac.cjs` and `release-ci.cjs`:
  a build that holds any app but AcctMind is refused before it is signed or assembled.
- `tools/check-hosted.mjs --building`, first in every MindSuite Desktop release: AcctMind's sources are exactly those of its
  newest tag, and the oldest CalMind MindSuite opens is released.
- `tools/check-hosted.mjs --published`, in AcctMind's lane before anything ships: the newest MindSuite Desktop carries the newest
  AcctMind. After an AcctMind release the lane says a MindSuite Desktop release is owed.
- `Desktop/test/calmind-host.test.cjs` loads this repository's CalMind shell as MindSuite does, so a change there that would
  break the tab fails the tests.

Order: AcctMind, CalMind (its desktop app on all three platforms), then MindSuite Desktop. What went in is recorded in
`Resources/mindsuite-local/MANIFEST.json` and `release.json`.

### The update feed

One fixed feed: the pre-release `MindSuiteDesktop-updates` of this repository, holding `latest-mac.yml` and the newest zips
(and, from the Windows and Linux half, `latest.yml`, `latest-linux.yml` and their installers):

```
https://github.com/OWNER/MindSuite/releases/download/MindSuiteDesktop-updates/latest-mac.yml
```

It is written into the app as `Resources/app-update.yml` (the tracked `Desktop/app-update.yml`, provider `generic`). The `github`
provider is NOT used: it follows the repository-wide Latest release, which moves between apps. The release page of a version is
`MindSuiteDesktop/<x.y.z>` (dmg, zip, SHA256SUMS), published with `--latest=false`.

`node tools/publish-desktop.cjs --dir dist/release` (from `Desktop/`, after the release lane has pushed main and the tag
`MindSuiteDesktop/<x.y.z>`, which `tools/githooks/pre-push` allows) refuses a scratch build, a file that does not match
`SHA256SUMS`, a feed that does not describe the zip's bytes, a missing `Desktop/docs/releases/<x.y.z>.md`, a version that is not
newer than the live feed's, and a release page whose files differ from the local build. Then: release page (created, or an existing
page that already holds exactly these files is resumed, so a run that died after the page can be run again), the feed release if it does not
exist, the zip, `latest-mac.yml` LAST, a read-back of the live feed, and pruning to the newest two zips. `--dry-run` prints the
plan and writes nothing.

`npm run install:mac` runs `sh tools/mac-sign-install.sh --universal --install-prebuilt dist/release/signed/MindSuite.app`.
It verifies both architectures and the signature, notarization and staple before swapping that exact copy into `/Applications`.
The installed app matches the app in the published ZIP and disk image.

Before the FIRST release: the real Apple acceptance of the hosted binaries (Electron's helpers and
Squirrel's ShipIt) is only proven by a real submission, and the earlier scratch run did not make one (the `DisplayMind` notary
profile was not in that shell's keychain). The first `npm run release:mac` is that proof: it stops after the first submission if Apple
answers Invalid and prints Apple's log. The staple wait is a budget (`MIND_STAPLE_TRIES`, default 30, every `MIND_STAPLE_WAIT` = 10 s).

### In the app

Every platform (`Desktop/platform.cjs` picks the updater: Squirrel.Mac, NSIS, AppImage or the .deb; Windows and Linux below).
`Desktop/updater.cjs`: a look 20 s after launch and every 12 hours, a `Check for Updates…` item in the MindSuite menu (Help on
Windows and Linux), one prompt
per version, download only after Download, restart only after Restart to Update (the workspaces are flushed first;
`autoInstallOnAppQuit` is off). On both Apple silicon and Intel, updates require a packaged app signed with a Developer ID and the hardened runtime. The copy must be in a replaceable location, outside disk images and App Translocation. On Windows and Linux it is off unless the copy is
packaged, x64, and the NSIS install (its `Uninstall MindSuite.exe` beside the exe), an AppImage (`$APPIMAGE`) or the dpkg-owned
`/opt/MindSuite` copy (`updater.updateEligibility`, `platform.updaterKind`). `update-guard.cjs` runs BEFORE the zip is handed to
Squirrel.Mac (`GuardedMacUpdater.updateDownloaded`, a method of the pinned electron-updater 6.8.12): the zip holds only
`MindSuite.app`, which verifies (`codesign --deep --strict`), is `com.seancheren.mindsuite`, is signed by the same team as the
running copy, is hardened and timestamped, is exactly the version the feed announced and newer than the running one, and is
notarized (`spctl`). A failure rejects the download and stages nothing. Squirrel.Mac then checks the running copy's designated
requirement against the new signature once more when it swaps the copy in.

Tests: `npm run check` (guard, eligibility, flows, feed, publisher with a fake `gh`, entitlements, pins) and, against a scratch
copy and a loopback feed on 127.0.0.1, `node test/update-e2e.cjs --app <signed MindSuite.app> --feed <dir> --to <x.y.z>`
(`--reject` for a refused update; `--unnotarized-ok` is honoured only with the smoke root and a loopback feed).

**The other apps first.** `Desktop/sister-updates.cjs` (MindSuite only; CalMind's copy of `updater.cjs` is given nothing) brings
the installed apps of the suite up to date before MindSuite downloads its own update, and Check for Updates… offers them when
MindSuite is current. It reads each app's released feed, so a release must keep these names, or MindSuite reports the app as not
checked: CalMind's `latest*.yml` on `CalMindDesktop-updates`; `latest.yml` / `latest-mac.yml` on NoteMind's (Windows),
ScrollMind's and KinoMind's latest GitHub release; NoteMind's Mac zips and `NoteMind-<v>-mac-SHA256SUMS.txt`; DisplayMind's
`windows-v<v>` release with the setup and its `.sha256` (on the Mac, `v<v>` and the app's own `--install-update`); and the
games' `downloads/release.json`, `SHA256SUMS.txt` and `.sig` on the website. A changed installer file name, install folder,
uninstall key, bundle id or games signing key needs the same change in `SISTERS`, and reaches people only with the next
MindSuite release. Downloads are https only, to a private temporary folder, checked for size and hash before they run; the
Windows installers run silently and are never told to start the app; on the Mac the unpacked copy passes the same checks as
MindSuite's own update before it is swapped in. An open app is never closed. After an installer the installed version decides.
One file may take 30 minutes; what a cut-off run leaves (a download, on the Mac an unpacked app) is removed a day later.
It first applies to the update after the one that brings it in, which the old updater still runs. Tests:
`Desktop/test/sister-updates.test.cjs` (fakes only).

### Installer licenses

MindSuite Desktop and CalMind use the [BSD 3-Clause License](../LICENSE). The Mac disk image presents it before mounting,
Windows Setup shows it on a fresh install, and AppImage shows it on first launch when a supported dialog tool is available.
The Debian package includes the license and dependency notices in `/usr/share/doc/<package>/copyright`.
The app keeps the terms in `Software Licenses` after installation. Mac update ZIPs carry the license inside the app.

### Windows and Linux

Decided by the owner on 2026-11-29: MindSuite Desktop ships on Windows and Linux as well as macOS. x64 only (arm64 Windows and Linux are not built). Installers are NOT Authenticode signed, as for every suite
app; updates rest on HTTPS and the SHA-512 in the feed document.

| Platform | Files on `MindSuiteDesktop/<v>` and the feed | Feed document | Updates |
| --- | --- | --- | --- |
| Windows | `MindSuite-<v>-x64-setup.exe` (NSIS, one click, per user) | `latest.yml` | NsisUpdater, no elevation |
| Linux | `MindSuite-<v>-x86_64.AppImage`, `MindSuite-<v>-amd64.deb` | `latest-linux.yml` (AppImage first) | AppImageUpdater when `$APPIMAGE` is set; DebUpdater (pkexec/sudo `dpkg -i`) when dpkg owns `/opt/MindSuite` |

Each half also adds `SHA256SUMS-windows.txt` or `SHA256SUMS-linux.txt` to the release page (the Mac half's is `SHA256SUMS`).
An unpacked folder does not update itself, and Windows and Linux arm64 copies say so.

`.github/workflows/desktop-release.yml` (quiet CI: handoff, bot-only jobs, `continue-on-error`, self-retry up to three runs):
`prepare` checks the tag against `Desktop/package.json` and the notes file, and skips a platform whose live feed document already
announces the version; `build` (windows-latest, ubuntu-latest) checks the hosted apps, exports AcctMind, runs `npm run check`, stages with `--release --for <platform>`, runs electron-builder, installs the released CalMind with its own
installer, runs the hidden integration smoke (`test/smoke.cjs`) against the packaged app, then `tools/release-ci.cjs assemble` and `publish`. `publish`
refuses a scratch build, files that do not match their checksums or feed, a version not newer than the live feed document, a
missing tag or notes; it then creates the release page (`--latest=false`) or joins the one the Mac half made (adding missing files and
replacing this platform's files left by an earlier attempt, which the older live feed shows were never announced; a draft left by
an interrupted create is published once its files are in), creates the feed release if needed, uploads the installers, the feed document LAST,
reads it back and prunes that platform's installers beyond the newest two. The two halves never touch each other's files.
Preflight: `gh workflow run desktop-release.yml --ref main -f preflight=true` builds and smokes both, publishes nothing.

Platform code paths (`Desktop/platform.cjs`, tested on the Mac by `test/platform.test.cjs`): File/Help menus instead of the
app menu; an AppImage on a system that restricts unprivileged user namespaces, such as Ubuntu 24.04, needs `--no-sandbox` or the
.deb, which installs an AppArmor profile. AppImageUpdater relaunches the new AppImage with no arguments, so before Restart to Update an AppImage started
with `--no-sandbox` sets `ELECTRON_DISABLE_SANDBOX=1`, which the relaunch inherits (`platform.keepNoSandbox`).

### First launch of the signed app

Changing the install from ad hoc to Developer ID changes the code identity macOS keys privacy grants on. The first launch of the
signed app may ask again for the Documents folder; data in `~/Library/Application Support/MindSuite` is not touched.
