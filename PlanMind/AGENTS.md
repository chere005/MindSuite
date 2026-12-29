<!-- AgentSuite:reference:begin -->
Read and follow the shared baseline at `~/GIT/AgentSuite/AGENTS.md` before working here.
If the checkout is elsewhere, locate `AgentSuite/AGENTS.md` beside this repository's main checkout.
The shared `dtp` and `tdtp` definitions, authorization, and installed result apply in every project and worktree; local lane details do not redefine them.
@~/GIT/AgentSuite/AGENTS.md
<!-- AgentSuite:reference:end -->

# Working in PlanMind


Private daily planner: shared by the owner and the partner, solo for every other signed-in account. Read `README.md` and `docs/GUIDE.md` for architecture and commands.

- Behavior lives in `packages/core` and `server/lib`, with disposable regression fixtures. Views contain plumbing.
- **CalMind consumer only:** PlanMind reads CalMind's store read-only (`server/lib/planner_calmind.php`). Never write, move, re-encrypt or reshape CalMind data, config or code paths; unticks and deletes of CalMind reminders stay in PlanMind's own marks file; CalMind never depends on PlanMind. The one exception (the owner, 2026-12-18): a tick of the person's own reminder is also made in CalMind by `server/lib/planner_calmind_tick.php` (a client-style commit under CalMind's lock; repeats roll like core `reminderToggle`), pinned by `server/tools/cases/calmind-tick.php`; nothing else writes there.
- **CalMind's reminder and calendar integration and carry-over is the suite's most critical feature.** PlanMind's copy of the rule replays `../packages/mind-core/spec/carryover.json`; no PlanMind change may fail or weaken CalMind's carry-over gate (`../CalMind/tools/carryover-gate.sh`).
- The parser uses `@mind/core`; other shared files are copied byte for byte; `tools/shared-files.json` is the contract.
- Reuse seancheren-site's configured accounts and session. Every data request must independently resolve its household from the gate's account before any store opens (owner/partner shared, anyone else solo); a missing `people` config is a 503 for everyone. Never add signup, public sharing, or a client-side-only access gate.
- The owner and partner share one encrypted store; every other account has its own solo store in `<data dir>/solo/<account>/` (one person, no Both, no chore seed, never migrated). The person filter changes the view only. Writes hold a lock and compare record revisions.
- Never cache private responses, credentials, or task data in browser storage or a service worker. The one exception (2026-12-28): words typed and not saved yet are kept there sealed, with a key only the signed-in session gets, until they are saved (`apps/app/src/unsent/`); nothing typed may be lost to a quit, an update or a crash. A new place that holds unsaved words gets a holder in `panels/unsent.ts`. Failed reads must never become empty data.
- Deploy touches only `$PUBLIC_BASE/PlanMind` (a symlink), `$PUBLIC_BASE/.planmind/` (public release dirs, denied to direct URLs) and `/home/protected/planmind[-test]/` (lib releases): Apache refuses symlinks into `/home/protected`, so public code lives in the docroot. Credentials, data and the parent site's source never ride a deploy.
- Default deploy is test. Production needs `--prod --yes-prod`.
- The app is one Expo / React Native app, `apps/app` (CalMind's architecture): the web export (base /PlanMind/) and the iOS and Android apps. Phones sign in through `/account/app/` in the system browser (the `native_planmind` credential), never an in-app form. The desktop is MindSuite Desktop's (`Desktop/`, another lane): PlanMind ships no desktop build, release workflow or update feed. No public app-store listing.
- **Rounded outlines**: the border of anything with a radius is `RING` and the padding beside it `ringPad(n)` (`apps/app/src/ring.ts`), never `1` or a hairline; a selected state changes the colour, not the width. `npm run test:round` (after `npm run build`; port 8797) measures every corner at every display scale; a new control or state gets a stop in `e2e/roundcorners.round.ts` in the same change.
- `npm run typecheck` covers the root (`packages`, `e2e`, `apps/app/test`) and `apps/app` (`tsc -p apps/app`); the old Vite DOM app is gone (git history keeps it).
- **The Android release key lives in `~/.config/planmind/`, not the repo** → `t_platforms` runs with `HOME` set to a fake home so a test never makes or reads the real one; never point a test at the real `$HOME`.
- The version lives in five files that must agree (`tools/version.mjs check`); `dtp` bumps them with `tools/version.mjs bump`, never by hand-editing one. `android.versionCode` never goes below the retired Tauri shell's code, or the APK cannot update it.
