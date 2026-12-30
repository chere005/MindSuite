<!-- AgentSuite:reference:begin -->
Read and follow the shared baseline at `~/GIT/AgentSuite/AGENTS.md` before working here.
If the checkout is elsewhere, locate `AgentSuite/AGENTS.md` beside this repository's main checkout.
The shared `dtp` and `tdtp` definitions, authorization, and installed result apply in every project and worktree; local lane details do not redefine them.
@~/GIT/AgentSuite/AGENTS.md
<!-- AgentSuite:reference:end -->

# Working in MealMind

CalMind's recipes + shopping list + pantry, on CalMind's server and accounts. Its ids that store data or identify an installed app are `chef`/`mealmind` (below). A CLONE of CalMind's `apps/app` and `packages/core` (upstream `../CalMind`; the synced server lives THERE). See `README.md`, `ARCHITECTURE.md`.

## Rules

- The parser and selected utilities use the monorepo's `@mind/core` package.

- **Stay a clone.** Product fixes go upstream in CalMind first, then are copied down deliberately. Written-down divergences: `core/shopping.ts`, `units.ts`, `grocery.ts`, `variant.ts`, the seed profile in `core/appconfig.ts` (`APP_SEEDS`; `normalize.ts` is an app wrapper over the shared body and `types.ts` a stub of it, both in `packages/mind-core`, with the `shopping`/`pantry` flags and `variants` optional there), screens in `ARCHITECTURE.md` "what was taken out".
- **`SYNC_SPACE` (`app/src/api.ts`) is a constant, never configurable** — a build aimable at CalMind's records silently merges two stores.
- **Never point a local build at the production API.** `config.ts` derives the API from the page ORIGIN; never hardcode `https://seancheren.com/...`.
- **Reminders are removed, but the `reminder` record type stays** — shopping and pantry rows are reminder records.
- **Version bump** (`npm run dtp` / `tdtp`: tools/dtp.sh, tools/tdtp.sh) moves two files together: `app/app.json`, `package.json` (package-lock.json follows). `node tools/release-versions.mjs [tag]` checks they agree; a new version-bearing file goes in that script AND the lane.
- **`ios.buildNumber` / `android.versionCode` move by hand** per device build, not per dtp.
- **Tags are `MealMind/x.y.0`**; pre-monorepo releases are `MealMind/legacy/x.y.z`, and the lane counts them as this app's (already-tagged checks).
- **Stored and installed ids are never renamed**: sync space `chef`, suite app key `mealmind` (`expo.slug`, `APP_ID`, app sign-in client, auth hold), `com.seancheren.mealmind` (scheme, iOS bundle id, Android package), storage keys `mealmind.*`, backup field `chef`. Renaming any of them signs every device out, strands data or installs a second app. The app key and scheme must match CalMind's `SUITE_SPACE_APPS` and the app sign-in registry (`packages/mind-server/lib/mindsuite-app-signin.php`); `../tools/check-app-ids.mjs` pins all four.
- **The mark is `assets/logo.svg`** (MM, `#ff8a47` on `#111111`). The PNGs in `app/assets` are drawn from it by the suite's `tools/make-app-icons.mjs` (icon and splash full-bleed opaque RGB; adaptive-icon, the Android foreground and monochrome the mark alone on transparency inside the safe zone; the favicon the rounded cut); `tools/check-icons.mjs` fails a stale one; `app.json` `expo.extra.markPath` carries the same path for the in-app mark (shared `Logo.tsx`). CalMind's chef-hat glyph for recipes stays.
- **Web deploy targets are fixed:** production by default (`--yes-prod`), TEST only with `--test`; each guards its own web root, origin and API, and web exports refuse `EXPO_PUBLIC_API_URL`. SSH login stays in gitignored `deploy.conf`; gates are mandatory.
- **Server suite gates deploy when it can**: `deploy.sh` runs CalMind's PHP suite from `$CALMIND_REPO` (default `../CalMind`), says so OUT LOUD if absent (live API `spaces` gate is then the only server check). `e2e-router.php` uses the same checkout.
- **`packages/core` is platform-free, ONE barrel (`src/index.ts`).** Import `from '@calmind/core'` only, no deep paths; a new core file is unreachable until the barrel names it.
- **Records = clear `id`/`type`/`updated`/`deleted` + opaque `payload`** (`core/types.ts`); folders/sections/calendars are records, items point at them BY ID.
- **`core/sync.ts` is the one engine**; `cursor` = "have everything up to seq N". Transport-agnostic. The server keeps the later stamp and replaces the WHOLE record, so a device with something to send pulls first and merges field by field (`core/conflict.ts`); two texts that clash are both kept, the other one as a second record ("… (other version)"). A field that holds its own copy while open saves through `engine.edit(rec, seen)`, never `put`.
- **The Recipe page writes only what was changed on it.** It reads a typed note with `recipeFromNote`, which cleans nothing; `recipeFromPages`/`recipeFromText` are for photos and pasted pages.
- **A new record kind, field or conversion** gets its line in `packages/mind-core/test/roundtrip.test.ts` and, if people write in it, in `WRITTEN` (`conflict.ts`).
- **`app/src/store.tsx` persists the snapshot to AsyncStorage IMMEDIATELY; only the network round-trip is debounced (800 ms)** — debouncing the persist lost an edit to a reload.
- **Recipes screen is `screens/Notes.tsx`** (record type still `note`); `screens/Shopping.tsx` exports `Shopping()` and `Pantry()` as `<FlagList kind>` reading `folder.payload[kind]`. Storage keys prefixed `mealmind.` and tagged by instance (shared origin with CalMind).
- **Snapshot is the device's only copy between syncs**: a store that will not parse is moved aside and reported, never treated as an empty account; ask what happens when a write fails.
- **`packages/mind-core/spec/*.json` is DATA the suite reads** (`spec.test.ts`, `protocol.json`), shared with CalMind web + native cores — behaviour changes amend the vector, never the test around it.
- **Spaces/filenames**: `space` is whitelisted in `sync_space()` (CalMind `server/lib/app.php`), never sanitised.

