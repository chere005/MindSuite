# MindSuite

Public source for CalMind, MealMind, PlanMind, TaskMind, ReadMind and AcctMind, and the shared code and tooling they release with. Each project keeps its own package manager and toolchain. All of it uses one Git checkout.

[MindSuite for macOS](Desktop/README.md) opens local CalMind and ScrollMind in one workspace, with split view and tabs for the suite's web apps.

Run package commands inside the project, for example `npm --prefix CalMind run test:core` or `npm --prefix PlanMind run typecheck`. ReadMind uses `php ReadMind/tools/test.php`. The individual project AGENTS.md and README describe their gates.

From the suite root:

- `npm run preflight` checks the checkout, scripts, release planning and quiet CI. It does not deploy or use production data.
- `npm run check:shared` compares every byte-identical file listed in `tools/shared-files.json` with its origin (`check:drift` is an alias); `npm run check:mind-core` runs the shared TypeScript package's typecheck and tests.
- `npm run dtp -- all --plan` previews the release order. With release authorization, `npm run dtp -- --only CalMind` ships only CalMind; `tdtp` runs its full lane. Use `--platforms` to include device and desktop builds.
- CalMind, MealMind and AcctMind have their own desktop release workflow (`calmind-release.yml`, `mealmind-release.yml`, `acctmind-release.yml`, started by an `AppName/x.y.0` tag). To release or retry an existing tag, dispatch it from the suite root with the full namespaced tag, for example `gh workflow run calmind-release.yml --ref CalMind/1.58.0 -f tag=CalMind/1.58.0`; never `gh run rerun`. From the project's directory, `sh tools/preflight.sh <version>` builds that commit in CI without publishing. TaskMind has the same kind of workflow (`taskmind-release.yml`, started by a `TaskMind/x.y.0` tag: a signed, notarized Apple-silicon dmg, then the Windows installers). PlanMind has none: it is one Expo app (web, iOS, Android) like CalMind's, its `dtp` deploys the web and installs the phone builds, and MindSuite Desktop hosts it on the desktop.

New tags are `AppName/x.y.0`; the next release of an app is the next minor above its latest tag. This repository is a fresh start: history before the monorepo consolidation lives in the apps' original repositories, and the first tags here (`AppName/x.y.0`) mark the versions the apps had when it began. See [docs/CONTINUATION.md](docs/CONTINUATION.md) for the state of work in progress.

## Shared code and tooling

- `packages/mind-core` (`@mind/core`) holds the shared TypeScript; `packages/mind-server` the shared PHP and its tests; `tools/shared-files.json` every other byte-identical file, kept identical by `tools/check-shared.mjs`. Change a shared file at its origin, then run the check; it names the copies that drifted.
- `tools/suite` holds the release orchestration (`dtp.sh`, `deploy.sh`, `plan.sh`), the fallback platform builder the apps' copies come from, and the suite's guards (names, personal data, machine env, locked installs, owed installs). Its rules are in [tools/suite/AGENTS.md](tools/suite/AGENTS.md), the release doctrine in [docs/SUITE-RELEASE.md](docs/SUITE-RELEASE.md).
- `npm ci --prefix tools/suite` installs the tsc and vitest `@mind/core` borrows; then `npm test` runs the shared PHP storage, auth and mail suites and `@mind/core`'s tests, and `npm run typecheck` its typecheck.
- CoreMind, the separate component that held this tooling, was folded into the suite root on 2026-11-29; its `CoreMind/x.y.0` tags stay as history.

The code is BSD 3-Clause licensed; see [LICENSE](LICENSE). Feel free to clone the suite and copy the shared code into your own apps. This is a personal project to have some fun with Claude Code, which generated essentially all of the code.

The suite's hooks are in `tools/githooks`: the name checks on every commit and push, and the public-remote ref guard. Install them with `git config core.hooksPath "$(pwd)/tools/githooks"` from the suite root; its pre-push runs AgentSuite's pre-push (quiet CI) first, found in a sibling AgentSuite checkout or at `AGENTSUITE_DIR`.
