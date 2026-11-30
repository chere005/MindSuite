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
                prover, the iOS/Android builds, and the dtp/tdtp lanes.
deploy.sh       The web client deploy, to a fixed production or TEST target.
spec/           The behaviour contract, copied so core's suite runs here.
```

App-owned, not shared (not listed in `tools/shared-files.json`, plus the config seam): `app/src/api.ts` (SYNC_SPACE and the space field on every sync request); `app/src/components/FolderPick.tsx` (!payload.shopping filter, FolderDot split out, button-controlled open/onClose mode); `app/src/screens/RecipeEditor.tsx` (the Shop pill, addToShopping over the page's ingredients); `app/src/screens/Search.tsx` (no Events filter, kinds read Shopping/Recipes); `app/src/config.ts` (cross-path API derivation on the same origin, host-matched local dev); `packages/core/src/appconfig.ts` (this app's seed profile seam); `tools/app-identity.json` (appDir "app", id "mealmind").

## Platforms

The web app at [seancheren.com/MealMind](https://seancheren.com/MealMind) is an
installable PWA. TEST has the same client at `test.seancheren.com/MealMind`, using that origin's CalMind API.
iOS and Android come from
Expo. The desktop app is MindSuite Desktop (`../Desktop/`, its own release
lane); the standalone Tauri shell and its Release workflow were retired on
2026-11-29.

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
session means `/account/?next=/MealMind/` and back on the suite cookie, with `X-CSRF-Token` on every write; native and
MindSuite Desktop sign in through the suite's `/account/app/` in the system browser (`app/src/appsignin.ts`, PKCE, redeemed at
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
transform cache.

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

A release is one gesture: the web, then iOS and Android:

```
npm run dtp                      # deploy, tag, push — bumps the minor version
npm run tdtp                     # the same lane with the full test run in front
npm run tdtp -- --web            # the release only, no platform builds
npm run tdtp -- --ios            # …and just the phones
```

Naming a platform selects only it; naming none means iOS and Android for tdtp
and none for dtp. `--mac` is refused: the desktop app is MindSuite Desktop
(`../Desktop/`), released by its own lane. There is no MealMind GitHub Release
workflow any more.

What the lane does in what order — why the device builds come after the push,
why a device build that fails leaves the release standing and still ends the
lane non-zero — is `AGENTS.md`, "The release lane, end to end". It is written
once, there.

The platform builds live in `tools/build-platforms.sh`, runnable on their own:

```
sh tools/build-platforms.sh --ios --android
```
