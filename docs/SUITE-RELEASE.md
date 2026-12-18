# Suite release: the map and the doctrine

The long form of the suite's shared tooling, written for agents and humans
both: what is in `tools/suite`, how a release moves, and why. How to WORK
there — the standing rules — is [tools/suite/AGENTS.md](../tools/suite/AGENTS.md);
nothing below contradicts it.

`tools/suite` holds the suite's release orchestration, the platform-build
origin and the guards. It ships to no platform and nothing imports it.
CoreMind/ held it until 2026-11-29, when it was folded into the suite root; its
`CoreMind/x.y.0` tags stay as history.

## Shared code

Three homes, all at the suite root:

- `packages/mind-core` (`@mind/core`): every shared TypeScript module body, the
  spec vectors (`spec/`) and the tests that pin them. Apps depend on it by a
  `file:` link and reach a module through a one-line stub in their own
  `packages/core/src` (`export * from '@mind/core/<name>'`);
  `test/facade.test.ts` pins each app's stubs and the package's closed import
  graph. It has no dependencies of its own and borrows the tsc and vitest
  installed in `tools/suite` (`npm run check:mind-core` at the root).
- `packages/mind-server`: the origin of the shared PHP files and their tests.
  Never deployed from there; each app deploys its own copy.
- `tools/shared-files.json`: every other byte-identical file, as groups of one
  `origin` (CalMind unless a superset lives elsewhere) and its `copies`, plus
  `external` entries for copies in the seancheren-site checkout.
  `tools/check-shared.mjs` compares them (`npm run check:shared`; `--app <Dir>`,
  `--external`, `--fix <id|all>`, `--list`) and fails on drift, a missing file,
  or a run that compared nothing. A file an app owns is simply not listed.

A shared fix lands at the origin, `--fix` copies the same bytes over the
copies, and `check:shared` proves it. CalMind's and AcctMind's release lanes
refuse on a red group; PlanMind and TaskMind run it as `check:core`; the core
lane runs it before anything downstream ships. seancheren-site's board sync runs
`tools/check-shared.mjs --app <App>` itself.

Per-app seams, so a shared body never forks for a value:

- `packages/core/src/appconfig.ts` (app-owned) holds `APP_SEEDS`, the seed
  profile `normalize` runs with; the body is `packages/mind-core/src/normalize.ts`
  (no profile means `SUITE_SEEDS`) and each app's `normalize.ts` is a wrapper
  defaulting to `APP_SEEDS ?? SUITE_SEEDS`. CalMind's is `null`; MealMind's is
  its `'lists'` profile. Their `test/seedsnapshot.test.ts` files pin the seeded
  data.
- `tools/app-identity.json` (app-owned: `appDir`, `id`) is read through the
  shared `tools/app-identity.mjs` by the web-build tools (`source-digest.mjs`,
  `patch-web-html.mjs`, `sw.js`, `desktop/stage-dist.sh`), which are the same
  bytes in CalMind and MealMind. The app's name on screen is
  `<appDir>/app.json`'s `expo.name`, exported as `APP_NAME` by the shared
  `app/src/brand.ts`.
- `packages/mind-core/spec/protocol.json` is a contract, not a copy: the
  record-id pattern and the sync batch limit. The client tests assert against
  it, and CalMind's own tests of the same terms also hold `server/lib/app.php`
  to it, so a server and a client cannot disagree about an id.

## The apps

| repo | what it is |
|---|---|
| CalMind | the origin: calendar/reminders/notes/habits/recipes, web+iOS+Android+macOS+watch, and the only full production server |
| MealMind | recipes + shopping list on CalMind's server, kept apart by a sync space |
| AcctMind | the ledger: a sibling RE-IMPLEMENTATION of the architecture, not a clone |
| PlanMind | a private planner with a PHP server: one Expo app for web, iOS and Android; MindSuite Desktop hosts it |
| TaskMind | a private team task app on PlanMind's pattern: one Expo app for web, iOS and Android; MindSuite Desktop hosts it |

