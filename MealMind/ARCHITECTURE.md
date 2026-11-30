# MealMind — architecture and operation

**This is a personal project to have some fun with claude code, which generated essentially all of the code, and the rest of this readme:**

The long version of [README.md](README.md): what this repo is, what each screen
does, what was deliberately removed from the app it was cloned from, how
accounts and records are split, and how it is run and shipped. It is written
for whoever comes to the code next, human or agent. [AGENTS.md](AGENTS.md) is
the companion piece — the standing rules, the wiring, the release lane step by
step, and the traps that have cost real time here. Where this file summarises
something AGENTS.md sets out in full, it says so rather than repeating it.

## What it is, and where it came from

CalMind's recipes, with a shopping list and a pantry, syncing through the same
server on the same account, at `/MealMind/` (AGENTS.md lists the ids that
store data or identify an installed app). It is a CLONE of CalMind's `apps/app` and
`packages/core`, not a rewrite — see `AGENTS.md` for the rules that keep it
one. It has been its own repo since 2026-08-22, extracted from
[chere005/CalMind](https://github.com/chere005/CalMind) with its history.

## The tree

```
app/            The Expo app, cloned from CalMind's apps/app.
packages/core/  The brain, cloned — plus shopping.ts, units.ts, grocery.ts and
                variant.ts, which have no twins upstream.
tools/          The web export's head patch, service worker, the deploy-guard
                prover, the macOS/iOS/Android builds, and the dtp/tdtp lanes.
deploy.sh       The web client deploy, to a fixed production or TEST target.
spec/           The behaviour contract, copied so core's suite runs here.
```

App-owned, not shared (not listed in `tools/shared-files.json`, plus the config seam): `app/src/components/ocr.ts`, `app/src/components/RecipeImport.tsx` and `app/src/ocr/` (the photo reader, below; CalMind's ocr.ts still runs Vision and tesseract.js); `app/src/api.ts` (SYNC_SPACE and the space field on every sync request); `app/src/components/FolderPick.tsx` (!payload.shopping filter, FolderDot split out, button-controlled open/onClose mode); `app/src/screens/RecipeEditor.tsx` (the Shop pill, addToShopping over the page's ingredients); `app/src/screens/Search.tsx` (no Events filter, kinds read Shopping/Recipes); `app/src/config.ts` (cross-path API derivation on the same origin, host-matched local dev); `packages/core/src/appconfig.ts` (this app's seed profile seam); `tools/app-identity.json` (appDir "app", id "mealmind"); `desktop/package.json`, `desktop/src-tauri/Cargo.toml`, `desktop/src-tauri/tauri.conf.json` (own name, identifier, URL, fixed 480-wide window, and the VERSION the release lane rewrites; the shared origins hold the shape, never the numbers).

## Platforms

The web app at [seancheren.com/MealMind](https://seancheren.com/MealMind) is an
installable PWA. TEST has the same client at `test.seancheren.com/MealMind`, using that origin's CalMind API.
iOS and Android come from
Expo, the macOS desktop shell is Tauri, and Windows `.msi`/`.exe` are built by
CI. Which of those this repo can build for itself, and which it cannot, is
AGENTS.md, "Platforms — what ships where, and how".

## The screens

Three tabs: **Recipes · Pantry · Shopping**.

- **Recipes** is CalMind's Notes screen, renamed. Only the labels moved — the
  record type is still `note`, the folder's app is still `notes`, and the
  recipe card, the measure badges, the scale row and the photo import are the
  same code CalMind runs. Renaming the data to change a word on screen would be
  a migration for nothing.
- **Variants** let one card hold several things you might make from it. The
  Cheese card is four — Ricotta, Mascarpone, Mozzarella, Burrata — sharing a
  page and a shopping list. A variant is a name plus a set of the card's own
  subheaders; choosing one from the dropdown beside ½×/1×/2× hides the rest,
  and everything before the first subheader is shared and always shown.
  *Manage variants* (the gear) adds, renames, deletes and re-ticks them.
- **Edit mode** is a top-bar button, and a long press or a double tap on any
  recipe gets you there too (the owner, 2026-08-21). In it, recipes carry a tick, a
  **Select all** sits beside the pencil, and the bar at the foot offers
  *Delete* (two presses, red on the first) beside *Add to shopping list*.
- **Choosing, cooking, editing** (the owner, 2026-11-21). At desktop size a tap
  on a recipe row selects that one recipe, shows it in the detail pane and
  brings up the bar (Cook, Add to shopping list); ticks add to the set, and
  several offer Make shopping list. Clear, Esc or a second tap deselects
  (`wideflows.ts`: `tapRecipe`, `tickRecipe`, `shownRecipe`,
  `recipeBarActions`). Cook is one recipe; **+ Add a recipe** inside Cook puts
  another on the stove in its own tab, and ✕ takes one off (`session.tsx`:
  `addToCook`, `dropFromCook`). A recipe opens read-only with Cook as its one
  prominent action; Edit recipe sits behind the **⋯** in the pane header, and on
  the phone's recipe page too.
- **Shopping** is the list those ticks fill. Pick several recipes, press *Add to
  shopping list*, and their ingredients arrive combined and **grouped by aisle**
  — produce, dairy, meat, dry goods, tins — in the order you walk a shop.
  Amounts are summed in ONE unit per thing: grams for mass, millilitres for
  volume, converted exactly. A cup to a tablespoon is a definition and is done;
  a cup to a gram needs a density that differs per ingredient and is refused,
  so those stay two lines. `core/shopping.ts` and `core/units.ts`, tested.
- **Pantry** is what you already have. It is the same screen as Shopping —
  same rows, same aisles — reading a different folder flag, and it
  **subtracts**: anything on it is left off the shopping list entirely rather
  than added and struck through.
- **Edit mode on both lists** is the Recipes tab's, on the same bar. *Select
  all* sits beside the pencil and is the way IN — it arrives in edit mode with
  everything picked — the tick boxes become round select circles while you are
  there, and the foot of the screen offers *Delete* (two presses, red on the
  first) beside **Refresh**. Refresh combines what is alike harder than the
  list could when the rows arrived from different places: plurals and
  preparation words folded together, a bracketed metric measure preferred to
  the cook's own — `2 cups (250 g) flour` counts as 250 g — and cups summed
  with tablespoons. It still will not turn a cup into a gram, because that
  needs a density (`core/shopping.ts`, `recombineLines`, tested).

- **From photo** (the owner's outcome: import handwritten recipe notes). On
  the Recipes list, *From photo* takes a picture or picks several (each one
  page of the same recipe), reads them ON THE DEVICE and opens a review: the
  photo beside the fields (above them on a phone), title, servings, each
  ingredient as amount · unit · name, the steps and the notes, all editable.
  Words the reader was unsure of are boxed on the photo and listed under the
  field that holds them; editing the field clears its mark. Nothing is written
  until *Save recipe*, which files an ordinary recipe at the top of the first
  section and opens it. The photo is not kept: notes have no attachments.
  With no recipe section to file it in, the review stays open and says so.
  The reader is the suite's shared OCR (`@mind/core/ocr`: the PP-OCRv5
  models and OCR_CONFIG v2 of NoteMind's unmerged `ocr/quality` branch) on
  one ONNX Runtime release — react-native on the phones, web (wasm) in a
  browser and MindSuite Desktop — with the pictures decoded by shared JS
  decoders (`app/test/ocr-consistency.test.ts`, on node and web).

  *Resize on the device first.* A phone photo (12 MP and up) is first resized
  by the platform's own image pipeline to one shared size, longest side
  `PHOTO_MAX_SIDE` = 2560 (`app/src/ocr/prepare.ts`: expo-image-manipulator,
  JPEG 0.95; `prepare.web.ts`: createImageBitmap, high quality, pixels handed
  straight to the engine), so the JS decoder never reads the full photo.
  Smaller pictures are read from their own bytes, exactly as before, and read
  the same on every platform; a JPEG's or PNG's size comes from its headers
  (`pictureLayout`), so they are never decoded just to learn it. A resized
  photo reads within 1.5% of characters across platforms (the resamplers
  differ; `app/test/ocr-consistency.test.ts`, on stand-ins for the phones),
  which the owner accepted for speed, and carries no "decoded by the platform"
  hint (only a large HEIC/WebP the browser resized does). On the phones every
  native context and image is released after the resize, a picture over 50 MP
  is never handed to the native decoder (the shared decoder refuses it), and a
  native failure falls back to the photo's own bytes. A photo stored sideways
  (EXIF 5-8) is resized upright everywhere; the browser is asked for
  `imageOrientation: 'from-image'` and checked against the JPEG's own EXIF.
  Measured 2026-11-29 on rendered 12 MP phone photos (NoteMind's benchmark
  layouts drawn at 4032 x 3024, `onnxruntime-node`, M1 Pro; the photo set and
  script were not kept, so this table cannot be re-run as is):

  | Longest side read | mean CER, 17 close-up photos | mean CER, 6 photos from further away |
  |---|---|---|
  | full 12 MP | 0.89% | 6.97% |
  | 2016 (the old whole-factor shrink, a box filter) | 0.82% | 7.98% |
  | 1280 | 0.65% | 8.86% |
  | 2048 | 0.61% | 9.60% |
  | **2560 (PNG / JPEG 0.95)** | 0.82% / 0.64% | **7.00% / 7.21%** |

  Read it as weak evidence: six far photos, means only (no per-photo spread
  was kept), not monotonic (1280 beats 2048 on far photos), and the 2016 row
  used a different resampler from the rest. Close-ups read alike at every
  size; 2560 was the only resized size within ~0.2 pt of full resolution on
  the far photos. JPEG 0.95 rather than PNG for the phones' resized file: CER
  within noise, 4.7x smaller, and its JS decode 37% faster in an interpreter.

  Time per read of the 12 MP fixture by stage, every size from ONE resampler
  (the Android stand-in's bilinear, JPEG 0.95), `node --jitless` (the Hermes
  stand-in), n = 3 each, ms mean (min..max), 2026-11-30
  (`node tools/ocr-resize/bench-stages.mjs`; resize time not included):

  | input | total | decode | detect | recognise |
  |---|---|---|---|---|
  | 12 MP JPEG, shrunk to 2016 inside the shared decoder (before) | 16571 (16546..16585) | 9467 (9448..9495) | 5883 (5870..5897) | 1218 (1215..1222) |
  | 1280 x 960 | 3717 (3696..3733) | 906 (900..913) | 1919 (1909..1929) | 889 (884..897) |
  | 2016 x 1512 | 9335 (9318..9349) | 2218 (2216..2220) | 5893 (5887..5900) | 1222 (1213..1228) |
  | **2560 x 1920 (now)** | 10909 (10901..10924) | 3576 (3566..3584) | 5968 (5962..5972) | 1362 (1359..1366) |

  The detect stage (contrast stretch, the resize to the detector's 1280-px
  input, the model, the boxes) costs the same ~5.9 s from 2016 to 2560 and
  ~1.9 s at 1280, where the picture already is the detector's size; which of
  its JS steps carries that has not been isolated. The native resize itself
  is ~0.2 s (macOS ImageIO stand-in). With JIT, 2026-11-29 (4 photos):
  1536 ms before, 1206 ms + ~170 ms resize after; MindSuite Desktop (Electron
  44, wasm, 1 thread, the fixture): 2231 ms before, 2002 ms after (resize 99
  ms, no JS decode). Hermes itself was not run (no Hermes VM here); its
  interpreter is in the range of V8's, so expect a phone read of roughly
  6-12 s after, from 9-19 s before.

  The recipe parser is
  `core/recipeimport.ts`: it puts back the fractions handwriting loses
  (`%`, `/4`, `1½4` → ½, ¼, 1 ¼; '14 tsp' → '¼ tsp' only when the reader
  doubted the 14), marks every such change for checking, lifts servings and
  finds a method written as plain lines.

The rules those three lists keep — why the pantry subtracts rather than strikes
through, why conversion stays within a dimension, why a row is filed by its
ingredient and not its measure, and why a variant names its sections by text
rather than by index — are AGENTS.md, "The three lists, and the rules they
keep".

## What was taken out

| Gone | Because |
|---|---|
| `Calendar`, `Habits`, `core/habit.ts`, `core/layout.ts` | not this app |
| `BalancedRow`, `CalendarPick`, `HabitEditor`, `HabitSectionManager`, `SectionPick`, `tickgrace` | the components of the Calendar, Habits and Reminders screens, which went with them |
| `Requests`, `Request`, the account badge, `core/meetreq.ts` | the public request page is CalMind's |
| `QuickTick`, `watch.ts` and `core/watch.ts`, the watch/widget targets | no watch, no widgets |
| `subs.ts`, `core/calsub.ts`, `core/ical.ts`, `core/rrule.ts` | calendar subscriptions belong to the calendar |
| the Event card on Add | an event is a calendar thing |
| `Reminders`, the Reminder card, and the general reminders FOLDER | The owner, 2026-08-21: "remove reminders from MealMind" — a general list is CalMind's job. The screen went then; the seeded folder named *Reminders* survived until 2026-08-22 ("that should have been removed completely") because the shape pass needed somewhere to file a stray reminder. The shopping list is that somewhere now, and an account that already grew the folder has it folded in — rows first, then the folder. The `reminder` RECORD stays: the shopping rows are reminder records, and Search finds them under **Shopping** |
| `core/markdown.ts` | it exports a Reminders view as Markdown, and there is no Reminders view |
| `core/chefdate.ts` | the dates CalMind keeps about MealMind recipes, which MealMind never sees |
| the repeat pill on Add | what is left there makes a recipe, and a recipe does not recur |
| the time field on Add | a time belongs to a reminder |
| core's calendar and habit STARTERS | records that would sync forever and never be drawn |

## Accounts and data

The owner, 2026-08-21: *"we might as well reuse calmind logins"*, and its own store.

Both, exactly:

- **The API is CalMind's** — `https://seancheren.com/calmind/api/index.php`.
  Same users, same tokens, same passkeys. There is no MealMind server.
- **The store is not.** Every sync sends `space: 'chef'`, and the server keeps
  one record file per user per space: `records-<user>.json` is CalMind's,
  `records-chef-<user>.json` is this one. See `records_file()` in
  `server/lib/app.php`.

The space is a CONSTANT in `app/src/api.ts`, never configurable: a MealMind
build that could be pointed at CalMind's records would merge two apps' stores
into whichever synced last.

With the suite's shared sign-in on, the web build (this page and CalMind's API share an origin) holds no token: no
session means `/account/?next=/MealMind/` and back on the suite cookie, with `X-CSRF-Token` on every write; native and the
desktop shell sign in through the suite's `/account/app/` in the system browser (`app/src/appsignin.ts`, PKCE, redeemed at
CalMind's `signin_redeem` with `space: 'chef'` like every call here) and keep the bearer form only against a server that is not
on shared sign-in. `app/src/api.ts` and `screens/Login.tsx` carry it, CalMind's `docs/api.md` describes it,
and `app/test/sharedlogin.test.ts` covers it.

The server endpoint can be selected for a build with `EXPO_PUBLIC_API_URL`,
for example `https://test.seancheren.com/calmind/api/index.php`. Set it in
`app/.env.local` or the build environment. Expo embeds it in web and native
bundles, so it is public configuration, not a place for secrets. When unset,
the web app keeps its origin-based routing and native builds keep their
production default. Changing this endpoint never changes the fixed `chef`
space.
`app/metro.config.js` folds every `EXPO_PUBLIC_*` into Metro's `cacheVersion`
(`app/metro-cache.js`), so changing the URL can never be answered from a warm
transform cache. The desktop shell's CSP `connect-src` follows it too:
`desktop/tauri.mjs` (what `npm -w @mealmind/desktop run dev|build` runs) swaps
the default `https://seancheren.com` origin in `tauri.conf.json` for the
configured server's (`desktop/csp.mjs`); unset leaves the config untouched.

`deploy.sh` **refuses to ship** unless the live API answers the public `spaces`
action naming `chef`. An API that does not know the parameter ignores it, and
then nothing errors while every MealMind record lands in CalMind's own store —
found weeks later, by a reminders list with recipes in it.

How the records themselves are shaped, how `core/sync.ts` merges them, and
where the app's one stateful seam lives are AGENTS.md, "How it is wired".

## Running it locally

```
npm install
npm run export:web && node tools/patch-web-html.mjs app/dist/index.html
CALMIND_DATA_DIR=/tmp/mealmind-dev-data php -S 127.0.0.1:8792 e2e-router.php
```

…then http://127.0.0.1:8792/MealMind/. The router serves this app at /MealMind
and CalMind's API at /calmind/api, which is the arrangement production has —
one origin, two paths. The API itself lives in the CalMind repo: the router
assumes a sibling checkout at `../CalMind` (`CALMIND_REPO` overrides it).

That is one server short of a working login, though, and the shortfall is not
obvious from the arrangement: `config.ts` returns
`http://127.0.0.1:8788/api/index.php` for ANY localhost hostname, so the page
served on 8792 does not talk to the router's own `/calmind/api` half — it talks
to 8788. Start CalMind's dev API there as well, `php -S 127.0.0.1:8788 -t
server/public` from the sibling checkout, or the login card fails against a
port with nothing on it while the router sits answering nothing. AGENTS.md's
traps set out why at length.

## Deploying

```
./deploy.sh --dry-run     # preview production
./deploy.sh --yes-prod    # deploy production
./deploy.sh --verify      # check production
./deploy.sh --test        # deploy TEST only
./deploy.sh --test --verify # check TEST
```

Production writes only `/home/public/MealMind`; `--test` writes only `/home/public/test/MealMind` and checks TEST's CalMind API. Both use a fresh origin-relative export, refuse an inherited API override, disable dotenv loading and retain all gates. The selected destinations and flags cannot be overridden by `deploy.conf`, which supplies the SSH login (gitignored — see `deploy.conf.sample`). A TEST refresh neither tags a release nor changes a version.

`npm run test:deploy` covers the fixed target guards and exercises dry-run, deploy and verification with stubbed build and network commands.

## Releasing

A release is one gesture, and it ships every platform this repo has — the web,
then the macOS bundle, then iOS and Android:

```
npm run dtp                      # deploy, tag, push — bumps the minor version
npm run tdtp                     # the same lane with the full test run in front
npm run tdtp -- --web            # the release only, no platform builds
npm run tdtp -- --mac            # …and just the desktop bundle
```

Naming a platform selects only it; naming none means all of them. Windows is
CI's alone, since Tauri does not cross-compile (see "Releases" below).

What the lane does in what order — why the desktop bundle comes before the tag
and the device builds after the push, why a device build that fails leaves the
release standing and still ends the lane non-zero — is `AGENTS.md`, "The release lane, end to end". It
is written once, there.

The platform builds live in `tools/build-platforms.sh`, runnable on their own:

```
sh tools/build-platforms.sh --mac --ios --android
```

## Releases

Pushing a namespaced version tag (`MealMind/1.52.0`) starts the **MealMind Release**
workflow (the suite root's `.github/workflows/mealmind-release.yml`), which builds the desktop installers on
GitHub's runners and attaches them to ONE GitHub release for that version. The
release is created as a draft and published only when every expected file is on
it:

| Platform | Files |
| --- | --- |
| Windows (x64) | `MealMind_<version>_x64_en-US.msi`, `MealMind_<version>_x64-setup.exe` (NSIS) |
| macOS (Apple silicon) | `MealMind_<version>_aarch64.dmg` (built with `--bundles dmg` passed in CI; `tauri.conf.json` is unchanged; Developer ID signed, notarized and stapled, the dmg wrapper too) |
| Checksums | `SHA256SUMS.txt` |

There is no Linux build and no Intel Mac build. Jobs, in order: `prepare` (the
tag must equal the version in every file that carries it: `package.json`,
`app/app.json`, `desktop/package.json`, `desktop/src-tauri/tauri.conf.json`,
`desktop/src-tauri/Cargo.toml`, checked by `tools/release-versions.mjs`; a tag
that is already a published release is refused; the notes are the tag's
`docs/releases/<version>.md`, else a plain "MealMind <version>"; the draft is created), then
`windows` and `mac` in parallel (typecheck, then the web export and head patch
as `deploy.sh` runs them, then `tauri build`; Windows installs the MSI on the
runner, checks it carries the pinned upgrade code (so it upgrades an
earlier MSI install instead of installing beside it), and checks it launches
and opens a MealMind window; the Mac job also
runs the test suites, which need a POSIX shell), then `publish` (every file is
there, `SHA256SUMS.txt` is attached, the release is published, never as the repo's
"Latest" because every app has its own release pages and update feed; a version
containing `-` is a pre-release instead). A missing file leaves the release a
draft.

**Cutting a release** is the lane: `npm run tdtp` (or `dtp`). It bumps the
version, deploys, builds the Mac bundle, runs the preflight, tags and pushes,
and after the device builds tdtp follows the release (`tools/gh-bot.sh
release`) and prints the published release's URL; dtp does not wait, and the
next lane run warns at its start if the last release never published. If the
release is not published, the deploy and tag stand; the lane reports the
failed jobs and ends non-zero, and the fix is to correct the cause and run
`gh workflow run mealmind-release.yml --ref <tag> -f tag=<tag>` (the full
namespaced tag, e.g. `MealMind/1.52.0`).

**Quiet CI** (AgentSuite/ci.md; `python3 ../AgentSuite/tools/check-workflows.py .`).
GitHub mails a run's outcome to whoever triggered it. A run a person starts
(the tag push, a dispatch, a re-run) runs only `handoff`, which dispatches the
same workflow as github-actions[bot]; the bot's run does the builds, so no
failure, timeout or runner GitHub never provides can mail anyone. Every job is
`continue-on-error`; the scripts read each job. A release run that ends with a
platform missing dispatches itself again (input `attempt`, three runs at most),
building only what the draft lacks.

**An existing tag with no release** (a past version, or after deleting a bad
draft): `gh workflow run mealmind-release.yml --ref main -f tag=<tag>` (e.g. `MealMind/1.52.0`; the workflow takes only `MealMind/` tags). It builds the tag's
own tree with the current workflow.

**Preflight** (`sh tools/preflight.sh [tag]`, run by the lane right before the
tag, skippable with `--skip-preflight`): pushes HEAD to a throwaway
`preflight/mealmind/<sha7>` branch, dispatches the release workflow there with `preflight=true`, waits,
prints PASS or FAIL naming the failed jobs and steps, and deletes the branch.
A preflight run builds everything (in the bot's run) but creates and uploads
nothing. Release workflows are dispatched by name, so the first
preflight needs `mealmind-release.yml` on `main`.

**No `actions/upload-artifact` or `download-artifact`**, anywhere in the
workflow: the account's Actions artifact storage quota is full and every run
that used it failed. Release assets do not count against that quota, so each
build job uploads straight to the draft with `gh release upload`.

**Installing.** The Mac app is Developer ID signed, notarized and stapled: open
the dmg and drag MealMind to Applications; Gatekeeper accepts it. The Windows
installers are NOT code-signed (no Authenticode certificate, by decision): the
first manual install shows "Windows protected your PC" (SmartScreen), where you
choose *More info*, then *Run anyway*. Updates installed from inside the app are not expected to
show that (unverified on Windows, see Updates). The release notes carry the same lines.

## Updates

Installed copies check for new versions themselves, through Tauri's updater
(`desktop/src-tauri/src/updater.rs`, shared byte for byte with the other Tauri
shells; it adds a "Check for Updates..." item under the app menu's About on
macOS and under Help on Windows, a check shortly after launch and daily,
and a plain-words answer to a manual check). Strictness it enforces whatever the
feed says: `requireSignedVersion` (a signed old archive cannot be re-announced as
new), only strictly newer versions, https only, and on macOS the downloaded
bundle must carry this app's bundle id, the announced version and the running
app's designated requirement (Developer ID, this team) before it replaces the
app.

- **Feed**: ONE fixed pre-release, `MealMind-updates`, of this repo
  (`https://github.com/chere005/MindSuite/releases/download/MealMind-updates/latest.json`),
  with `darwin-aarch64` and `windows-x86_64` entries. Never `releases/latest`.
- **Key**: MealMind's own minisign key pair. The public half is `plugins.updater.pubkey`
  in `tauri.conf.json`; the private half and its password exist only in the separate
  auto-locking updater keychain on the owner's Mac (`sh ../tools/updater-keygen.sh
  MealMind --status`), never in a repo and never in GitHub. CI therefore builds no
  update artifacts (`createUpdaterArtifacts` stays unset).
- **Publishing** is the lane's last step (`tools/publish-update.sh`, run by dtp/tdtp
  when the run installed the signed Mac build): after the Release workflow has
  PUBLISHED the installers, it downloads the Windows installers, refuses any whose
  SHA-256 the workflow's Windows job did not print into its log, and has
  `../tools/publish-update.mjs` verify the installed app (signed, notarized,
  stapled, arm64, this version), sign its re-archived `.app.tar.gz` and both
  installers, upload them, and write `latest.json` last. A web-only `dtp` installs no
  signed app, so it publishes no feed entry and says so; `sh tools/build-platforms.sh
  --mac && sh tools/publish-update.sh` catches the feed up.
- **Windows is unverified until a runner runs it**: the shared updater's logic is
  unit-tested and the Windows job runs those tests, but no machine here has run an
  N-1 to N update through a real NSIS installer.
- Rotation and key loss: `../docs/PUBLISH.md`, "Update keys". Losing the key strands
  installed copies.
