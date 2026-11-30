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

Actions secrets and variables do not move. The Tauri Release workflows (`planmind-release.yml`, `taskmind-release.yml`, macOS job) read these repository
secrets, and nothing else (no variables, no environments;
`GITHUB_TOKEN` is automatic). Names only; each value comes from the owner's Apple developer account or keychain and is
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

The release lanes push to a remote named `origin` (`git push --atomic origin main refs/tags/<tag>`; PlanMind's and TaskMind's
`tools/gh-bot.sh` and `tools/preflight.sh`), so the new repository is `origin` from the start.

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

The release workflows trigger only on `push` of a tag `PlanMind|TaskMind/<x.y.z>*` or
`MindSuiteDesktop/<x.y.z>` (`desktop-release.yml`: the Windows and Linux half of a Desktop release) and on `workflow_dispatch`. CalMind, MealMind and AcctMind tags start no workflow: their Tauri desktop builds were folded
into MindSuite Desktop on 2026-11-29 (see "The retired Tauri desktop apps"). So:

- The first push (`refs/heads/main`) starts no run at all.
- A release tag push starts that app's Release workflow. The run the person triggers has one job, `handoff`, which
  re-dispatches the workflow as `github-actions[bot]` with `GITHUB_TOKEN` and finishes in about ten seconds; every real
  job runs only in the bot's run. GitHub mails the outcome of a run to whoever triggered it, so a failed, cancelled or
  timed-out build mails nobody, and every job is `continue-on-error`. `python3 ~/GIT/AgentSuite/tools/check-workflows.py .`
  enforces it, and the pre-push hook runs it.
