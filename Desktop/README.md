# MindSuite Desktop

One app for macOS (Apple silicon), Windows (x64) and Linux (x64).

MindSuite opens every app of the suite inside one workspace window: CalMind, MealMind, PlanMind, TaskMind, AcctMind, NoteMind and ScrollMind. It replaces the standalone desktop apps of CalMind, MealMind, AcctMind, PlanMind and TaskMind, whose last releases point here. In split view, the labelled tabs select the left pane and the top-bar icons select the right. App picker options let you choose apps, add spacers, and reorder both pickers. Drag the divider to resize the panes and move the right app picker with it. Double-click the divider to return to an even split. Arrow keys resize the focused divider and Enter resets it. On narrower windows the panes stack. Option+1 through Option+7 (Alt on Windows and Linux) select the app tabs. View › Split View is Option+Command+S on the Mac and `Ctrl+\` on Windows and Linux, where Ctrl+Alt is AltGr and types a letter.

CalMind, MealMind and AcctMind run their bundled web exports (`local-apps.cjs`), each in a session of its own and under the Content-Security-Policy their standalone shells enforced. CalMind and MealMind sync through the site's CalMind backend, as on the web, but sign in as their desktop shells did: through the system browser (where password managers and passkeys work), with the suite's `/account/app/` PKCE sign-in and a one-shot loopback return on 127.0.0.1 (`appsignin.cjs`, `signin-loopback.cjs`, the four commands their bundles call on `window.__TAURI__.core.invoke` through `calmind-preload.cjs` and `mealmind-preload.cjs`), keeping a scoped bearer session; the full-account cookie an older MindSuite let their panes hold is removed, so they ask for one sign-in. MealMind's recipe import gets one native capability, the in-app browser reader its standalone shell had (`pagereader.cjs`, through `mealmind-preload.cjs`): a link no plain fetch can read opens in a hidden window of its own, in an in-memory session cleared before and after, sandboxed with no preload or Node, http(s) to public hosts only, no popups, downloads or permissions, muted and time-bounded; only the page's markup comes back. AcctMind reaches no network: its ledger stays on the computer and, on macOS, is shared with the phone through the same iCloud Drive file the standalone app used (`acctmind.cjs`, the four commands of its old Tauri shell); the first time it opens it takes over the ledger the standalone app's last release left in `handoff/acctmind.json` in MindSuite's settings folder. ScrollMind runs the pinned ScrollMind’s renderer and document store (and, on macOS, its pen helper). Its editing pane opens the existing `~/Documents/ScrollMind` workspace. The two apps share ScrollMind’s single-instance lock, so open that workspace in either MindSuite or standalone ScrollMind. NoteMind runs the pinned NoteMind editor, drawing tools, and file services with its existing library and preferences. Its standalone editor and MindSuite share the same workspace lock. PlanMind and TaskMind load the suite's live web apps, as their standalone shells did: their pages are served with the server release they belong to. Their panes never render an account page either (`native-signin.cjs`, the retired shells' navigation table): the web gate shows the neutral `/account/app/native.php` status page, its "Sign in with MindSuite" runs the same system-browser sign-in, and the code is redeemed at `/account/app/session.php` for an app-only cookie in the pane's store. No pane renders `/account/` (other account pages open in the system browser), and no window renders Apple ID's sign-in pages (`web-contents.cjs`): NoteMind and ScrollMind sign in to iCloud in the system browser, on the site's `/account/apple/` page, which hands the sign-in back to the app on 127.0.0.1.

One sign-in covers every account app (`suite-signin.cjs`): the first CalMind, MealMind, PlanMind or TaskMind Sign in, or MindSuite > Sign In to MindSuite… (File on Windows and Linux), is one trip to the browser and one Continue for every one of the four that is signed out (an app already signed in is left out, so its credential is never replaced; the app that asked is always in); the site hands back one code per app, each redeemed as that app's own sign-in redeems it (a page that pressed Sign in gets its own code back; MindSuite redeems the others and a CalMind or MealMind card takes its session with `signin_suite_take`). Each app still signs out on its own; Sign Out of MindSuite signs every app out (`signin_signout_wait` for CalMind and MealMind, `session.php` sign-out for PlanMind and TaskMind). NoteMind and ScrollMind share one Apple ID (`icloud-share.cjs`): the token one app's iCloud bridge keeps is copied to the other's, and a sign-out of iCloud in either removes both; a bridge already running picks the change up when it next starts.

## Build on Apple Silicon

Use Node 22.12 or newer, fresh CalMind, MealMind and AcctMind web exports, and macOS installations of the pinned ScrollMind and NoteMind builds (`runtime-pins.json`; both must be signed by a Developer ID).

```sh
npm --prefix CalMind run export:web
npm --prefix MealMind run export:web
npm --prefix AcctMind run export:web
npm --prefix Desktop ci
npm --prefix Desktop run check
npm --prefix Desktop run build:mac
```

`build:mac` makes the local, ad hoc-signed app at `Desktop/dist/mac-arm64/MindSuite.app` for development. The staging script takes the web exports from `CalMind/apps/app/dist`, `MealMind/app/dist` and `AcctMind/apps/app/dist`, ScrollMind from `/Applications/ScrollMind.app`, and NoteMind from `/Applications/NoteMind.app`. Set `MINDSUITE_CALMIND_DIST`, `MINDSUITE_MEALMIND_DIST`, `MINDSUITE_ACCTMIND_DIST`, `MINDSUITE_SCROLLMIND_APP` or `MINDSUITE_NOTEMIND_APP` to use another checked build. The app icon is generated from the site's `mindsuite_logo_svg()`.

`npm run check` exercises the layout state, local asset routing, the platform choices (menus, pen helper, updater per platform), staging from the pinned checkouts, the updater and its guard, the feeds and both publishers. The hidden integration smoke uses disposable app, ScrollMind and NoteMind data on any platform, and opens the five local apps (AcctMind's bridge and handoff included). Run `npm run test:smoke` after staging the local runtimes (or `node test/smoke.cjs <packaged MindSuite executable>` against a built app). `npm run test:layout` needs no staged runtime: it runs the workspace window hidden with stub apps and checks that the panes fill the window as the menu bar comes and goes (full screen on Windows and Linux), that the keyboard never stays in a hidden pane, the narrow tab strip, the spacers and the menus.

## Windows and Linux

They are built by `.github/workflows/desktop-release.yml` on GitHub runners for a pushed `MindSuiteDesktop/<x.y.z>` tag. The hosted apps come from Git checkouts of NoteMind and ScrollMind at the tag and commit `runtime-pins.json` pins (NoteMind built with `npm run build`):

```sh
MINDSUITE_NOTEMIND_SOURCE=../../NoteMind MINDSUITE_SCROLLMIND_SOURCE=../../ScrollMind npm run build:windows   # or build:linux
```

Each runs only on its own system: the hosted apps' native parts (ScrollMind's `scroll-pen`, NoteMind's koffi build) are the host's, so the stage (`--for win32|linux`) refuses to make a Windows or Linux build on a Mac.

`npm run build:windows` makes `dist/MindSuite-<v>-x64-setup.exe` (NSIS, per user, not Authenticode signed by decision); `npm run build:linux` makes `dist/MindSuite-<v>-x86_64.AppImage` and `dist/MindSuite-<v>-amd64.deb`. `node tools/release-ci.cjs assemble|publish` writes and publishes their feed documents (`latest.yml`, `latest-linux.yml`).

## Signed release (local only)

`npm run release:mac` signs with the Developer ID, the hardened runtime and `entitlements.mac.plist`, notarizes and staples the app, then builds the zip, `latest-mac.yml`, the notarized dmg, `SHA256SUMS` and `release.json` in `dist/release`; `--scratch` builds the same into `dist/scratch` and cannot be published. `npm run publish:mac` publishes a release build. The app updates itself on every platform from one fixed feed release (one feed document per platform). This lane runs only on a Mac that has the hosted apps installed; see `docs/PUBLISH.md`, "MindSuite Desktop", for the pins, the feeds and the Windows and Linux half.
