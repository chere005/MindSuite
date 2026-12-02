<!-- AgentSuite:reference:begin -->
Read and follow the shared baseline at `~/GIT/AgentSuite/AGENTS.md` before working here.
If the checkout is elsewhere, locate `AgentSuite/AGENTS.md` beside this repository's main checkout.
The shared `dtp` and `tdtp` definitions, authorization, and installed result apply in every project and worktree; local lane details do not redefine them.
@~/GIT/AgentSuite/AGENTS.md
<!-- AgentSuite:reference:end -->

# Working in PlanMind


Private shared daily planner for the owner and the partner. Read `README.md` for architecture and commands.

- Behavior lives in `packages/core` and `server/lib`, with disposable regression fixtures. Views contain plumbing.
- The parser uses `@mind/core`; other shared files are copied byte for byte; `tools/shared-files.json` is the contract.
- Reuse seancheren-site's configured accounts and session. Every data request must independently authorize `alex` or `sam`. Never add signup, public sharing, or a client-side-only access gate.
- Both people share one encrypted store. The person filter changes the view only. Writes hold a lock and compare record revisions.
- Never cache private responses, credentials, or task data in browser storage or a service worker. Failed reads must never become empty data.
- Deploy touches only `$PUBLIC_BASE/PlanMind` (a symlink), `$PUBLIC_BASE/.planmind/` (public release dirs, denied to direct URLs) and `/home/protected/planmind[-test]/` (lib releases): Apache refuses symlinks into `/home/protected`, so public code lives in the docroot. Credentials, data and the parent site's source never ride a deploy.
- Default deploy is test. Production needs `--prod --yes-prod`.
- The app is one Expo / React Native app, `apps/app` (CalMind's architecture): the web export (base /PlanMind/) and the iOS and Android apps. Phones sign in through `/account/app/` in the system browser (the `native_planmind` credential), never an in-app form; the desktop is MindSuite Desktop. The old Tauri shells (`native/`) stay until their own retirement. No public app-store listing.
- `npm run typecheck` covers the root (`packages`, `e2e`, `apps/app/test`) and `apps/app` (`tsc -p apps/app`); the old Vite DOM app is gone (git history keeps it).
- **The Android release key lives in `~/.config/planmind/`, not the repo** → `t_platforms` runs with `HOME` set to a fake home so a test never makes or reads the real one; never point a test at the real `$HOME`.
- The installed Mac app is always Developer ID signed, notarized and stapled (`tools/mac-sign-install.sh`, never ad hoc). Releases publish a notarized dmg and unsigned Windows installers from `planmind-release.yml`; installed copies auto-update from the `PlanMind-updates` feed, signed locally with the update key in the updater keychain (never in a repo or GitHub secrets).
