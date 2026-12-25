<!-- AgentSuite:reference:begin -->
Read and follow the shared baseline at `~/GIT/AgentSuite/AGENTS.md` before working here.
If the checkout is elsewhere, locate `AgentSuite/AGENTS.md` beside this repository's main checkout.
The shared `dtp` and `tdtp` definitions, authorization, and installed result apply in every project and worktree; local lane details do not redefine them.
@~/GIT/AgentSuite/AGENTS.md
<!-- AgentSuite:reference:end -->

# Working on MindSuite


- Follow the project directory's AGENTS.md. Install and run each app's commands there; the apps have separate dependencies and lockfiles.
- **CalMind's reminder and calendar integration is the suite's most critical feature:** reminders show on the calendar and open ones from earlier days move to today (on today only, not on their due date; the owner, 2026-12-18). `CalMind/tools/carryover-gate.sh` must pass before any CalMind deploy, suite lane (`tools/suite/dtp.sh`, `tools/suite/deploy.sh`) or MindSuite Desktop release uploads anything; never skip or weaken it.
- **PlanMind is only a consumer of CalMind data:** it reads, never writes or reshapes it, and must never break CalMind.
- Use one MindSuite worktree and scope commits to reviewed paths; releases use `AppName/x.y.0` tags and the root workflows.
- Apps version independently. After pushing its tag, each app lane (including DisplayMind) calls `tools/mindsuite-release.mjs record <App> <tag>` to advance MindSuite by one minor or use a pending `nextVersion` from `mindsuite.json`.
- Sign-in (passkeys, sessions, app sign-in) is a standing contract: read `docs/AUTH-CONTRACT.md` before touching `packages/mind-server/lib`, any copy of it, `/account/` or an app's sign-in path; change its listed invariants only on the owner's word, test instance first.
- Shared tooling lives in `tools/suite` (rules: `tools/suite/AGENTS.md`); shared code in `packages/` and `tools/shared-files.json`. There is no CoreMind component any more (folded in 2026-11-29; `CoreMind/x.y.0` tags are history).
- Run `npm run preflight` at the root and the affected app's checks before pushing; initial migration does not deploy any app.
- Keep deploy configs, local data, device credentials and parked Git work outside tracked paths.
- Public release notes use `App/docs/releases/<version>.md` or a plain app/version fallback; never copy commit/tag bodies or handoffs.
- Icons: `node tools/make-app-icons.mjs` draws every app's full icon set (layout in its header) from its `assets/logo.svg` (the suite logo: `Desktop/assets/logo.svg`); `tools/check-icons.mjs` fails a missing scenario, a stale raster or an app with a mark but no set. A Windows app takes an `.ico` made here (`--ico`), never a PNG: electron-builder leaves out 20 and 40 px, and a window given a PNG blurs it.