- Never `gh run rerun` (the re-run is the person's, so its bot-only jobs skip); re-dispatch with
  `gh workflow run <file> --ref <ref> -f ...`.
- The secrets of step 5 must exist before the first tag. Dry run without publishing anything:
  `gh workflow run planmind-release.yml --repo OWNER/MindSuite --ref main -f preflight=true`. Runs on a private repository
  spend billed minutes (macOS counts ten times); on a public one they are free, so do the dry run after step 8.

## Lanes and the public remote

For a remote listed in `mindsuite.publicRemote`, `tools/githooks/pre-push` accepts exactly these remote refs and
refuses everything else (fail closed):

| Ref | Who pushes it |
| --- | --- |
| `refs/heads/main` | step 6, every lane (`git push --atomic origin main refs/tags/<tag>`), and `tools/mindsuite-release.mjs` (`<sha>:refs/heads/main` with its MindSuite tag, also run by the NoteMind, ScrollMind and DisplayMind releases) |
| `refs/tags/<App>/<x.y.z>`, App one of AcctMind, CalMind, MealMind, PlanMind, ReadMind, TaskMind (and CoreMind, whose existing tags are history: it was folded into the suite root on 2026-11-29 and tags nothing new) | the app's lane (three numeric parts, nothing after them) |
| `refs/tags/MindSuite/<x.y.z>` | `tools/mindsuite-release.mjs`, after every app release (the suite's own version) |
| `refs/heads/preflight/<planmind\|taskmind\|desktop>/<sha>` (7 to 40 hex digits) | that app's `tools/preflight.sh`, which also deletes it; `desktop` is a Desktop release's Windows and Linux preflight (`desktop-release.yml -f preflight=true`), deleted after it |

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

The shared pieces the Tauri apps PlanMind and TaskMind consume; MindSuite Desktop uses the signing half
(`mac-sign-install.sh`, `notarize-dmg.sh`, `verify-macos-dmg.sh`). CalMind, MealMind and AcctMind consumed them until their
desktop builds were folded into MindSuite Desktop on 2026-11-29. macOS is Apple Silicon only.
Windows installers are NOT Authenticode signed (decision); the Windows update is protected by Tauri's own minisign signature
plus HTTPS. Nothing here is released by being merged: each app's lane adopts it in its own release.

### The Mac build users run (local and release)

| Piece | What it does | Tested by |
| --- | --- | --- |
| `<App>/tools/mac-sign-install.sh <built .app>` (byte copy of `Desktop/tools/mac-sign-install.sh`, group `tools-mac-sign-install-sh`) | Works on a COPY of the app: signs inside-out with the FULL Developer ID name, hardened runtime, secure timestamp and optional entitlements (`--entitlements`, `--nested-entitlements`); refuses ad hoc, non-arm64, wrong team; notarizes with the `DisplayMind` keychain profile; staples; verifies (`codesign --verify --deep --strict`, `spctl` says Notarized Developer ID, `stapler validate`, `lipo` arm64 for every Mach-O); only then installs: staged beside the target, quit the running copy, atomic `renamex_np` swap, verify again, delete the old copy. Any failure keeps the old copy (and reopens it). `--no-install --out DIR` keeps the result without installing; `--verify-only APP` checks an existing app. | `bash tools/ci/test-mac-sign-install.sh` (stubs), plus one real run |
| `tools/ci/notarize-dmg.sh <dmg>` | Notarizes and staples the dmg wrapper (Tauri only notarizes the app inside). CI: `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`; local: `--profile DisplayMind`. | `bash tools/ci/test-macos-signing.sh` |
| `tools/ci/verify-macos-dmg.sh <dmg> <App>` | The release gate: dmg signed by the team, notarized and stapled itself; app Developer ID, hardened runtime, timestamp, notarized, stapled, every Mach-O arm64. No Windows gate. | same |

The identity is never in a tracked file. `.local/machine.env` (shape: `tools/machine.env.sample`) may hold
`MAC_SIGN_IDENTITY="Developer ID Application: Name (TEAMID)"` and `NOTARY_PROFILE`; without `MAC_SIGN_IDENTITY` the script takes the
single Developer ID Application identity of `APPLE_TEAM_ID` and passes its full name on (it never picks among several, and
never accepts a partial name or a hash). `--identity`, `MIND_SIGN_IDENTITY`, `--notary-profile` and `MIND_NOTARY_PROFILE` override.

Consuming it in an app's `tools/build-platforms.sh --mac`: replace the ad hoc `codesign --sign -` and the bare
`rm -rf /Applications/X.app; ditto ...` with

```
sh tools/mac-sign-install.sh [--entitlements path] native/src-tauri/target/release/bundle/macos/X.app
```

(it quits and reopens the running app itself, so the `WAS_OPEN`/`pkill` lines go). A lane that smoke-tests the signed app before installing it signs once with `--no-install --out DIR`, tests that copy, then installs it with `--already-signed` (full verification, no second Apple submission). Hardened runtime is applied by the script, so
no `tauri.conf.json` change is needed for that; an app that needs entitlements passes the file. The two Tauri release workflows (and
MindSuite Desktop's `release-mac.cjs`) run `notarize-dmg.sh` before `verify-macos-dmg.sh`; a new release path keeps both steps.

### Release pages and the Latest flag

Every app publishes to its own release page, `<App>/<x.y.z>`, and NO app release is ever marked Latest: the workflows run
`gh release edit "$TAG" --draft=false --latest=false` (a version containing `-` is a pre-release). The repo-wide Latest flag moves
between apps, so nothing may rely on `releases/latest/...`; update feeds have a fixed address instead.

### The update feed (one fixed release per app)

Each app has ONE release tagged `<App>-updates` (a pre-release, created and updated only by `tools/publish-update.mjs`; the tag is
made by `gh release create`, so the pre-push hook's tag rules are not involved). Its assets are the versioned update archives, their
`.sig` files, and `latest.json`. The endpoint never changes:

```
https://github.com/OWNER/MindSuite/releases/download/<App>-updates/latest.json      (node tools/publish-update.mjs --app <App> --feed-url --repo OWNER/MindSuite)
```

`latest.json` is Tauri's static manifest: `version`, `notes`, `pub_date` and `platforms` with `darwin-aarch64`, `windows-x86_64`
(the NSIS installer), `windows-x86_64-nsis` and `windows-x86_64-msi`, each `{ signature, url }`. The previous version's assets stay
(`--keep 2`) so a client mid-download never meets a deleted file; older ones are pruned.

Publishing, from the app's lane AFTER its release workflow has published the installers and the stapled app is installed:

```
node ../tools/publish-update.mjs --app <App> --version <x.y.z> --repo OWNER/MindSuite \
     --mac-app /Applications/<App>.app \
     --win-nsis <downloaded <App>_<x.y.z>_x64-setup.exe> --win-msi <downloaded <App>_<x.y.z>_x64_en-US.msi> \
     --notes-file <App>/docs/releases/<x.y.z>.md
     [--dry-run DIR]          # writes the same files into DIR and touches no network
```

A lane normally does not build the Mac app for this: `sh tools/publish-update-from-release.sh <App> <App>/<x.y.z> <x.y.z> [--install]` waits
for the published release, downloads the installers and the dmg, checks them against `SHA256SUMS.txt`, takes the stapled `.app` out
of the dmg and calls the command above (`--install` also installs that app over `/Applications`). Test:
`bash tools/ci/test-publish-update-from-release.sh`.

It first binds every artifact to `--app`: the .app must be named `<App>.app` and carry the `CFBundleIdentifier` of that app's own
`tauri.conf.json`, and each Windows installer's file name must start `<App>_` (an installer of another app would otherwise be signed
with this app's key, and the Windows updater checks only the signature). It verifies the app with `mac-sign-install.sh --verify-only` (and that its version is the one named), re-archives it as
`<App>_<v>_aarch64.app.tar.gz` (the .app as top folder, no `._` files), signs the archive and each Windows installer with
`tauri signer sign --app-version <v>`, writes `latest.json`, uploads artifacts and signatures first and `latest.json` LAST,
downloads it again and compares, then prunes. A refused input (wrong version, unverified app, missing key, one platform only
without `--allow-partial`) stops before anything is signed or uploaded. CI never signs updates: the key is not in GitHub.

The key is checked against what the app trusts: the keychain's public key must equal `plugins.updater.pubkey` in the app's
`tauri.conf.json` (`--conf FILE` names another), every fresh `.sig` is verified against that public key
(`tools/minisign-verify.mjs`, checked against the Rust verifier by the tests), and the tauri CLI must know `signer sign
--app-version` (tauri-cli 2.12 or later: run `npm ci` in the app after the Cargo/CLI bump, before the first dtp). A mismatch (a
recreated keychain, a rotated key whose pubkey was not committed) refuses the publish, because a feed signed by a key nobody trusts
would look healthy and silently strand every installed copy. `publish-update.mjs --app <App> --preflight` runs the same checks with
no artifacts; the app's dtp lane calls it BEFORE it deploys or tags. While a rotation's previous key is still kept, a publish
without `--sign-with-prev-key` is refused (`dtp` passes it when `MIND_SIGN_WITH_PREV_KEY=1`; so does `publish-update-from-release.sh
--sign-with-prev-key`).

The Windows installers are downloaded from the published release, and Windows checks nothing but the minisign signature, so an app's
wrapper (PlanMind: `PlanMind/tools/publish-update.sh`) signs an installer only if its SHA-256 appears in the log of a run of that
tag's release workflow: the windows job prints `MINDSUITE-DIGEST sha256 <hex> <file name>` for each installer right after the
build, and a release token cannot edit a run log. A file swapped on the release after the build is refused (nothing signed or
uploaded). It does not defend against a compromised build itself, which is why the workflow's third-party actions are pinned to commit SHAs.


### Update keys

One minisign key pair per app, made by `sh tools/updater-keygen.sh <App> --pub-out <file>` into a SEPARATE keychain
(`~/Library/Keychains/mindsuite-updater.keychain-db`, `MIND_UPDATER_KEYCHAIN` overrides) that locks itself after 300 s and when the
Mac sleeps, is never on the search list, and is locked again by every tool on exit. Its own random password sits in the login keychain
(`MindSuite updater keychain`) so a lane runs unattended; secrets travel over stdin or the signer's environment, never argv or logs
(the one exception, the password in `tauri signer generate -p`, lasts milliseconds once per key). Only the PUBLIC key is committed:
`plugins.updater.pubkey`. `--status` shows whether a key exists and its public half; `--export-backup FILE` writes TWO 0600 files
(`FILE` with the key, `FILE.password` with its password; refused inside a git work tree, a warning on a cloud-synced path) for the
owner's offline copy: keep them apart. Losing a key strands installed copies of that app.

Residual risk, accepted for unattended signing: the keychain's password is an ordinary item in the login keychain without a
restrictive access list, so any process running as the owner (a malicious npm `postinstall` or cargo build script run in any repo on
this Mac, for example) can read it with `security find-generic-password -w`, unlock the updater keychain while it is open and read
the keys. The 300 s auto-lock limits WHEN, not WHO. What a stolen key buys: a malicious Windows update (Windows installs check only
the minisign signature); a macOS update is still refused by the app unless it is signed by the owner's Developer ID team (the
bundle check below). Keep untrusted code off this Mac, and rotate the key (`--replace`) after any doubt. Tightening it means a
password or Touch ID prompt on every publish, which the owner did not choose.

Rotation (`--replace`) never loses the old key: the new key is written under a `next` slot and proven by signing with the values read
back, the live key is copied to a `prev` slot (verified) before the live slot is touched, then `next` becomes live. An interruption
between any two writes leaves a complete old and a complete new key; `--recover` finishes it. Then put the new public key in
`plugins.updater.pubkey`, ship the transitional release (the first one carrying the new key) signed by the OLD key with
`publish-update.mjs --sign-with-prev-key`, ship later releases normally, and only then `--drop-prev`. A second `--replace` is refused
while a `prev` key is held, and so is a plain publish (see above).

`publish-update.mjs` also refuses, before signing anything: a pre-release version (unless `--prerelease`) and a version that is not
strictly newer than the `latest.json` already live (unless `--force-feed`). `gh release upload --clobber` is delete-then-upload, so a
failed `latest.json` upload is retried 3 times and, if it still fails, the tool says the feed may answer 404 until it is run again.

### In the app

`<App>/.../src/updater.rs` is a byte copy of `PlanMind/native/src-tauri/src/updater.rs` (group
`desktop-src-tauri-src-updater-rs`), inert until a shell adds:

- `Cargo.toml` (tauri and the CLI at 2.12 or later first):
  `[target.'cfg(any(target_os = "macos", windows))'.dependencies]` `tauri-plugin-updater = "2.14"`, `tauri-plugin-dialog = "2"`,
  `semver = "1"`; `serde_json = "1"` under plain `[dependencies]` (a shell that also builds for iOS needs it there: the `plugins`
  block makes `tauri::generate_context!()` name `serde_json`, and the phone build compiles that macro; PlanMind's
  `tools/test-native.sh` type-checks the iOS target to catch it); on macOS, `tar = "0.4"` and `flate2 = "1"`; and `[dev-dependencies]` `tauri = { version = "2", features = ["test"] }`.
- `tauri.conf.json`: `"plugins": { "updater": { "pubkey": "<public key>", "endpoints": ["<feed url>"], "requireSignedVersion": true } }`.
  The module turns itself off, saying why on stderr, if the block is missing, lax (no `requireSignedVersion`, a non-https endpoint,
  a `dangerous*` flag, `allowDowngrades`) or the key is empty. No capability or CSP change: it is driven from Rust only.
- the code: `#[cfg(desktop)] mod updater;` and, in `setup` BEFORE the window is built,
  `updater::init(app, updater::Options::default())?` (`Options { manual_only: true, ..Default::default() }` gives the menu item
  only, no background check). The build must NOT set `createUpdaterArtifacts` (CI has no key); `publish-update.mjs` makes them.

Behaviour: a "Check for Updates..." item (macOS: under About; Windows: Help), a background check 10 s after launch and daily, native
confirm dialogs, quiet failure for background checks, plain-word results for the manual one, a 256 MiB download cap, newer-only
versions, a hard timeout on the feed request (30 s) and the download (10 min; the one-check-at-a-time marker is always released),
and on macOS a check of the downloaded bundle (same bundle id, announced version, the running app's designated requirement)
before the plugin swaps it in. A running copy with no usable requirement gets no update: an ad hoc dev build accepts only a
Developer ID signature of the team named at compile time by the env `MINDSUITE_UPDATE_TEAM_ID` (unset: none), and an unsigned
or unreadable copy accepts none, so "any Developer ID" is never enough.

### Tests

`bash tools/ci/test-mac-sign-install.sh`, `bash tools/ci/test-macos-signing.sh` (fast, stubs); `bash tools/ci/test-updater.sh`
(cargo, the harness `tools/updater-harness` includes the shared updater.rs and tests it against a local fixture feed) and
`bash tools/ci/test-publish-update.sh` (real scratch keychain and signer, stub `gh`, the signatures re-verified by the Rust side).
The two cargo tests hold the heavy-build lock.

## MindSuite Desktop (the Electron shell)

`Desktop/` is an Electron app that hosts every app of the suite in one window: CalMind, MealMind and AcctMind from their bundled web exports, NoteMind and ScrollMind from their pinned builds, PlanMind and TaskMind as the live site. It is the suite's only desktop app (the Tauri desktop apps were folded into it on 2026-11-29; see "The retired Tauri desktop apps"). It ships on macOS (Apple silicon), Windows
(x64) and Linux (x64): the owner's decision of 2026-11-29. A release `MindSuiteDesktop/<x.y.z>` has two halves on one release page
and one feed release: the Mac half is signed, notarized, packaged and published by the local lane (`Desktop/tools/release-mac.cjs`,
`publish-desktop.cjs`); the Windows and Linux half is built, smoked and published by `.github/workflows/desktop-release.yml`, which
the tag push starts (below, "Windows and Linux").

### The retired Tauri desktop apps

CalMind, MealMind and AcctMind each had a standalone Tauri desktop app (`<App>/desktop/`), built for macOS by the app's lane
and for Windows, macOS and Linux by `<app>-release.yml` on GitHub, with a signed update feed (`<App>-updates`). On 2026-11-29
their desktop builds were folded into MindSuite Desktop. Their last Tauri desktop release (the one carrying `farewell.rs`)
showed a notice on every launch pointing to MindSuite Desktop and its download page (AcctMind's also handed its ledger over).
After it, the shells, their release workflows, the Release preflight and the desktop half of each lane were removed: those
apps ship web (the prod deploy), iOS and Android, their lanes refuse `--mac`, and an `<App>/x.y.0` tag of theirs starts no
workflow. Their old `<App>-updates` feed releases stay as they are; nothing publishes to them any more. PlanMind and TaskMind
keep their Tauri shells (`native/`) and lanes, so the shared Tauri pieces above (updater, feed tools, release workflows)
stay for them.

### What a release is

`npm run release:mac` (from `Desktop/`, Apple silicon only, under the heavy-build lock) builds, in this order: the staged hosted
apps and the unsigned app, then `tools/mac-sign-install.sh --no-install` (Developer ID, hardened runtime, secure timestamp, every
nested Mach-O re-signed inside-out including `scroll-pen` and `koffi.node`, notarized, stapled, arm64 only), then
`MindSuite-<v>-arm64-mac.zip` and its `latest-mac.yml`, then `MindSuite-<v>-arm64.dmg`, notarized and stapled by
`tools/ci/notarize-dmg.sh` and gated by `tools/ci/verify-macos-dmg.sh`, then `SHA256SUMS` and `release.json`. A release needs a
clean tracked tree under `Desktop/`. `--scratch` runs the same steps but marks the result as not releasable (and `--no-dmg`, with
`--scratch` only, skips the dmg and its Apple submission); `publish-desktop.cjs` refuses a scratch build. The signing identity,
team and notary profile (`DisplayMind`) resolve exactly as for the Tauri apps (the profile once, then used for the app and the dmg), from `Desktop/.local/machine.env`
(`APPLE_TEAM_ID`, optional `MAC_SIGN_IDENTITY`, `NOTARY_PROFILE`) or `MIND_SIGN_IDENTITY` / `MIND_NOTARY_PROFILE`.

Entitlements (`Desktop/entitlements.mac.plist`, used for the app and the Electron helpers): `com.apple.security.cs.allow-jit`
(V8 and WebAssembly) and `com.apple.security.device.camera` (NoteMind's camera pane, video only). Nothing else: no
`allow-unsigned-executable-memory`, no `disable-library-validation` (every library, including `koffi.node`, carries the same
team), no microphone. `release-mac.cjs` reads the signed app's entitlements back and refuses any other set. The hardened build was
launched from a scratch copy: the smoke test passes, `koffi.node` is mapped and NoteMind saves through it, `scroll-pen` runs.

### The hosted apps (why the Mac half is local)

Desktop does not contain NoteMind or ScrollMind source: `stage-local.cjs` copies their running parts out of the INSTALLED apps
(`/Applications/NoteMind.app`, `/Applications/ScrollMind.app`, or `MINDSUITE_NOTEMIND_APP` / `MINDSUITE_SCROLLMIND_APP`), and the
web exports of CalMind, MealMind and AcctMind from `CalMind/apps/app/dist`, `MealMind/app/dist` and `AcctMind/apps/app/dist`
(`npm --prefix <App> run export:web`; `MINDSUITE_CALMIND_DIST`, `MINDSUITE_MEALMIND_DIST`, `MINDSUITE_ACCTMIND_DIST`), each refused
unless its `index.html` loads its bundle from the app's own base path. So Desktop cannot
be built on a GitHub runner: there is no installed copy there. This lane is therefore LOCAL-ONLY, on a Mac that has the pinned
builds installed, and it is kept honest like this:

- `Desktop/runtime-pins.json` pins the bundle id and exact version of each hosted app. A different version stops the stage.
- Both must be intact (`codesign --verify --deep --strict`), signed by a Developer ID and by the same team as each other and as
  MindSuite itself.
- A release (`stage-local.cjs --release`, which `release-mac.cjs` passes unless `--scratch`) accepts only a hardened and notarized
  hosted app, so a release cannot embed a development build. A scratch build skips that check.
- What went in is recorded in `Resources/mindsuite-local/MANIFEST.json` inside the app (versions, team, SHA-256 of NoteMind's tree,
  of ScrollMind's `app.asar` and `scroll-pen`, of each web export's `index.html` and staged tree) and copied into `release.json`.
- `runtime-pins.json` also pins each app's public repository, tag and commit. Windows and Linux stage from those checkouts
  instead (`MINDSUITE_NOTEMIND_SOURCE`, `MINDSUITE_SCROLLMIND_SOURCE`; `--for <platform>` refuses any other host, and the Mac
  never stages from checkouts, because the hosted apps' native parts are the host's): the
  commit must be the pinned one; ScrollMind's checkout must have no tracked file changed (NoteMind's build rewrites its own
  icons and bundles, so the workflow checks NoteMind is clean right after the clone, before that build); ScrollMind's runtime files are its tracked `src/` files (the
  same 26 files as the installed 2.3.0's `app.asar`, compared byte for byte on 2026-11-29), and NoteMind's are its
  `npm run build` output `dist/NoteMind/resources/app`. `MANIFEST.json` then records `source: git`, the platform, the tags,
  commits and tree digests. A pin bump changes all three platforms at once.

The hosted NoteMind keeps its own updater inert (it only runs in a packaged NoteMind), and Desktop replaces NoteMind's
"Check for Updates" Help items with MindSuite's.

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

Installing it: `npm run install:mac` (= `sh tools/mac-sign-install.sh --install-prebuilt dist/release/signed/MindSuite.app`) verifies
the already signed, notarized, stapled app AS IT IS and swaps exactly those bytes into `/Applications` (no re-signing, no second Apple
submission, so the installed copy is byte-identical to the one in the published zip and dmg). The ad hoc MindSuite.app that may be there
now never updates itself (updates need a Developer ID signature), so this install is what starts the update line.

Before the FIRST release: the real Apple acceptance of the hosted binaries (`scroll-pen`, `koffi.node`, Electron's helpers and
Squirrel's ShipIt) is only proven by a real submission, and the earlier scratch run did not make one (the `DisplayMind` notary
profile was not in that shell's keychain). The first `npm run release:mac` is that proof: it stops after the first submission if Apple
answers Invalid and prints Apple's log. The staple wait is a budget (`MIND_STAPLE_TRIES`, default 30, every `MIND_STAPLE_WAIT` = 10 s).

### In the app

Every platform (`Desktop/platform.cjs` picks the updater: Squirrel.Mac, NSIS, AppImage or the .deb; Windows and Linux below).
`Desktop/updater.cjs`: a look 20 s after launch and every 12 hours, a `Check for Updates…` item in the MindSuite menu (Help on
Windows and Linux) (and in NoteMind's Help menu while NoteMind is the active tab), one prompt
per version, download only after Download, restart only after Restart to Update (the workspaces are flushed first;
`autoInstallOnAppQuit` is off). On macOS it is off unless the running copy is packaged, arm64, in a place it can be replaced (not a
dmg, not translocated) and signed by a Developer ID with the hardened runtime. On Windows and Linux it is off unless the copy is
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

### Windows and Linux

Decided by the owner on 2026-11-29: MindSuite Desktop ships on Windows and Linux as well as macOS. x64 only (NoteMind releases for Windows
x64 only and ScrollMind for x64; the Linux hosted NoteMind is built from the pinned source here, with no upstream Linux release
behind it; arm64 Windows and Linux are not built). Installers are NOT Authenticode signed, as for every suite
app; updates rest on HTTPS and the SHA-512 in the feed document.

| Platform | Files on `MindSuiteDesktop/<v>` and the feed | Feed document | Updates |
| --- | --- | --- | --- |
| Windows | `MindSuite-<v>-x64-setup.exe` (NSIS, one click, per user) | `latest.yml` | NsisUpdater, no elevation |
| Linux | `MindSuite-<v>-x86_64.AppImage`, `MindSuite-<v>-amd64.deb` | `latest-linux.yml` (AppImage first) | AppImageUpdater when `$APPIMAGE` is set; DebUpdater (pkexec/sudo `dpkg -i`) when dpkg owns `/opt/MindSuite` |

Each half also adds `SHA256SUMS-windows.txt` or `SHA256SUMS-linux.txt` to the release page (the Mac half's is `SHA256SUMS`).
An unpacked folder does not update itself, and Windows and Linux arm64 copies say so.

`.github/workflows/desktop-release.yml` (quiet CI: handoff, bot-only jobs, `continue-on-error`, self-retry up to three runs):
`prepare` checks the tag against `Desktop/package.json` and the notes file, and skips a platform whose live feed document already
announces the version; `build` (windows-latest, ubuntu-latest) clones NoteMind and ScrollMind at the pinned tag and checks the
commit, builds NoteMind, exports CalMind, MealMind and AcctMind, runs `npm run check`, stages with `--release --for <platform>`, runs electron-builder, runs the hidden
integration smoke (`test/smoke.cjs`) against the packaged app, then `tools/release-ci.cjs assemble` and `publish`. `publish`
refuses a scratch build, files that do not match their checksums or feed, a version not newer than the live feed document, a
missing tag or notes; it then creates the release page (`--latest=false`) or joins the one the Mac half made (adding missing files and
replacing this platform's files left by an earlier attempt, which the older live feed shows were never announced; a draft left by
an interrupted create is published once its files are in), creates the feed release if needed, uploads the installers, the feed document LAST,
reads it back and prunes that platform's installers beyond the newest two. The two halves never touch each other's files.
Preflight: `gh workflow run desktop-release.yml --ref main -f preflight=true` builds and smokes both, publishes nothing.

Platform code paths (`Desktop/platform.cjs`, tested on the Mac by `test/platform.test.cjs`): File/Help menus instead of the
app menu; the ScrollMind pen helper and its Input Monitoring prompt are macOS only; a hosted NoteMind opens project windows in
the standalone NoteMind (`%LOCALAPPDATA%\Programs\NoteMind\NoteMind.exe` on Windows; none on Linux, where that one command
fails with an error); the ScrollMind lease process inherits `--no-sandbox` when the app was started with it (an AppImage on a
system that restricts unprivileged user namespaces, such as Ubuntu 24.04, needs that flag or the .deb, which installs an
AppArmor profile). AppImageUpdater relaunches the new AppImage with no arguments, so before Restart to Update an AppImage started
with `--no-sandbox` sets `ELECTRON_DISABLE_SANDBOX=1`, which the relaunch inherits (`platform.keepNoSandbox`).

### First launch of the signed app

Changing the install from ad hoc to Developer ID changes the code identity macOS keys privacy grants on. The first launch of the
signed app may ask again for the Documents folder, camera access (NoteMind's pane) and Input Monitoring (ScrollMind's pen helper
`scroll-pen`); data in `~/Library/Application Support/MindSuite` and `~/Documents/ScrollMind` is not touched.