## Commands

```
npm run test            # core (test:core, --run) then app (test:app)
npm run typecheck       # tsc --noEmit over packages/core and app
npm run test:deploy     # breaks copies of deploy.sh; no network/SSH/deploy.conf, needs npm install
npm run test:round      # after export:web: every screen at every display scale, no pixelated rounded corner (-- --quick; needs Playwright, -- --playwright <dir>; AGENTSUITE_DIR; port 8800)
npm run test:phone      # after export:web: every phone screen at 320/390/430 has no text under 13, cut or overlapping, and 1280 keeps its sizes (-- --shots <dir>; port 8800)
npm run test:devices    # after export:web: two devices on one account lose nothing, and the Recipe page leaves a note alone; deploy.sh runs it (port 8800)
npm run test:kept       # after export:web: Sign out names unsaved changes, a refused edit of a partner's recipe and a damaged copy stay on the device until a press (port 8800)
npm run test:dblclick   # after export:web: a real, held double click on a section's name opens it for renaming (-- --playwright <dir>; port 8800)
npm -w @calmind/core run test -- --run test/shopping.test.ts
npm -w @calmind/core run test -- --run -t 'pantry'
```

- The core suite's `TZ=America/Chicago` is pinned in `packages/core/vitest.config.ts`, so npm and bare `vitest` both run pinned.
- **Rounded outlines**: the border of anything with a radius is `RING` and its padding `ringPad(n)` (`app/src/ring.ts`), never `1` or a hairline; a new control or state gets a stop in `tools/round-check.mjs` in the same change.
- No linter/formatter; typecheck + core suite are the whole static gate. npm workspaces: `packages/*`, `app`.
- Local run: three-line recipe in `ARCHITECTURE.md` (export web build, patch head, serve with `e2e-router.php` on 8792).

## Platforms

- **Web**: the only thing `deploy.sh` ships; no MealMind backend — syncs to CalMind's live API in the `chef` space, and the gate refuses to ship unless that API reports `chef`.
- **Desktop** (macOS, Windows, Linux): MindSuite Desktop (`../Desktop/`, its own release lane); the Tauri shell, its `Release` workflow, preflight and update feed are gone. The lane refuses `--mac`.
- **iOS**: `tools/build-platforms.sh --ios` (devicectl) installs to ALL THREE paired phones (the owner, Person B, Person C); a refusing phone is warned and skipped, step fails only if none took it.
- **iOS version and id**: sync `expo.version` into pbxproj `MARKETING_VERSION` + Info.plist (generated `app/ios` is reused while its workspace is named after `expo.name` and its pbxproj builds `ios.bundleIdentifier`; any other is regenerated with `prebuild --clean`), read both back, and refuse every phone if the BUILT `CFBundleShortVersionString` or `CFBundleIdentifier` != app.json's.
- **Machine env** (`.local/machine.env`, keys in `tools/machine.env.sample`): `APPLE_TEAM_ID`, `PHONE<N>_UDID|NAME|PERSON`, `MEALMIND_PHONES`.
- **No per-phone app cap**: team TEAMID0000 is PAID.
- **watchOS**: no target. **Android**: `tools/build-platforms.sh --android` on a local emulator.