AcctMind takes the fold rule through `@mind/core/folds` (its
`packages/core/src/folds.ts` is the one-line stub) and carries the drag rule
`packages/core/src/rowslots.ts` as a listed copy; both import nothing, which is
what lets a core whose tsconfig sets `"types": []` carry them. It also shares
the desktop shell's `build.rs` and the release helpers. Its pick bar is its own
fork of MealMind's.

PlanMind and TaskMind are private apps on CalMind's Expo architecture (one
`apps/app` for web, iOS and Android, behaviour in `packages/core`, a PHP server
in `server/lib`); MindSuite Desktop hosts them on the desktop (their Tauri
shells are retired). They share the themes, the suite top bar, the atomic
storage helper and its check, and the lane helpers. Neither is a private target in the `.private-targets` sense: their
lanes are tracked here, and `tools/suite/plan.sh` orders TaskMind after PlanMind.

### Private targets

Targets the owner keeps private are listed, one name per line, in an
untracked, gitignored `.private-targets` at the suite root (default: none;
the file is per machine). They share no file in `tools/shared-files.json`;
`tools/suite/plan.sh` appends them after the public targets, and `tools/suite/deploy.sh` /
`tools/suite/dtp.sh` run their own `tools/` lane.

## The map

```
tools/suite/plan.sh       The release graph (ORDER, downstream_of); sourced, never run.
tools/suite/deploy.sh     Deploy the suite, or one target and its downstream.
tools/suite/dtp.sh        The suite orchestrator behind `npm run dtp` / `tdtp`.
tools/suite/try.sh        The branch-local PlanMind and TaskMind web preview.
tools/suite/check-heavy-lock.sh  The proofs of the heavy-build lock
                  (CalMind/tools/heavy-lock.sh): each guarantee shown
                  holding, then broken out of a copy and shown caught.
tools/suite/build-platforms.sh  The fallback platform builder (see Platforms).
tools/suite/retry-installs.sh   Origin of every app's owed-install retry.
tools/suite/check-*.sh    The release-plan, locked-install, retry-installs,
                  machine-env, personal-data and names checks (preflight runs them).
packages/mind-server/tools/test-mindsuite-*.php  The shared-auth suites.
```

## Checking

```sh
npm ci --prefix tools/suite   # the tsc and vitest packages/mind-core borrows
npm test          # PHP storage, auth and mail suites, then @mind/core's suite
npm run typecheck # @mind/core
npm run check:shared          # every shared-files.json group, against its origin
sh tools/suite/check-heavy-lock.sh   # after a change to the heavy-build lock (~2.5 min)
```

## Local try builds

Run `npm run preflight -- --fast` for branch changes. It checks whitespace,
quiet CI and privacy, and runs core tests for changed pilot apps. Pass
`PlanMind` or `TaskMind` after `--fast` to select that app's core tests.
Releases use the full `npm run preflight`.

From a clean feature branch with the app's locked dependencies installed, run
`npm run try -- PlanMind` or `npm run try -- TaskMind`. The command uses the
normal web build in offline mode, stamps the checkout's build
`<app-version>-dev+<commit>`, and starts the app's loopback preview with a
disposable workspace. The preview needs the site's local source checkout for
the shared account page. Use `--build-only` for the packaged files under the
app's `dist/`, or `--port <port>` to select the preview port. The export takes
the shared build lock and exits promptly if another build holds it.

## Deploying

The core step ships to no server and no store, and tags nothing. It copies
nothing into the apps: it checks `@mind/core` and `tools/shared-files.json`.

```sh
npm run deploy -- all                # core's checks, then every app, in order
npm run deploy -- CalMind            # CalMind — and MealMind, which needs it
npm run deploy -- --only MealMind    # that one alone, cascade suppressed
npm run deploy -- all --plan         # resolve the order and stop
```

