<!-- AgentSuite:reference:begin -->
Read and follow the shared baseline at `~/GIT/AgentSuite/AGENTS.md` before working here.
If the checkout is elsewhere, locate `AgentSuite/AGENTS.md` beside this repository's main checkout.
The shared `dtp` and `tdtp` definitions, authorization, and installed result apply in every project and worktree; local lane details do not redefine them.
@~/GIT/AgentSuite/AGENTS.md
<!-- AgentSuite:reference:end -->

# Working in TaskMind


Private team task app (projects, tasks, subtasks, assignees, list and board, My tasks, comments, GitHub sync) for the owner and the partner now and a full team later. It graduates the interim page at seancheren.com/taskmind/. Read `README.md` for architecture and commands, `docs/GRADUATION.md` for what is ported and what is next.

- Behavior lives in `packages/core` and `server/lib`, with disposable regression fixtures. Views contain plumbing.
- The parser uses `@mind/core`; other shared files are copied byte for byte; `tools/shared-files.json` is the contract.
- Reuse seancheren-site's configured accounts and session. A site account is not a membership: every data request independently authorizes a workspace member (`team_member`, read on every call). Never add signup, public sharing, or a client-side-only access gate.
- Roles, the permission matrix and caps have one source, `packages/core/src/model.ts`; `server/lib/limits.php` is generated (`node tools/gen-limits.mjs`, `npm run check:limits`), never hand-edited.
- A hidden button is not authorization: the server answers the same matrix. A private project, its tasks, comments and events are never sent to someone not on it, and an id the viewer cannot see answers like one that does not exist.
- Never cache private responses, credentials, or task data in browser storage or a service worker. A failed read is never an empty workspace; an unreadable workspace fails closed (only the seed owners are told why).
- Deploy touches only `$PUBLIC_BASE/TaskMind` (a symlink), `$PUBLIC_BASE/.taskmind/` (public release dirs, denied to direct URLs) and `/home/protected/taskmind[-test]/` (lib releases). The data dir `/home/protected/taskmind-data[-test]`, credentials and the parent site's source never ride a deploy.
- Default deploy is test. Production needs `--prod --yes-prod`.
- The app is one Expo / React Native app, `apps/app` (CalMind's architecture): the web build (base /TaskMind, served behind `index.php`) and the iOS and Android apps. Phones sign in through `/account/app/` in the system browser (`apps/app/src/session.ts`, the `native_taskmind` credential), never an in-app form; the desktop is MindSuite Desktop. The old Tauri shells (`native/`) stay until their own retirement; the lane no longer builds them. No public app-store listing.
- The installed Mac app is always Developer ID signed, notarized and stapled (`tools/mac-sign-install.sh`, never ad hoc). Releases publish a notarized dmg and unsigned Windows installers from `taskmind-release.yml`; installed copies auto-update from the `TaskMind-updates` feed, signed locally with the update key in the updater keychain (never in a repo or GitHub secrets). No app release is marked Latest.
- Heavy builds (the Expo export, Xcode, Gradle, cargo) run under `tools/heavy-lock.sh`; the phone builds only through `tools/build-platforms.sh` (`--ios`, `--android`, `--dry-run`). The version lives in `package.json`, `apps/app/package.json`, `packages/core/package.json`, `apps/app/app.json` and the lock: `node tools/version.mjs check|bump`.
- The interim page lives in seancheren-site and keeps running until this app replaces it; read it, never edit it from here.
- Ports: 8870 for `npm run dev` and the native debug build's local preview, 8871 for e2e (`TASKMIND_PORT`, `TASKMIND_E2E_PORT`). Stop what you start.

## Traps

- **A first Android build needs the network** (Gradle and Maven dependencies for `expo prebuild` and `assembleRelease`); `apps/app/android` and `apps/app/ios` are generated and ignored, never edited.
- **`headers_list()` is empty under the CLI** → the gate case (`server/tools/cases/gate.php`) runs the real `api.php` under php-cgi; `PHP_CGI` names it when it is not next to `php`.
- **`check 'name' test A && grep B` in `tools/test-deploy.sh` runs the grep outside the check** → it asserts nothing. One condition per check, or the `p_*` helpers.
- **`index.php` and `api.php` run before the lib is found**, so each repeats the release-stamp and host-instance patterns inline → `team.php` (server case) fails if they disagree with `taskmind.php`.
- **`tauri.conf.json` takes no extra keys** beyond `plugins.updater` (the shared updater turns itself off unless that block is strict: pubkey, https endpoint, `requireSignedVersion`), and `dmg` is never built locally (create-dmg needs Finder: `--bundles app`; the Release workflow builds it).
- **The web e2e drives the Expo export, not source** → `npm run build` (export + package) after every app edit, then the spec; react-native-web renders `testID` as `data-testid` and the suite bar is the canon `SuiteTopBar.tsx` (find it by its testIDs).
- **`npm test` never runs `test:deploy:mutations`** (minutes); run it after changing `deploy.sh`, `dtp.sh`, `build-platforms.sh` or `package.mjs`.
- **The Android release key lives in `~/.config/taskmind/`, not the repo** → `t_platforms` runs with `HOME` set to a fake home so a test never makes or reads the real one; never point a test at the real `$HOME`.
