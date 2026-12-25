# MindSuite guide

The long version of the [README](../README.md): everything it used to say.

Productivity tools bundled in one place, primarily for desktop. CalMind, MealMind, PlanMind, TaskMind natively. Public source for CalMind, MealMind, PlanMind, TaskMind, ReadMind and AcctMind, and the shared code and tooling they release with. Each project keeps its own package manager and toolchain. All of it uses one Git checkout.

[MindSuite for macOS](../Desktop/README.md) opens local CalMind in one workspace, with split view and tabs for the suite's web apps.

Run package commands inside the project, for example `npm --prefix CalMind run test:core` or `npm --prefix PlanMind run typecheck`. ReadMind uses `php ReadMind/tools/test.php`. The individual project AGENTS.md and README describe their gates.

From the suite root:

- `npm run preflight` checks the checkout, scripts, release planning and quiet CI. It does not deploy or use production data.
- `npm run check:shared` compares every byte-identical file listed in `tools/shared-files.json` with its origin (`check:drift` is an alias); `npm run check:mind-core` runs the shared TypeScript package's typecheck and tests.
- `npm run dtp -- all --plan` previews the release order. With release authorization, `npm run dtp -- --only CalMind` ships only CalMind; `tdtp` runs its full lane. Use `--platforms` to include device and desktop builds.
- MindSuite Desktop (`Desktop/`, `desktop-release.yml`) is the desktop app of every app here except CalMind; their own Tauri desktop builds and release workflows were folded into it (MealMind and AcctMind on 2026-11-29, then PlanMind and TaskMind after their farewell releases `PlanMind/1.7.0` and `TaskMind/1.3.0`), so the apps ship web, iOS and Android, and an app tag starts no workflow. PlanMind and TaskMind are Expo apps (web, iOS, Android) like CalMind's: their `dtp` deploys the web and installs the phone builds. CalMind is the exception: it ships its own desktop app (`CalMind/apps/desktop`, released on `CalMind/X.Y.0` with the `CalMindDesktop-updates` feed; Windows and Linux through the dispatch-only `calmind-desktop-release.yml`), and MindSuite Desktop only shows the pinned copy. A Desktop release is `MindSuiteDesktop/x.y.0` (Mac half local, Windows and Linux half `desktop-release.yml`).

New tags are `AppName/x.y.0`; the next release of an app is the next minor above its latest tag. This repository is a fresh start: history before the monorepo consolidation lives in the apps' original repositories, and the first tags here (`AppName/x.y.0`) mark the versions the apps had when it began. See [docs/CONTINUATION.md](CONTINUATION.md) for the state of work in progress.

## Shared code and tooling

- `packages/mind-core` (`@mind/core`) holds the shared TypeScript; `packages/mind-server` the shared PHP and its tests; `tools/shared-files.json` every other byte-identical file, kept identical by `tools/check-shared.mjs`. Change a shared file at its origin, then run the check; it names the copies that drifted.
- `tools/suite` holds the release orchestration (`dtp.sh`, `deploy.sh`, `plan.sh`), the fallback platform builder the apps' copies come from, and the suite's guards (names, personal data, machine env, locked installs, owed installs). Its rules are in [tools/suite/AGENTS.md](../tools/suite/AGENTS.md), the release doctrine in [docs/SUITE-RELEASE.md](SUITE-RELEASE.md).
- `npm ci --prefix tools/suite` installs the tsc and vitest `@mind/core` borrows; then `npm test` runs the shared PHP storage, auth and mail suites and `@mind/core`'s tests, and `npm run typecheck` its typecheck.
- CoreMind, the separate component that held this tooling, was folded into the suite root on 2026-11-29; its `CoreMind/x.y.0` tags stay as history.

Software licenses are available offline in the app settings and desktop menus. The notices cover locked npm packages and separately distributed native components and assets. Run `node tools/store/gen-notices.mjs --write` after dependency changes, and `npm run check:licenses` to verify the packaged notice data.

The code is BSD 3-Clause licensed; see [LICENSE](../LICENSE). Feel free to clone the suite and copy the shared code into your own apps. This is a personal project to have some fun with Claude Code, which generated essentially all of the code.

The suite's hooks are in `tools/githooks`: the name checks on every commit and push, and the public-remote ref guard. `sh tools/suite/arm-name-check.sh`, once per machine, turns them on in every clone of the public repository there, later ones included; its pre-push runs AgentSuite's pre-push (quiet CI) first, found in a sibling AgentSuite checkout or at `AGENTSUITE_DIR`.