### Carry-over gate

CalMind's most critical feature is that reminders are part of the calendar and open ones from earlier days carry over to today. `CalMind/tools/carryover-gate.sh` replays `packages/mind-core/spec/carryover.json` through the rule every surface draws from (`--core`), drives the exported bundle in a browser (`--dist [DIR]`), checks the widget and watch seams (`--native`), or replays the vectors against a pinned tree (`--core-of DIR`). It has no skip flag and reads no skip variable; a missing tool or file fails it.

It runs before anything uploads:

- `tools/suite/dtp.sh` and `tools/suite/deploy.sh`: `--core`, after the pre-flight and before the first app lane, for every plan (`--only PlanMind`, `--dry-run`, `--quick` and `--full` too). A missing gate refuses.
- CalMind's own lanes: `server/deploy.sh` and `server/deploy-test.sh` (`--core`, then `--dist` on the exported bundle), `tools/dtp.sh` (`--core` before the version bump), `tools/build-platforms.sh` (`--core`; `--native` before iOS; `--dist` before the Mac desktop build), `calmind-desktop-release.yml` (`--core`).
- MindSuite Desktop, which hosts the pinned CalMind: `release-mac.cjs` runs `Desktop/tools/calmind-carryover-gate.cjs` on the staged CalMind (`--core`, then `--dist` on its `web/`) between staging and electron-builder and records the result in `release.json`; `publish-desktop.cjs` refuses a release without it or for another bundle. `desktop-release.yml` runs `--core` and `--core-of` the pinned tree; `release-ci.cjs` records it and refuses to publish without it.

Checks: `node --test tools/test-carryover-gate-wiring.mjs` (preflight, `--fast` too: every call is there, before the first upload, not behind a lane flag), `sh tools/suite/check-carryover-gate.sh` (a red or missing gate stops both suite lanes before any lane runs), `Desktop/test/calmind-gate.test.cjs`, CalMind's `tools/check-deploy-guards.sh`, and `npm run test:carryover`.

PlanMind only reads CalMind's data; its own `npm test` (in every PlanMind deploy) replays the same vectors through its PHP copy of the rule and proves it never writes CalMind's store (`PlanMind/TESTING.md`, "CalMind consumer boundary").

### The dependency graph, and why it cascades

```
core ──▶ CalMind, MealMind, AcctMind, PlanMind, TaskMind
CalMind ──▶ MealMind
```

Both edges are real, not tidy:

- **Core is the apps' checked source.** A change to `packages/mind-core` or a
  shared file changes their builds, so `dtp core` ships the downstream apps
  after core's checks (`--only core` stops at core). `deploy.sh core` runs the
  same checks, writes nothing, and drops apps that were here only by cascade.
- **MealMind has no server.** It syncs through CalMind's API in the `chef`
  space, and its own deploy REFUSES to ship unless the live API reports that
  space. CalMind must land first. That ordering used to live in somebody's
  memory; it lives in `tools/suite/plan.sh` now, which `tools/suite/deploy.sh`
  and `tools/suite/dtp.sh` both source — and that is the whole point.

`AcctMind`, `PlanMind` and `TaskMind` depend only on core, not on each other. A
private target is independent as well, for the reasons above.

## Platforms

The release lanes ship the **web** (and dispatch the Windows job in CI). The
three a web release does not ship by itself — **macOS, iOS and Android** — now
belong to the apps: every app carries its own `tools/build-platforms.sh`, and
each one's own lane runs it.

```sh
npm run dtp -- all --platforms                         # release each app, platforms and all
npm run dtp -- all                                     # the web only — the flag is the switch
(cd MealMind && sh tools/build-platforms.sh --ios)     # one app, one platform, by hand
```

