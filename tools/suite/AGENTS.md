<!-- AgentSuite:reference:begin -->
Read and follow the shared baseline at `~/GIT/AgentSuite/AGENTS.md` before working here.
If the checkout is elsewhere, locate `AgentSuite/AGENTS.md` beside this repository's main checkout.
The shared `dtp` and `tdtp` definitions, authorization, and installed result apply in every project and worktree; local lane details do not redefine them.
@~/GIT/AgentSuite/AGENTS.md
<!-- AgentSuite:reference:end -->

# The suite's shared tooling (tools/suite)

Release orchestration, the platform-build origin and the suite's guards. Everything here runs from the suite root (each script `cd`s two levels up from itself); `MIND_DIR` points the release scripts at app checkouts elsewhere. The long form is [docs/SUITE-RELEASE.md](../../docs/SUITE-RELEASE.md). CoreMind/ held these until 2026-11-29; its `CoreMind/x.y.0` tags stay as history.

## Rules

- **Shared code lives elsewhere.** TypeScript bodies in `packages/mind-core` (`@mind/core`; apps reach them through one-line `packages/core/src/<m>.ts` stubs pinned by its `test/facade.test.ts`), PHP origins in `packages/mind-server`, and every other byte-identical app file is a group in `tools/shared-files.json`.
- **A shared file changes at its origin,** then the SAME BYTES go over its `copies` (`npm run check:shared -- --fix <id|all>`, clean tree only); never edit one copy alone. `shared-files.json` is hand-kept; never drop a group or copy to go green. `retry-installs.sh` here is the origin of every app's `tools/retry-installs.sh`.
- **The site's copies are `external` entries,** compared only by `npm run check:shared` (`--external`) against a sibling `seancheren-site` checkout (`MIND_SITE_DIR` names another; an absent one prints `skipped`: read the output, not the exit code).
- **Copies with no origin here** (both in standalone repos, e.g. NoteMind's and ScrollMind's `apple-signin.cjs`) are pairs in `check-sibling-copies.mjs`, run by `npm run check:shared` and preflight against `../<repo>` checkouts (`MIND_SIBLINGS_DIR` names another parent; an absent one prints `skipped`). `MealMind/packages/core` is a twin of CalMind's: every identical file is a group; `src/appconfig.ts` and `src/index.ts` differ on purpose. The app table (key, label, path, colour) is `packages/mind-server/assets/mindsuite-apps.json`, copied to `Desktop/apps.json` and the site's `lib/mindsuite-apps.json`; `Desktop/picker.{js,css}` is the origin of the site's `public/MindSuite/` copies.
- **The deploy graph lives only in `plan.sh`** (`ORDER`, `downstream_of()`, `resolve_plan`); `deploy.sh` and `dtp.sh` source it before reading flags; a new edge goes there. Deploys CASCADE; `--only` ships one thing.
- **`npm run dtp` / `tdtp` wrap `dtp.sh`**, the suite orchestrator (not a per-repo release script). No default target: pass one after `--`. tdtp (`--full`) runs each lane's tests first.
- **The core lane ships and tags nothing:** it runs `check:mind-core` and `tools/check-shared.mjs` (`--full`: also root `npm test` and `typecheck`), then refuses if `packages/` or `tools/` or a `downstream_of core` app has uncommitted tracked changes. `dtp.sh core` still ships the downstream apps after it unless `--only`; `deploy.sh core` drops apps that were there only by cascade.
- **A lane's non-zero exit means "shipped, a build is owed", not "stopped".** `dtp.sh` folds it into `PLATFORM_BAD`, continues, and ends non-zero itself. **The TAG is the evidence, never the exit code:** a tag the lane itself made, absent before it ran. A lane that failed BEFORE its tag stops everything; so does one killed by a signal (exit >128).
- **Mail is off by default:** `packages/mind-server/lib/mail.php` is the one SMTP transport (strict `mail_enabled`), tested by `packages/mind-server/tools/mail-test.php` against a fake local SMTP server; CalMind carries it byte for byte, seancheren-site keeps a hand-copied twin (not listed).

## Commands (from the suite root)

```
npm test                              # storage, auth (incl. webauthn, app sign-in) and mail PHP suites, then @mind/core's suite
npm run typecheck                     # @mind/core
npm run dtp -- all --plan             # resolve the release order and stop
npm run deploy -- all --dry-run       # every deploy step, writing nothing
npm run tdtp -- all --platforms       # test-first, whole suite, plus each app's platform builds
sh tools/suite/check-heavy-lock.sh    # after any change to CalMind/tools/heavy-lock.sh (~2.5 min; no lane runs it)
sh tools/suite/check-plan.sh          # release order and the .private-targets extension (seconds)
```

`npm ci --prefix tools/suite` installs the tsc, vitest and `@types/node` that `packages/mind-core` borrows (exact versions). They live here, not at the root, because a root `node_modules` would leak `@types/node` and the toolchain into every app by walk-up, and not in `packages/mind-core`, because the apps' lockfiles record that link target's dependencies.

## Platforms

- Each app carries `tools/build-platforms.sh`; `dtp.sh` DETECTS it and passes `--platforms` through as `--ios --android` to a lane with its own `--ios)` arm (MealMind, AcctMind: their desktop app is MindSuite Desktop; CalMind gets `--ios --android --mac --windows`, since it ships its own desktop app) or `--mac --ios --android` to one that takes those names (else bare; `--web` = release with no platform builds when the flag is unset). The suite owns the ORDER and the pass-through only.
- `build-platforms.sh` here is the **fallback** (run only for an app with no script of its own: today none) and the ORIGIN of the app copies; keep it complete. Its marked `devicectl_install` block must stay identical in every app (`check-locked-install.sh`).
- **Private targets:** one name per line in the untracked `.private-targets` at the suite root (per machine; default none); `plan.sh` appends them last and they run their own `tools/` lane, taking `--web` as a no-op.
- **Per-machine values** (devices, Apple team, people) live in the untracked `<app>/.local/machine.env` (`CalMind/tools/machine-env.sh`, shape in `CalMind/tools/machine.env.sample`); lanes stop naming the missing key (`check-machine-env.sh`). `check-personal-data.sh` fails on a UDID, team id, gmail address, `/Users/<name>/` path or any machine-file value in a tracked file; a list of SHA-256 digests of scrubbed values may sit untracked at `.local/personal-data.sha256` (never commit one).
- **Owed installs:** a phone that was away or refused is recorded under `~/Library/Application Support/MindSuite/{owed-installs.json,builds/}` (`MIND_OWED_DIR` overrides); `tools/retry-installs.sh` in each app retries quietly, naming phones by index only.
- **Heavy builds are serialized by a lock:** every platform block runs inside `heavy_lock` … `heavy_unlock` from `CalMind/tools/heavy-lock.sh` (byte for byte in every app). `check-heavy-lock.sh` uses its own scratch lock (`MIND_HEAVY_LOCK`).
- On macOS, use the machine's configured APFS build volume for build worktrees and session-specific Gradle caches. DerivedData follows the worktree, Gradle honors `GRADLE_USER_HOME`, and Android uses the installed SDK selected by `ANDROID_HOME`.

## Names and personal data

`check-names.sh` (`staged`, `message`, `tree`, `literals`, `history`, `mirror`) is run by `tools/githooks/` and the publish tools; its data files sit beside it (`placeholder-ids.txt`, `names-ratchet-exempt.txt`, the `names-strict` marker). `needles-init.sh` builds the untracked needle list. See docs/PERSONAL-DATA.md.