## The release lane, end to end

- **This repo ships itself**: iOS/Android via its own `tools/build-platforms.sh` (run by dtp/tdtp). Step list is `tools/dtp.sh`'s head comment.
- **Platform flags**: `--ios`/`--android` select only that one; none = iOS + Android for tdtp, web only for dtp; `--web` = release with no platform builds; `tools/dtp.sh` takes the same flags.
- **dtp is fast, tdtp thorough**: tdtp adds typecheck, core and app suites and `test:deploy` before anything ships, and builds both phones by default.
- **Refuses BEFORE shipping, nothing touched**: HEAD not on `main`; uncommitted tracked changes; tree dirty after the pull (`git pull --autostash` exits 0 on a conflicted pop, so re-check); version not `x.y.z`; tag already exists.
- **A bumped-but-untagged version is SHIPPED AGAIN**, not skipped, so a failed lane re-run burns no number; verify every substitution after (a no-match substitution reports success).
- **`./deploy.sh --yes-prod`** ships the web, the only deploy; a failed deploy stops everything, never tagged around. It measures rounded corners before anything is uploaded: all fourteen scales, or three with `--quick` (dtp); nothing skips it.
- **Gate key**: under tdtp, `tools/gate-key.mjs` hashes everything tsc/vitest reads (minus version fields); deploy.sh skips its typecheck + core suite only if the tree still hashes to the key the full pass handed down (and says so), else runs them. `test:deploy` proves it.
- **Tag `MealMind/x.y.0`, push main and the exact tag with `--atomic`**, then `../tools/mindsuite-release.mjs record`. `--follow-tags` is per-ref so a tag could land while `main` is rejected. A refused push removes the local tag.
- **Device builds AFTER the push**, iOS then Android, one at a time never parallel; failure unpicks nothing: prints the `sh tools/build-platforms.sh --ios` to re-run, **ends the lane non-zero** (like the suite's `tools/suite/dtp.sh`).
- **Heavy-lock**: every platform block in `tools/build-platforms.sh` runs under `tools/heavy-lock.sh` (`/tmp/mind-heavy-<uid>.lock`, waits naming holder every 30 s, gives up after 30 min). It sees only builds that take it (the suite apps' platform blocks and the suite fallback `tools/suite/build-platforms.sh`).
- **Not locked, so serialize by hand**: TestMindSuite qdtp, `app/` `npm run ios`/`android`, terminal xcodebuild, Xcode GUI builds.
- **The web-build tools are CalMind's bytes too** (groups in `../tools/shared-files.json`): `tools/source-digest.mjs`, `patch-web-html.mjs`, `sw.js`, and `app-identity.mjs`; what makes them MealMind's is `tools/app-identity.json` (`appDir` `app`, `id` `mealmind`; app-owned, not listed) plus `app/app.json`'s `expo.name`. Fix the tools at the CalMind origin; change the JSON here.
- **The app's name on screen is `app/app.json`'s `expo.name`**, read by the shared `app/src/brand.ts` (`APP_NAME`) for `Login.tsx` (both copies of CalMind's) and the app-owned `components/ocr.ts`; renaming the app is an app.json change, never an edit to those files.
- **`tools/heavy-lock.sh` is CalMind's bytes** (a group in `../tools/shared-files.json`): fix the origin in CalMind, never here.
- **No shared-files gate in this lane**; CalMind's lane gate (`--app CalMind`) covers every group MealMind copies, and the core step of the suite's `tools/suite/dtp.sh` runs it too. This repo's members: `node ../tools/check-shared.mjs --app MealMind`.
- **Suite order**: `npm run tdtp -- all --platforms` (suite root, `tools/suite/dtp.sh`) runs core's checks, then CalMind, then MealMind (deploy needs CalMind's live API); the suite lane passes `--platforms` to apps carrying `tools/build-platforms.sh`.

## The photo reader (recipe import)

- **One OCR engine on every platform**: `@mind/core/ocr` (PP-OCRv5 mobile, `OCR_CONFIG`, the JS JPEG/PNG decoders, `createOcrEngine`); only the ONNX session runner differs (`app/src/ocr/runtime.ts` onnxruntime-react-native, `runtime.web.ts` onnxruntime-web for the browser and MindSuite Desktop). No platform OCR, no cloud. `packages/mind-core/src/ocr/ppocr-core.ts` is canonical (OCR_CONFIG v2). Pictures: shared decoders only (baseline and progressive JPEG, PNG); only a HEIC/WebP in a browser uses the browser's decoder (reading marked `platformDecoded`; a resized JPEG/PNG is not marked); CMYK/12-bit/arithmetic JPEG and over 50 MP are refused everywhere unless resized first. The picker asks for `quality: 1` (`ocr/readflow.ts`) so a picture at or below the target reaches the decoder as its own bytes.
- **Resize on the device first** (the owner, 2026-11-29; gave up bit-identical pixels across platforms for speed): a photo whose longest side exceeds `PHOTO_MAX_SIDE` (2560, `@mind/core/ocr` engine.ts) is resized by the platform BEFORE the JS decoder, to exactly `resizeTarget()` (both sides named, so no platform rounds its own way): `app/src/ocr/prepare.ts` = expo-image-manipulator (upright from EXIF on both phones, saved JPEG at `PHOTO_JPEG_QUALITY` 0.95, cache file deleted), `prepare.web.ts` = createImageBitmap `resizeQuality: 'high'` (canvas `imageSmoothingQuality: 'high'` fallback) and the pixels go straight to `readPixels`. Both read the size from the file's headers first (`pictureLayout`: JPEG SOF + EXIF, PNG IHDR), so a picture at or below the target is never decoded to learn it, and the phones resize in ONE native pass to the upright target. Phones: release every manipulator context and image in `finally` (their bitmaps are otherwise held until a JS GC), never hand over 50 MP (`MAX_JPEG_PIXELS`) to the native decoder, fall back to the own bytes on any native failure. Web: `imageOrientation: 'from-image'`, checked against the JPEG's EXIF (a browser that left it as stored gets the shared `orient()`). Tested with fakes in `app/test/ocr-prepare.test.ts`. The resampler is the ONLY per-platform difference; everything after it is the shared engine. A build without the manipulator's native module reads the photo's own bytes (whole-factor shrink in the engine, as before). Target and format were measured, not guessed: ARCHITECTURE.md "From photo". `ExpoImageManipulator` must be in the iOS Podfile.lock (`tools/build-platforms.sh` re-runs pod install otherwise).
- **`components/ocr.ts` and `components/RecipeImport.tsx` are app-owned** (CalMind's ocr.ts still runs Vision/tesseract; the `native-ocr` module is gone here). Parser: `core/recipeimport.ts` (handwritten fractions, servings, steps). A fraction rewrite of text that can be right as read ('14 tsp' for '¼ tsp') happens only when the reader doubted that word (`FRACTION_GUESS_BELOW`); every rewrite is offered as an unsure word. Review/save logic is `app/src/importflow.ts` (node-tested); with no recipe section, Save keeps the review open.
- **Models are Metro assets** (`app/assets/ocr/*.onnx`, `onnx` in `metro.config.js` assetExts, sha256 and size in `OCR_CONFIG.models`, checked by `app/test/ocr-assets.test.ts`): +29.3 MB in native builds, fetched on first read on the web. Never edit a model without bumping `OCR_CONFIG`.
- **onnxruntime-web is served from `app/public/ort-<version>/`**, staged by `tools/stage-ort-web.mjs` (run by `export:web` and `web`; gitignored); `ORT_WEB_DIR` must name the installed version. Needs `.mjs`/`.wasm` MIME types (`tools/web.htaccess`, `e2e-router.php`) and `'wasm-unsafe-eval'` + `connect-src blob:` in MindSuite Desktop's page policy (below).
- **The proxy worker detaches buffers**: the web runner copies each input tensor and model; drop a copy and the second recogniser reads a detached strip ("Tensor's size … does not match data length(0)").
- **Native**: autolink onnxruntime-react-native (its own config plugin uses the wrong pod path); `app/plugins/with-onnxruntime.js` pins Gradle and the iOS pod to its version, and `onnxruntime-c.podspec.json` checksum-pins Microsoft's NuGet archive for iOS.
- **One ONNX Runtime release**: onnxruntime-react-native, -web and -node are pinned to the same exact version (1.24.3, the newest react-native release); `app/test/ocr-assets.test.ts` fails when they part. Bump all three together, with `ORT_WEB_DIR`.
- **Consistency gate**: `app/test/ocr-consistency.test.ts` reads the fixtures on onnxruntime-node and -web and requires identical text equal to `fixtures/ocr/expected.json` (all at or below the target, so never resized: exact on every platform). The 12 MP fixture `photo-recipe-hand-noteworthy-12mp.jpg` is resized by each platform's resampler (`.ios.jpg`, `.android.jpg` stand-ins on node; `.web.png` Chromium, on -web; regenerate with `node tools/ocr-resize/make-fixtures.mjs`, macOS + `Desktop/node_modules`), plus the same photo stored sideways with EXIF 6 (`-exif6.*`; the web one is a size/difference report from the app's own `prepare.web.ts` run in Chromium): all must be exactly 2560 x 1920, with texts within `RESIZED_TOLERANCE` (1.5% of characters, same lines, a line differing only where the reader doubted a word), no worse than the 3 MP photo's own reading plus one edit, and the same parsed card. The phone fixtures are macOS STAND-INS (iOS drawn into Display P3 as UIGraphicsImageRenderer does; neither ran on a phone or simulator). Per-stage timing: `node tools/ocr-resize/bench-stages.mjs`. Node stands in for react-native (same release, same arm64 kernels) and `node --jitless` for Hermes; nothing here runs react-native or Hermes itself.
- **MindSuite Desktop** runs this web export (`../Desktop/local-apps.cjs`): MealMind's page policy adds `'wasm-unsafe-eval'` and `connect-src blob:` (the picked photo is a blob: URL; without it no photo reads there), and `.mjs`/`.wasm` are served with JavaScript/wasm types.

## The three lists, and the rules they keep

- **Shopping and pantry rows are both `reminder` records** in folders flagged `shopping` / `pantry`, rendered by one `<FlagList kind>`. `normalize`, under this app's `'lists'` profile (`core/appconfig.ts`), seeds exactly one of each and neither counts as an ordinary reminders folder — else the pantry is created on one load and deleted as a stray on the next. `test/seedsnapshot.test.ts` pins the seeded data byte for byte; change a seed there deliberately, never to go green.
- **The pantry SUBTRACTS**: anything on it is left off the shopping list entirely (not struck through). Matching lives in `core/shopping.ts`, on the ingredient NAME: 'flour' must never claim 'almond flour'.
- **Conversion within a DIMENSION only** (`core/units.ts`): cup = 236.588 ml, so cups + tbsp of a thing become one ml line; cup to GRAM needs per-ingredient density, so stays two lines.
- **Filed by ingredient, not measure** (`core/grocery.ts`, `ingredientAisle`) — else '3 cloves garlic' lands in the spice rack; the exception is `can`/`jar` (where it's SOLD).
- **Refresh is a LOOSER match, never a looser conversion**: `recombineLines` folds plurals/prep words, prefers bracketed metric, keeps the shortest merged name; never cross mass with volume; keep the prep-word list short ('dried', 'ground', 'whole' stay).
- **A variant names sections by TEXT, not index** (an index silently shifts); renaming a subheader detaches it visibly; `liveSections` drops names the card lacks.

## Traps

- **`simctl`/browser text injection lowercases and drops chars** (`**Ingredients**` → lowercase; a URL truncated at the first `.`) → read back what you typed before believing a failure.
- **Two-handled basket icon reads as a waste bin at tab-bar size** → use one arc over the top.
- **`␡` has no glyph in the app font** → renders a literal `DEL` box.
- **A `tauri://localhost` origin** (the old shell; `config.ts` keeps its tauri branch, CalMind's too) would derive a broken API → leave that branch alone.
- **Metro's port is not a constant** (8081 is usually CalMind's) → an allow-list of ports aimed at Metro's index.html and "server error"; `config.ts` matches the HOST.
- **`app/ios/build/` is NOT disposable** (ReactCodegen sources under `build/generated/ios/` come from `pod install`) → deleting it gives seven "Build input file cannot be found" errors; run `pod install` with the UTF-8 locale.
- **Disk-full kill leaves a Gradle LOCK** ("Cannot lock file hash cache … already been locked by this process", fails in <1 s) → `./gradlew --stop` and remove `app/android/.gradle`.
- **A Directions row must be NUMBERED or `splitRecipeBody` ends the block there** → a '- salt' fixture put half the card in `after`, looking like a variant leak; the fixture is wrong, not the parser.
- **`Modal` fades in** → a screenshot right after opening shows it half-transparent; wait.
- **The head patch IS the PWA**: `tools/patch-web-html.mjs` writes `sw.js`, `manifest.webmanifest` and injects the service-worker registration; `deploy.sh` patches; the registration is `.catch(...)`-guarded where a worker cannot register.
- **Local run needs CalMind's dev API on 8788 as well as the router**: `config.ts` returns `http://127.0.0.1:8788/api/index.php` for ANY localhost hostname (also in the exported bundle), so the page on 8792 talks to 8788, not the router's `/calmind/api` → start `php -S 127.0.0.1:8788 -t server/public` in CalMind (CORS open) or login fails against an empty port.