**Who builds what is a rule with one home: tools/suite/AGENTS.md's Platforms section.**
The suite owns the ORDER and the pass-through; each app owns its own artifacts.
`tools/suite/build-platforms.sh` is still here, but as the FALLBACK for a checkout
predating 2026-08-23 — `npm run dtp` calls it for no app today.

The machinery is still shared; it just stopped being one script. Each app's
copy came down from `tools/suite/build-platforms.sh`, comments and all, the way the
other shared tool scripts do — because a device build, unlike a production document
root (the one thing that must never be built from a variable), has no
destination to get wrong. When the fallback does run, a platform failure is
reported rather than fatal — the release has already tagged and pushed by then
— but the run still ends non-zero, so "it all worked" cannot be read off the
exit status. Inside an app's own lane the split is sharper: the desktop bundle
is built BEFORE the tag, so a broken one stops the release and the re-run
reuses the version; the device builds run after the push, where a phone that is
not plugged in is reported and nothing more.

**One heavy build at a time is enforced among the builds that take the
lock.** Every platform block in `tools/suite/build-platforms.sh` — the Mac bundle, the
iOS build, the Android build — runs under `heavy_lock` from
`CalMind/tools/heavy-lock.sh`, a lock every app carries byte for byte as
`tools/heavy-lock.sh`.
It is a directory made with `mkdir`, which is atomic, at one per-user path
outside every repo, so two sessions, two checkouts or a lane and a hand-run
script all queue on the same one. A block that finds it held waits and says
whose it is, on the terminal; a holder that died is
taken over; a wait past 30 minutes fails the step rather than hanging the lane.
Overlap is what turned a 246 s AcctMind lane into a 1574 s one on 2026-09-30,
the night two sessions built at once (gradle 95 s → 412 s); waiting for the
other build costs only its remaining minutes. tools/suite/AGENTS.md's Platforms
section has the details, and `tools/suite/check-heavy-lock.sh` the proofs.

What takes it today: every app's `tools/build-platforms.sh` (PlanMind's and
TaskMind's too, each carrying the lock byte for byte), and
the fallback here. It looks for no build process, only for the lock, so it
does not see a build that never takes it: a private target's (in the dtp
ORDER, carrying no copy of the helper), the TestMindSuite forks', an xcodebuild, gradle or cargo typed by hand, or a
build started from Xcode's own window. Beside one of those, a lane still
builds at the same time.

**Android IS covered**, and has been since 2026-08-22 (`bf571bc`). Every app
builds `assembleRelease`, installs it, and LAUNCHES it on a reachable device —
an emulator already running, real hardware, or an AVD booted here when neither
is — and the step fails unless the process is still up afterwards. Nothing in
the suite has a release keystore; gradle signs both build types with the
auto-generated debug one, which is why the release APK installs as easily as a
debug build would. This paragraph said the opposite until 2026-08-23.

## Releasing the whole suite

```sh
npm run dtp -- all       # deploy, tag, push — every app, core's checks first
npm run tdtp -- all      # the same, with the full test run in each lane
npm run dtp -- CalMind   # CalMind and its downstream
```

Each repo's own `tools/dtp.sh` does the work; this adds the order and a
**pre-flight that checks every repo in the plan before the first one ships** —
a run that stopped at the third repo because it was on a branch would already
have tagged and pushed two releases, and those do not come back.

## What is deliberately NOT here

- **Each edition's seams**: the `packages/core/src/index.ts` barrels (the
  export set IS the edition), `store.tsx`, `chrome.tsx`, per-app screens that
  diverged by design.
- **Single-owner modules**: MealMind's `shopping.ts`, CalMind's request/QuickTick
  surface.
- **AcctMind's core and spec** — a re-implementation, documented above.
- **Deploy scripts and their guard provers** — three genuinely different
  scripts sharing doctrine, not code: per-app destination tables ARE the app.
- **The server** — CalMind's alone, by design; MealMind rides it via the sync
  space. Only the PHP files in `packages/mind-server` are shared (with
  PlanMind, TaskMind and the site).
