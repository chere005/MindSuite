# CalMind desktop

The canonical CalMind desktop app for macOS (Apple silicon and Intel), Windows (x64) and Linux (x64): one window around CalMind's own
web export, bundled in the app and served at `https://seancheren.com/calmind/` (the path its bundle is built for) under the
page policy the retired Tauri shell enforced. It syncs through the site's CalMind API and signs in through the system browser
(the suite's `/account/app/` PKCE sign-in, a one-shot loopback return on 127.0.0.1, the commands `appsignin-browser.ts` calls on
`window.__TAURI__.core.invoke`). Everything else (other sites, account pages, popups) opens in the system browser or is refused.

It is built, tested and released from `CalMind/` alone; it requires nothing of `../../../Desktop` (`test/desktop.test.cjs`
fails if it does). MindSuite Desktop's CalMind tab is this installed app: it reads `shell/`, `web/` and `package.json` from
it, carries no CalMind of its own, and adds only a pane and a session, so CalMind behavior belongs here.

| | |
|---|---|
| Bundle id | `com.seancheren.calmind.desktop` (the Tauri app's: it installs over one) |
| Version | `../app/app.json`'s; CalMind's lane bumps both |
| Release page | the `CalMind/<x.y.z>` tag's, "CalMind x.y.z (desktop)" |
| Update feed | `CalMindDesktop-updates` (never the retired `CalMind-updates`) |

## Layout

- `main.cjs` the app: window, menu, updater, test mode (`CALMIND_SMOKE_ROOT`, `CALMIND_SMOKE_API`).
- `shell/` the host contract (`calmind.cjs`): `local-app.cjs` (the page handler and policy), `preload.cjs`, `appsignin.cjs` +
  `signin-loopback.cjs` (the sign-in commands), `window.cjs` (the standalone window's lockdown).
- `platform.cjs`, `updater.cjs`, `update-guard.cjs` the per-platform choices and the updater (byte copies of Desktop's, kept in
  step by `../../../tools/shared-files.json`).
- `tools/` staging (`stage-web.cjs`) and release (`release-mac.cjs`, `publish-desktop.cjs`, `release-ci.cjs`, the signing scripts).

## Commands

```sh
npm --prefix ../.. run export:web     # CalMind's web export (once per change)
npm ci                                # this app's own dependencies (not a workspace)
npm run check                         # unit tests, no Electron needed
npm start                             # stage and run
npm run test:smoke                    # hidden smoke against the dev app; or node test/smoke.cjs <packaged executable>
npm run build:mac                     # ad hoc-signed dist/mac-universal/CalMind.app (run under the heavy-build lock)
```

Releases run from CalMind's lane after the tag is pushed: `tools/build-platforms.sh --mac` (export, `release:mac`,
`publish:mac`, `install:mac`) and `--windows`/`--linux` (dispatches `calmind-desktop-release.yml`, which builds, smokes and
publishes both). `../../../docs/PUBLISH.md`, "The CalMind desktop app", has the whole release.
