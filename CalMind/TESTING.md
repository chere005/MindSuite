# What the tests cover — and what still needs an eye

The suite's bargain carries over: **change a feature, change its test in the
same commit; add a feature, add a test with it; fix a bug, add the case that
would have caught it.** This file is the map of which harness watches what,
and what nobody watches but a person. Keep it in step, or a thing ends up in
neither list and nobody is looking at it.

## Every harness, in one place

Nine run against the working tree; three more exist only against a deployed
instance (`smoke-live.sh` and the two CALMIND_LIVE_URL Playwright specs — the
passkey ceremony and the watch-tick round trip, both further down). Four
of the nine are the deploy gate — WebKit joined it after being manual cost a
real bug (its own section below). The other four have to be *remembered*,
which is why they are listed here rather than left to be discovered.

| run | what it watches | in the deploy gate? |
|---|---|---|
| `npm run test:dev` | the between-runs mini-suite: both typechecks, core, server, counts — ~30s, no browser, no export | (it IS four of the gates, run early) |
| `npm run test:core` | the behaviour itself, incl. the `packages/mind-core/spec` replay | **yes** |
| `npm run test:server` | the API over real HTTP on a scratch dir | **yes** |
| `npm run test:keyboard` | the NATIVE notes keyboard on a disposable simulator (XCUITest, `apps/app/uitests`): fast Return/Return/typing in lists, the Done bar, drag-dismiss, saved across reopen and relaunch, a new note's title typed straight after a launch, counted over `TITLE_RUNS` relaunches (#167); a fixture API, throwaway account and simulator, all removed after (#126; ~10 min warm, needs xcodegen; `ONLY=<target/class/test>` runs one test) | no — run after native input changes |
| `npm run test:iosgen` | when the iOS lane must regenerate `ios/` (#121 Pods gone, #159 stale/missing codegen) and when a version bump or Swift edit must not — on a fake app, no Xcode | yes (in test:dev) |
| `npm run test:contract` | black-box API checks on a disposable local server, or a supplied URL | no |
| `npm run test:e2e` | gestures, real mouse, on the EXPORTED app | **yes** |
| `npm run test:webkit` | the spine + header rules + scaling, in the owner's engine | **yes** |
| `npm run test:round` | every rounded corner on the exported app, measured in screenshots at each display scale (100 to 250%, phone 1.5x to 3x) and window size, dark and light, with AgentSuite's `tools/round-check` (`AGENTSUITE_DIR`, beside the MindSuite checkout by default); `CALMIND_ROUND=quick` runs three scales, `CALMIND_ROUND_OUT=dir` keeps crops of what failed, `CALMIND_ROUND_SHOTS=dir` every measured screen; port 8796 | **yes** |
| `npm run test:e2e:shared` | the web build on the suite's shared sign-in, against the real API and the real `/account/` page of a site checkout (`CALMIND_SITE_LIB_TEST`), port 8795 | no |
| `npm run test:watch` | both Swift clock copies; core's JSON through the wrist's real decoder, `drawnGroups` and `drawnWidgetDays` | no |
| `npm run test:widget` | core's JSON through HomeWidget's real decoder and `drawnDays`; a stale or rolled feed draws what core draws for the new day (vectors + fuzz); the source table; the widget's bundled core is fresh and equals node under JavaScriptCore, owed edits included, and its run guard survives overlapping calls (`check-widget-core.sh`); the pull's reply table and account/install checks (`check-widget-fetch.sh`); the widget's real pull and core against a real local API: another client's writes drawn with no app, `unchanged` from the tag, the app's owed tick laid over, tomorrow's roll offline, a 403 challenge backing off and a JSON 401 forgetting (`check-widget-pull-e2e.sh`, ports 8981-8989); every App Group key read has a writer on its own device, and the widget session's keychain item, files and back-off reset match | no |
| `npm run test:deploy` | the deploy guards, each proven by breaking a copy | no |
| `npm run test:serverconfig` | `tools/server-config.sh` (the only way an instance's `lib/config.php` changes) against stubbed ssh/scp/curl: every command, every refusal, stale/raced copies, restore on a broken served result, no secret in any output or argument | no |

The checks outside the gate are outside it for a reason each — the native
checks need `swift` and `python3` (they lift the real Swift out of the
targets rather than re-typing it) and the deploy guards rewrite copies of the
real scripts — but "outside the gate"
has already cost a real bug (below, where WebKit earned its way in). Run
them by hand after anything they touch. Counts live in TODO.md's steady-state line; a number
written into prose goes stale, and this file is not exempt.

The three that gate a deploy, spelled out:

```sh
npm -w @calmind/core test     # core: vitest, ~1s
php server/tools/test.php     # server: real php -S + HTTP on a scratch dir, ~10s; every server suite needs the site lib
                              #   (shared sign-in is the only sign-in: CALMIND_SITE_LIB_TEST=<seancheren-site>/lib, default
                              #   the checkout beside this repository's; server/tools/shared-fixture.php enrols the accounts)
php server/tools/mail-test.php # mail transport vs a fake local SMTP server (canon test)
php server/tools/mail-app-test.php # CalMind's mail hooks (meeting replies) on that transport
php server/tools/abuse-test.php # meetreq_create / meetreq_mail limits, the address-independent caps (every request sends its own forged address), fail-closed counter stores (unreadable, empty, not JSON, wrong shape, undecryptable, unwritable, unlockable), the worker binary (npm run test:server runs these and the rest); recover and reset only answer "reset at /account/" now (test.php, shared-login-test.php, contract-test.php)
npm run test:contract         # black-box API contract on a fresh local server
npx playwright test           # gestures: the EXPORTED app + real API, real mouse, ~30s
                              #   (npm run export:web first — export PLUS the head
                              #    patch; a bare `expo export` ships an index.html
                              #    with no manifest and no status-bar metas)
```

The contract suite can target a disposable test deployment. It creates three
random accounts and deletes them before exiting; a remote URL therefore needs
the explicit `--allow-destructive` flag. Supply `--origin` and `--rp-id` when
the WebAuthn application origin differs from the API host:

```sh
npm run test:contract -- --url=https://test.example/api/index.php --allow-destructive
```

All three must be green before `./server/deploy-test.sh` — and the deploy holds
you to all three itself now, rather than trusting anyone to remember: it runs
core, the server suite and (after the export, since the specs drive `dist`) the
gestures, and ships nothing if any of them is red. Each gate has been watched
failing on purpose; a guard nobody has seen fire is a guard nobody should
trust. `--no-gestures` is the way past the slow one when the harness itself is
what's broken. After uploading, it proves the page it just served.

`--quick` is the owner's fast lane for small fixes (2026-08-20): every gate that
costs seconds stays — lint, both typechecks, core, server — and the
full gesture+WebKit gate (about six minutes since it went to parallel
shards on 2026-10-01; eleven and a half before) becomes a ~40s spot test
(a fresh account signed in through `/account/`, land on the calendar, add a
reminder into a section, against the exported dist) plus the rounded-corner
check at the three scales that catch a thin outline (2026-12-22).
"dtp" means this lane; "tdtp" means the full one, and it is where anything
the quick lane let through gets caught. A red spot test still ships nothing.

Both browser configs use `e2e/serve.cjs` to launch PHP with an environment
object on every platform. Each run owns a fresh temporary data directory and
control channel; global teardown stops PHP and removes that run's data before
Playwright shuts down its shell. This avoids Unix shell syntax and orphaned
PHP processes on Windows. `CALMIND_CHROMIUM_EXECUTABLE_PATH` can select an
installed Chromium-compatible executable; unset, Playwright uses its normal
browser installation. PHP inherits `PHPRC` and `OPENSSL_CONF` when needed.

The deploy generates install icons through `tools/generate-pwa-icons.mjs`
using Expo's image pipeline. Every PNG is parsed and checked at its required
size before any API or web upload; an unreadable source stops deployment.

And one AFTER it:

```sh
./server/tools/smoke-live.sh   # the DEPLOYED instance, over real HTTPS, ~5s
```

The three runs prove the behaviour; they cannot prove the deploy. Real Apache,
the htaccess, the server's own PHP and timezone, TLS — none of that exists
until the thing is deployed, and that is where the deploy-shaped bugs live.
The last one was the server keeping UTC, so the widget spent every evening
after 7pm Chicago calling tomorrow "today"; the smoke asserts the feed's day
IS Chicago's, which is the check that would have caught it. It also holds the
served head (viewport-fit, the translucent status bar, the manifest and its
content type, the icons) and walks signup → sync → widget token → feed → bad
token refused → logout revokes. It still leaves one throwaway account behind;
the account deletion action now exists, but this smoke script does not call it.
Its served-page proof (`--static`, run by every deploy) also asks the public `health` action and fails when `mailWorker` is `missing`: mail enabled but no usable PHP binary for the reset-mail worker, so reset mail would be silently not sent. The fix is `tools/server-config.sh set-str php_bin /usr/local/bin/php <instance>`, the only way an instance's `lib/config.php` changes (deploy.sh never sends it); `npm run test:serverconfig` covers that tool. Order hazard: deploy.sh has no rollback, so the first deploy of this check to an instance already in that state uploads, fails the proof and aborts the run (later targets are not deployed); fix with `set-str php_bin`, then redeploy. `push` of a hand-edited pulled copy is checked against the as-pulled copy with the same rules as `set-*` (documented keys only, no `data_key` or `debug_log_codes` change).

The gesture run now **refuses to start against a stale export** (`e2e/
freshness.ts`, wired in as playwright's globalSetup): if anything under
`apps/app/src`, `apps/app/App.tsx`, `apps/app/index.ts` or
`packages/core/src` has CHANGED since the export was built, it stops, names
the files, and tells you to run `npm run export:web`. The specs drive the
EXPORT, not the source, so a stale bundle makes the run a lie in either
direction — a pass for code that isn't there, or a failure for a fix that is.
That is worse than a red run, because it looks like an answer.

Changed, not merely touched: the comparison is by content hash against
`apps/app/dist/.sources.json`, which the export writes. It was mtimes until
2026-08-12, and the section below says what that cost. Mtimes remain the
fallback when no manifest exists.

## Carry-over — the most critical feature, and its gate

Reminders are part of the calendar, and an open reminder from an earlier day is MOVED to today until ticked: on today only, never on its due date, a past occurrence or a day between (I3, the owner 2026-12-18); a done one stays on its own day. The rule is `reminderOnDay` inside `dayItems`/`dayItemsRange` (`../packages/mind-core/src/day.ts`, whose header lists the invariants); `../packages/mind-core/spec/carryover.json` pins it.

**The gate:** `sh tools/carryover-gate.sh` (`npm run test:carryover`). No flag or variable skips it; a missing tool is a failure.

| part | what it runs | where it runs |
|---|---|---|
| `--core` | `../packages/mind-core/test/carryover.gate.test.ts` (every vector through dayItems, dayItemsRange, widgetDays) and `packages/core/test/carryover.gate.test.ts` (the barrel is mind-core's; the Reminders pane agrees with today; ticking a carried row) | `server/deploy.sh` and `server/deploy-test.sh` (every flag), `tools/dtp.sh` before the bump, `tools/build-platforms.sh`, `calmind-desktop-release.yml` |
| `--dist [DIR]` | `e2e/carryover-gate.spec.ts` on the export (or a staged bundle): today's panel holds its event, its reminder and yesterday's open one, overdue; tomorrow none; yesterday none and no mark there; today's mark; the midnight roll, after which the old day lists nothing | the web branch of both deploy scripts, before the `--quick`/`--no-gestures` branch; `build-platforms.sh --mac` before `release:mac`; a staged bundle elsewhere (MindSuite) |
| `--native` | `tools/check-widget-feed.sh`, `tools/check-watch-feed.sh` (real Swift: a stale feed files yesterday's reminders under TODAY, overdue; a day-stale feed and the midnight `roll` equal core's widgetDays for T..T+12, order included, also with tomorrow only in the `roll`; midnight on DST days), `tools/check-widget-core.sh` (the widget's bundled core equals a fresh build of current core, and its JavaScriptCore output equals node's on every vector and 300 fuzzed accounts) | `build-platforms.sh --ios` before any build |
| `--server` | `tools/widget-pull-gate.mjs` + `server/tools/widget-pull-gate.php`: core over the records the real `wp_select` sends the widget equals core over the whole store, for every vector and 300 fuzzed accounts, server today -1/0/+1, device today and tomorrow | `server/deploy.sh` and `server/deploy-test.sh`, after `--core`, before any upload |
| `--core-of DIR` | the `--core` vectors against DIR's `packages/mind-core/src`; a pin older than a rule change fails until repinned | a pinned CalMind tree used by another build (MindSuite) |

`npm run test:deploy` (`tools/check-deploy-guards.sh`) breaks the rule in day.ts and proves the gate and every deploy copy (`--quick`, `--no-gestures`, `--no-web`, prod) stop before any ssh/rsync, and that a missing gate script refuses.

**Regression (full suites, not the gate):** `carryover.property.test.ts` (300 seeded accounts, todays on DST/leap/month/year ends, an oracle written from the invariants), `carryover.marks.test.ts` (marks and legend; a done-late row is no mark on today), `carryover.readonly.test.ts` (normalize, sync, snapshot merge never rewrite a late row), `windowindex.test.ts`, `day.test.ts`, `watch.test.ts` in `../packages/mind-core/test`; `apps/app/test/todayroll.test.ts` (23 h/25 h days), `dayvisible.test.ts` (the screen filter), `feedpush.test.ts` (push on a new day); `server/tools/test.php` (an old open reminder survives sync and the ENC1 store byte for byte); `server/tools/consumer-contract-test.php` (the store a read-only consumer, PlanMind, reads; `docs/consumer-contract.md`); `e2e/carryover.spec.ts` (not on its own day while open, tick, Completed, list view, wide month and Reminders pane, midnight on DST, month and year ends), `midnight.spec.ts`, `reminderpane.spec.ts`, `showdone.spec.ts`, `ridergrace.spec.ts`.

## packages/core — the behavior itself (vitest)

- Spec replay: the parser (slash-only US dates, times, tokens leaving
  titles), repeats (month/year clamping), the outline block sort — shared
  vectors in `packages/mind-core/spec/`, so any future port replays the same truths.
- The day model: overdue collection on today, rideAlong riders, repeat
  expansion, cell marks (one icon per kind+colour, worst reminder state),
  the legend, the two-week fold (`twoWeeksFrom` — fourteen days,
  Sunday-aligned).
- Manage rules: folder/section/calendar/habit-section delete and rename
  refusals and re-homes, block moves, the last-section-out ask,
  conversions (one-way into notes, reminder⇄event, subtasks keep home),
  duplicateItem, showAgain, reminderToggle's max(due, today) roll,
  timeLabel, richLines.
- Normalize guarantees (starters, re-homing, the rideAlong folder) and the
  LWW sync engine (put/del/snapshot/dirty).
- The legend reads the days through the SAME folder tri-state the grid draws
  through, so it can only name what the window actually holds — a folder set
  to 'none' leaves the key, and a rideAlong folder earns its chip only on a
  day it really rides.
- Habit moves (`moveHabit`, `moveHabitSection`): habits have no folder layer,
  so the last-section and duplicate-name refusals can't arise — only a
  missing section or a missing landing row.
- Balanced line breaking (`balanceLines`): fewest lines first, then the
  evenest split — five chips over two lines come out 3+2, never 4+1; it
  balances by WIDTH rather than count, gives an over-wide item its own line,
  and its invariants hold at five different widths.
- Recipe ingredients: quantity ranges written with a dash or with 'to', a
  whole number plus a typographic fraction, and the sentences that merely
  CONTAIN 'to' and are not ranges at all.
- The WATCH FEED (`watchRows`). It used to live inside the phone's bridge
  module behind an `if (!bridge) return`, so it could only execute on a device
  with a watch paired to it — the one place nobody watches a test run. It is
  behaviour, so it moved here, and the app keeps only the WatchConnectivity
  plumbing: open reminders only (nothing done, deleted, or of another kind),
  the Reminders list's own order, and a subtask travelling under its parent
  rather than sorting away from it, and — since the iOS widget gained a
  folder picker — the reminder folders it offers, notes folders excluded.
  The exact-field-set assertion on a row is the reason adding `folderId`
  could not slip through unnoticed; keep it exact, not a subset.

  What no test covers, and could not: what the WATCH does with the feed
  once it has it. An evening was lost to 'my watch is not syncing' when the
  phone was delivering correctly the whole time and the wrist showed
  'Nothing due today' — the words it also shows when it has received
  nothing at all. WatchStore now publishes `.waiting` / `.loaded` /
  `.failed(reason)` and every empty screen reads it, so the two can never
  be confused again. That distinction is enforced by construction rather
  than by a test, because nothing here can run SwiftUI.

  What CAN be checked is the Swift that does not need SwiftUI.
  `tools/check-watch-format.sh` extracts BOTH real time formatters — the
  watch app's WatchFormat and its deliberate twin in the complication, which
  exists because a widget extension cannot see the app's sources — and runs
  them against the cases pinned in `test/watch.test.ts`. Nothing is re-typed:
  if a copy changes, the script runs the change. Duplication nothing checks
  is duplication that drifts, and this drift would surface as a time reading
  one way on the face and another in the list, which nobody reports as a bug.
  Proven by breaking one copy's drop-the-':00' rule and watching six
  mismatches appear.

  **The per-keystroke cost, measured 2026-08-11 rather than worried about.**
  `refresh()` runs on every mutate and the note body writes on every keystroke,
  so each one re-runs `normalize()` over the whole store and rebuilds the watch
  feed — which includes fourteen days of `dayItems`. That sounds alarming and
  is not: 0.8ms at ~100 records, 2.1ms at ~600, 4.9ms at ~1800, scaling
  linearly, and `normalize` is a rounding error next to the feed. A frame is
  16ms. It is also iOS-only — `pushWatchList` returns immediately when the
  native bridge is absent, which is every other platform.

  Written down so the next person does not re-derive the worry and then
  "optimise" a path that is already fast.

  `tools/check-watch-feed.sh` covers the seam BETWEEN the two languages,
  which is where the worst watch bug so far actually lived. core's
  `watchFeed()` writes the JSON and `WatchStore.swift`'s Codable structs
  read it; both sides were fully tested and both were green while the wrist
  showed a flat, ungrouped page for a week. Each side had been tested
  against its own idea of the shape, and nothing ran them against each
  other. So this generates the fixture with the real `watchFeed` and decodes
  it with the real structs — including a folder carrying no `app` field,
  the milestone-1 shape the owner's oldest folders still have, which is the exact
  record the feed was dropping.

  It also runs the wrist's two pieces of its own logic. `drawnGroups` is the
  fallback that draws a flat list when a payload arrives with no groups.
  That was a computed property over `store`, so it could only ever execute
  inside a rendered view on a watch; it is static and pure now for no other
  reason than that something can call it. Both branches are checked.

  `drawnWidgetDays` is the second, added 2026-08-10 when the owner asked the
  watch's first page to show exactly what the home-screen widget shows. It
  is a deliberate SECOND COPY of HomeWidget.swift's filter — two targets,
  two binaries, neither able to import the other — so the only thing keeping
  them honest is that both are run against one core-generated feed. The
  fixture carries two calendars and an event alone on its own day, because
  a selection with nothing to exclude and no day to empty would let the
  check pass whatever the filter did.

  The reminder half is asserted as a SET comparison rather than by naming
  rows, and that correction is the interesting part: the first draft named
  a row that is undated, which the tri-state legitimately keeps off the
  page — so it was asserting a guess about the tri-state instead of the
  actual rule, which is that a CALENDAR selection changes no reminder at
  all. Proven red by making the filter hit reminders too.

  Seen, not only asserted: rendered on a watchOS simulator with a seeded
  feed, showing the overdue row in orange, the event in its calendar's
  colour, and the event on the UNPICKED calendar absent — then reseeded with
  an empty selection and watched that same event come back. Both directions,
  on screen. (Seeding needs `simctl unpair` first — the phone's context wins
  at activation — and the unpair reboots the watch sim, so reinstall after.
  Seed BOTH `com.seancheren.calmind.watchkitapp` and the App Group suite:
  the store reads the group first and falls back to standard.)

  Proven the only way that counts — by restoring each original bug and
  watching it go red: the strict `app === 'reminders'` comparison drops
  Home and collapses three groups to two, and removing the fallback turns
  four rows into zero, which is the blank page a watchOS simulator caught
  before the owner's wrist did.

  `tools/check-widget-feed.sh` is the same seam one device over, and that
  one seam has already produced two bugs by itself. First nothing wrote the
  cache at all: the PHONE widget read "watchlist.json" from the App Group
  and the only writer was the watch app, filling the watch's own container
  on another device — so the widget sat on its waiting state forever and
  opening the app could not help. Then the day list ignored the calendar's
  per-folder tri-state, so a folder switched off in "Manage reminders"
  still filled the home screen.

  Both were invisible to every test on either side, because each side was
  correct about its own idea of the shape. So the check feeds core's real
  watchFeed output — from a store with real 'dated' / 'none' / 'all'
  modes — into the real Codable structs lifted out of HomeWidget.swift, and
  asserts what a person would see: the dated one shows, the undated one
  rides on today, the overdue one is gathered onto today, the event sits
  beside them, and the 'none' folder appears on no day at all.

  Then it runs the widget's OWN layer, the same way the watch check runs
  `drawnGroups`. `drawnDays` used to reach into UserDefaults and a WidgetKit
  configuration, so it could only ever execute inside a rendered widget on a
  phone — behaviour nothing can reach, which is the shape every bug on this
  seam has had. It is static and pure for exactly one reason: so something
  can call it. What it covers is what core cannot know — which folders THIS
  instance was configured for, and which ticks are queued but not yet
  applied — plus the day headings and the row cap.

  Proven by breaking it two ways: drop the optimistic tick filter and a
  ticked row stays on screen; let a folder selection filter events as well
  as reminders and the event vanishes. That second rule is worth stating,
  because it is easy to "tidy" away — picking a folder filters REMINDERS,
  and events survive, since an event has no folder and dropping them all
  would be a second rule nobody asked for.

  Both watch formatters are also run against the 12/24-HOUR setting, which
  is one pref honoured by four surfaces and therefore three separate Swift
  implementations of one rule — the shape that drifts. Proven by making the
  complication ignore the flag: four mismatches, each naming itself.

  `tools/check-appgroup.sh` states the rule the first of those bugs broke:
  every App Group key that is READ has a WRITER on the same device, with
  the phone and the watch treated as the separate devices they are.

  Proven by restoring each bug: ignoring the tri-state gives 3 mismatches
  naming the rows that should not be there, sending no days gives 5, and
  deleting the cache writer makes check-appgroup name the reading file.

  It also caught a test of its own making: a hardcoded date passed until
  midnight and then failed for reasons unrelated to the code. The harness
  derives its dates now.

- OCR PARTIAL FAILURE is NOT tested, and should be said out loud. Both
  readers — tesseract on the web, Vision on iOS — now catch each photo
  separately, keep the pages that read, and report how many did not. Before
  that, one bad frame threw away every page already read, on both paths.
  The happy path is covered by `e2e/ocr.spec.ts`; the partial-failure path is
  verified by reading the code, because provoking a mid-batch OCR failure
  needs a corrupt image the engine accepts and then chokes on, and a fixture
  like that is its own maintenance problem. If this breaks, it breaks
  silently — which is exactly why the behaviour is written to keep work
  rather than to be clever.

- A PAN RESPONDER'S AXIS is the same shape of blind spot, found 2026-08-12
  adding the habits swipe. The grid pages on a horizontal swipe and must not
  claim vertical travel, because it scrolls inside a ScrollView and holds two
  vertical drags. `e2e/habitswipe.spec.ts` pins the paging and pins that a
  drag still reorders — but relaxing the capture to `|dx| > 12 || |dy| > 12`
  leaves ALL THREE tests green, measured. The drag survives because a grip
  claims the responder at touch-down, before an ancestor's move-capture can
  see anything; and the scrolling that WOULD break cannot be exercised, since
  a mouse drag does not scroll a div and a wheel event never enters the
  responder system. So the axis is real on a phone and invisible here. The
  spec's own header says so, rather than letting a green run read as cover.

- TAP TARGETS on the web are measured, never read off the source. `hitSlop`
  is a no-op under react-native-web, so a control is exactly as big as it is
  drawn there and bigger on native — the two disagree silently, in the
  direction that hurts Safari on a phone. All three pickers' checkboxes were
  18pt tall in a browser (a fontSize-16 glyph) against 32pt on a device.
  Measured from the CENTRE outward: reach was 9px, exactly the element's own
  edge, and 17px with the WebHitSlop overlay — 34pt.

  The measurement was wrong first, which is the part worth keeping. It
  counted a hit whenever the element under the point CONTAINED the control,
  so every ancestor passed: it was measuring the whole row and would have
  reported success with the fix absent. Before trusting a measurement, ask
  what would make it read false.

  `tools/sweep-tap-targets.mjs` does this across every clickable element on
  the four tabs, both pickers and the recipe editor, and flags anything under
  30pt. It found two things reading the source did not: the collapse-all
  button shrunk to a 24pt TARGET when its icon was made smaller, and
  Reminders' collapse-all still drawing a static chevron long after Notes'
  was made dynamic. It also proves each screen it claims to have opened
  actually opened — the first version measured the recipe editor's link row
  twice with the row closed, and the two passes agreed, which is what a
  measurement that cannot fail looks like.
### One clock spec, and the copy that could not be moved, 2026-08-11

The twelve-hour clock cases were written out twice, byte for byte — in
`check-watch-format.sh` for the watch app's `clockFull`, and again in
`check-feed-format.sh` for the widget feed's PHP. Two copies that had not yet
disagreed, which is not the same as two that cannot, and the second one was
added this same day by someone copying the first.

`packages/mind-core/spec/clock.json` is the list now.

BOTH the feed and its checker were REMOVED on 2026-08-12 with the Scriptable
widget, so the fourth copy of the rule is gone rather than guarded — the
strongest version of this fix, and the reason the entry stays: the argument
is about duplication nothing checks, and it is what made deleting the copy
safe to do quickly.

check-watch-format DOES NOT, and that is a decision rather than an oversight:
it builds a Swift program inside a python heredoc inside a shell script, and
threading JSON through that took three failed attempts at restructuring a
checker that works, for a duplicate that has never actually drifted. So the
feed checker COMPARES the two instead — it reads the Swift harness's
`fullCases` and holds them to the same file. The drift is caught without
touching the fragile thing.

Two details that were bugs in the comparison before they were features of it:

  · The first regex matched `let fullCases: [(String?, String)]` — the TYPE's
    brackets — and extracted an empty list. It reported a mismatch rather than
    quietly agreeing, which is the only reason it was noticed within a minute.
    An explicit "no cases extracted" check now sits beside it, because an empty
    list compared against an empty list is exactly the shape this repo keeps
    finding.
  · The first attempt to PROVE the comparison bites changed `("20:00", "8pm")`
    — which appears in both the compact list and the full one — so it edited
    the wrong copy and caught nothing. The break has to be a case unique to
    `fullCases`.

### The desktop check passed over an eight-hour-old stage, 2026-08-11

(History: the Tauri shell and this check were retired with it; the desktop is `apps/desktop` now.)
`npm run test:desktop` ran `desktop/check-assets.sh`, which verifies that
everything index.html asks for is present in the staged bundle. It reported
green over a stage carrying `index-564c1cba…` while the export had moved on to
`index-bc127492…` — nearly eight hours behind. Nothing was wrong with what it
checked: a stale stage is INTERNALLY consistent, because it was copied whole
from a dist that was consistent at the time.

Two holes, both closed:

  · **It never asked whether the stage was current.** It does now, by BUNDLE
    NAME rather than timestamp — the bundle is content-hashed, so a matching
    name is the same bytes. `smoke.sh` already did this for the built .app; the
    headless half, which is what the npm script runs, did not.
  · **It only scanned ABSOLUTE references.** The manifest is written
    `href="manifest.webmanifest"` with no leading slash, so it was never
    checked at all and could have vanished from the export with every line
    still green. Found because the absolute count dropped from three to two and
    the missing one turned out to be relative rather than gone. Relative refs
    resolve against the page's own directory and are checked there now; removing
    the manifest from the stage turns it red.

The family resemblance to the stale simulator earlier the same day is the
point: an artefact that is consistent with ITSELF says nothing about whether it
is the artefact you meant to test.

### Interaction latency (`e2e/perf.spec.ts`), 2026-11-12

Skipped unless `CALMIND_PERF=1`, so the normal suite never runs it. After `npm run export:web`:
`CALMIND_PERF=1 CALMIND_PERF_LABEL=<name> CALMIND_E2E_PORT=<free port> npx playwright test e2e/perf.spec.ts`.
It seeds a busy store (240 reminders, 300 events, 12 habits x 90 days, 80 notes) through the real API and, at
desktop and phone width with the CPU throttled 4x, reports median and p95 input-to-next-frame latency plus long
tasks for ticking a reminder and a habit, dragging a reminder, habit and note row (20 moves) and swiping the
calendar. Results land in `perf-results/<label>.json` (ignored). `CALMIND_PERF_PROFILE=1` prints a CPU profile
per gesture and `CALMIND_PERF_TRACE=1` a timeline summary; `CALMIND_PERF_VIEWPORT=desktop|phone` and
`CALMIND_PERF_RUNS=n` narrow a run.

### Never two Playwright runs on one port, 2026-08-12

Both configs bind their own port — 8790 for the gestures, 8791 for WebKit — and
each starts its server with `reuseExistingServer: false`. Two runs of the SAME
config on the same port therefore fight over it, and the loser produces garbage
that looks exactly like a code failure: a 24-minute run reporting 138 of 164
tests, a pile of `locator.fill` timeouts, and a spec named in the failure list.

That was read as "the change under test broke the editor". It had not. The
committed code, run alone afterwards, passed 162 with exit 0 — and the change
was reverted on the strength of contaminated evidence before that was known.

Two habits come out of it. Never start a run on a port something else holds,
and check `lsof -ti tcp:8790` before believing a bad result. And do not pipe a
diagnostic run through `tail`: the first attempt captured three lines and threw
away every error, which is why it took three more runs to find out what had
happened.

The rule read "one suite at a time" until 2026-10-01, but the incident was a
port fight, never two suites as such. The deploy now runs the gesture suite as
parallel shards — each its own `php -S` on its own port (8790, 8793, and 8794
with `CALMIND_E2E_SHARDS=3`) over its own data dir, into its own
`test-results-<port>` — with the WebKit suite beside them on its own 8791,
and the specs take their port from `e2e/port.ts`.
`e2e/portguard.spec.ts` fails on a literal port in a spec, and proves that the
storage keys port.ts derives are the ones the app writes — on whichever
shard's port it lands, which is ONE port per run: sharding splits the tests,
it does not repeat them. A key left on the wrong port does not fail, it makes
corruptboot pass having tested nothing, so the specs that read storage prove
their own key on their own port: corruptboot waits for the app's snapshot
under the name it damages and needs the session it damaged gone, signout and
chefnotes read back a session that must be there. And the deploy checks that the shards' "Running N
tests" add up to `playwright test --list`, because Playwright lets an empty
shard exit 0.

### The sharded gate, broken on purpose, 2026-10-01

Driven through neutered copies of `server/deploy.sh` (ssh/rsync rewritten to
echo, `--dry-run`, an unroutable host, refusing ssh/rsync/scp/curl first on
PATH) in scratch clones, so every run was the deploy's own gate code against
the local `php -S` and nothing else. The full suite unless it says a 25-test
cut of it, which is where the slower negatives ran:

- **The same tests.** Two shards ran 148 + 148 = 296, three ran 99 + 99 + 98,
  and in both cases the set they reported finishing was the set `--list`
  names, test for test (`file:line › title`), each shard exactly its own
  `--list --shard=i/N` slice, with the same status per test as one serial run
  of the same tree: 294 passed, 2 skipped. WebKit: the same 15 either way.
- **The time,** same tree, same machine, back to back: the gesture section
  took 690 s serial (Chromium 663 s, then WebKit 27 s) and 374 s in two shards
  with WebKit beside them (311 s in three). The whole gate copy, lint to the
  echoed upload: 716 s → 400 s.
- **A red test in any shard stops it.** One canary failing in shard 1, two in
  shard 2 and one in WebKit: each run's failures printed under its own name,
  every run waited out to its end (147 + 1 failed, 144 + 2 failed + 2
  skipped, 14 + 1 failed), exit 1.
- **WebKit is waited for.** On the cut, a WebKit-only failure that landed
  108 s after both shards had finished green still stopped the gate.
- **An empty shard stops it** (on the cut). Playwright exits 0, printing
  nothing at all, for a shard that selects no tests; the gate says "exited 0
  having run 0 test(s)". A wrong total (shards 1/3 and 2/3 run as if that
  were all) fails "ran 18 tests between them; the suite holds 25". With the
  two count checks deleted from the copy, both of those runs went green —
  the checks are what catch it, nothing else does.
- On the cut, a port held by something else fails its shard ("is already
  used"), and a Ctrl-C (exit 130) or a TERM to the deploy (143) leaves
  nothing listening on 8790, 8791, 8793 or 8794 and no runner behind.

Two shards is the default; `CALMIND_E2E_SHARDS=3` saves about another minute
for a third Chromium on a busy laptop.

### The WebKit suite is in the deploy gate now, 2026-08-11

It was not, and that was the whole point of it going missing: `deploy-test.sh`
ran `npx playwright test` — the Chromium config — and stopped there. The WebKit
suite exists because a react-native-web `hitSlop` is a no-op in a browser and
the browser that matters is Safari; its own config says verifying that in
Chromium alone "would have been checking it everywhere except where it
matters". Leaving it out of the gate meant exactly that could ship.

Sixteen specs, under thirty seconds, keeping its log for the same reason the
gesture run does.

ONE FLAKE SEEN on that first run, at `app.spec.ts:359` — and it is NOT news:
it is TODO §2's first entry, "The new-note focus is a 50ms race (WebKit only)",
which already names that exact spec and counts it at three in about
twenty-four full runs. It was recorded here as a fresh observation because §2
was never opened. Read the open-bugs list before writing down a bug.

That entry also says, in as many words, not to spend time on synthetic load or
suite ordering because both were already tried — and five reproduction runs
went into exactly that before it was read.

The one thing worth adding to it, done: a clean A/B ruled out the note
editor's status dot, which was new that day and the obvious suspect.

### Every checker broken on purpose, 2026-08-11

The eight shell checkers are the only cover some of this code has, and most of
them had never been pointed at a broken subject — they were trusted to catch
things without anyone checking that they do. Each was driven with a failure it
is supposed to see, by EXIT CODE rather than by reading its output:

| checker | broken with | result |
|---|---|---|
| `check-widget-feed` | `toggledTicks` losing its remove branch; appending a duplicate; `packed()` ignoring the height it is given | caught ×3 |
| `check-watch-feed` | `capped()` dropping its limit; counting within days not across; a Codable field renamed on the wrist | caught ×3 |
| `check-watch-format` | (already carried its own proof — the drop-the-':00' rule); the home widget's header date, twice — the weekday dropped, and the comma form | caught ×2 |
| `check-appgroup` | the phone's writer of `watchlist.json` deleted — the original bug | caught |
| `check-assets` | the window pointed at an unstaged path; an asset removed from the bundle | caught ×2 |
| `check-suite-counts` | a stale gesture count; a wrong core count | caught ×2 |
| `check-deploy-guards` | (is itself a suite of nine) | — |

Nothing was found wrong. That is the point of writing it down: "the checker
works" is a claim, and until the subject has been broken under it, it is an
untested one.

### What the SCREEN costs as it grows, measured 2026-08-12

The measurements below that one are core's: pure functions, all linear, all
under 4ms at 8,000 records. They say nothing about the app, because the cost
that reaches the owner is the re-render, and no spec has ever run against more
than about five items — the whole suite builds its own data by hand.

Seeded through the snapshot the store already persists (`calmind.snapshot.
<user>`, shape `{cursor, recs, dirty}`) and reloaded into, then a real
interaction timed: typing ten characters into the reminders add field, which
re-renders the list on every keystroke.

| reminders in the store | ms per keystroke |
|---|---|
| 10 | 5.1 |
| 100 | 15.4 |
| 400 | 39.6 |

Roughly linear — forty times the records for about eight times the cost — so
`flatIdxOf`'s findIndex-per-row does NOT dominate the way reading it suggests
it might. Suspected quadratic, measured not.

What it does say is that the screen, not core, is where the time goes, and
that 400 reminders already costs ~40ms a keystroke on a fast desktop under
Chromium. Perceptible lag starts around 50–100ms, so this is approaching it
rather than at it, and a phone is slower than this machine. Worth
re-measuring before assuming a large store still feels fine, and worth
knowing that the fix would be in the render (virtualising, or memoising rows)
rather than in core, which is already fast.

Not turned into a test: a timing assertion on a shared machine is a flake
generator, and this suite already has one flake it does not need company for.
The seeding recipe above is the reusable part — it takes about ten lines and
gets a realistic store in under a second.

### What the store costs as it grows, measured 2026-08-12

Nothing watches performance, and the two questions worth an answer both had
none: does the snapshot fit, and does anything go quadratic. Measured through
the real engine and the real core functions rather than estimated.

SIZE, per record in the persisted snapshot: a short reminder 229 bytes, a
typical one 279, a small recipe note 265, a long recipe with method prose
1,427. Against a 5MB origin that is ~22,900 short reminders or ~3,675 long
recipes; halve it where a browser counts quota in UTF-16 units. Comfortable
for text — the numbers are in TODO §3 because what they really settle is the
cost of an inlined IMAGE, which is ~187 long recipes apiece.

SPEED, healthy store, doubling the record count each row: `normalize`,
`dayItems`, `cellMarks` and `sortByDate` all grow 1.3–2.2x per doubling —
linear — and all four are under 4ms at 8,000 records. No quadratic anywhere
on the paths the app runs constantly.

SPEED, DAMAGED store, which is the interesting one: `normalize` re-homes a
stranded row by scanning its folder's sections, so with N stranded records
and M sections the two MULTIPLY — doubling either axis doubles the time
(measured both ways: 2.0x, 2.0x on records; 2.1x, 1.6x, 1.9x on sections).
2,000 stranded rows across 160 sections costs ~25ms, and 20,000 across 200
would be a few hundred.

That is not a bug and the reason matters: the scan only runs while a row is
stranded, and normalize REPAIRS it on that same pass, so the cost is paid
once after something like a folder delete and never again — the healthy-store
guard short-circuits every refresh afterwards. Worth knowing before anyone
"optimises" it, and worth re-measuring if normalize ever stops repairing in
one pass (`normidem.test.ts` is what would catch that).

### The four clocks, compared over every minute, 2026-08-12

The time rule exists four times — core's `timeLabel`, `WatchFormat.clockFull`
on the wrist, the complication's `clock12`, and a fourth in PHP because
`handle_feed` formats its own rows. The checkers hold them to `packages/mind-core/spec/clock.json`,
which is about a dozen cases chosen because they are the ones that catch a
12-hour clock out. Good cases, but a sample.

Driven exhaustively once, to find out whether the sample is faithful: all
1440 minutes of the day, in both clock modes, real code in each language
extracted the way the checkers already extract it.

| pair | comparisons | disagreements |
|---|---|---|
| PHP `$spoken` (feed) vs core `timeLabel` | 2880 | **0** |
| Swift `WatchFormat.clockFull` vs core `timeLabel` | 2880 | **0** |

The complication's `clock12` is deliberately NOT in that table: it is the
compact rule — bare below 8pm, ':00' dropped — so it is not supposed to agree
with core, and `check-watch-format.sh` already holds it to its own spec.

Not turned into a checker. The sample is now known to be faithful, the
boundaries it samples (noon, midnight, 19:xx against 20:00) are exactly where
divergence would appear, and the exhaustive version needs vitest, php AND
swift in one script to earn nothing the sample does not already earn. Redo it
rather than automate it, if the rule is ever rewritten.

ONE TRAP, and it cost the first run: THE FLAG IS DUPLICATED TOO. The
complication carries a global `var CLOCK24`; `WatchFormat` carries its own
`static var clock24`. Setting one does not set the other, and the result was
1440 failures that read exactly like a catastrophic divergence — the watch
apparently answering 12-hour for every minute of a 24-hour clock. It was the
harness. When comparing these copies, set BOTH.

### What the gesture suite does NOT reach, 2026-08-12

Measured rather than guessed: every `testID` in `apps/app/src` against every
spec in `e2e/`. 158 controls, 14 that no spec addresses. Two of the bugs
fixed today were found by following an entry on this list into the source —
the recipe editor's hand-typing, and the × on a folder's only section, which
turned out to be wrong on the WELL-tested screen too. So the list is worth
keeping accurate rather than merely long.

| control | what is unwatched |
|---|---|
| `shared-day-tick`, `all-shared-note`, `calshared-box-`, `shared-add-field`, `legend-partner` | the partner's rows on the CALENDAR, and the share window's own add field. Sharing needs two accounts, so these cost a second browser context — `app.spec.ts` has one such test and these are the surfaces it does not walk. |
| `nsec-grip-`, `nsecempty-` | reordering a NOTES section by dragging, and its empty drop slot. Reminders and habits both have a drag test; notes does not. Checked 2026-08-12: the wiring and the drop handler are identical to the tested reminders one, character for character, so this is a guard against future divergence rather than a suspected bug. |
| `cal-all-box`, `trimode-all`, `trimode-dated` | the calendar picker's All toggle, and two of the folder tri-state's three buttons. `trimode-none` IS tested, which proves the wiring mechanism, and core covers all three MODE semantics thoroughly (`day.test.ts`) — so what is missing here is only the two remaining button literals. |
| `hsec-dot-`, `hsec-name-`, `sec-rename`, `login-confirm` | reached by other means and so less bare than they look: the habit swatch is covered by `hitarea.spec.ts`'s shape sweep rather than by name, and the confirm-password field by its placeholder. |

TWO WRONG SWEEPS CAME FIRST, and both are the same lesson in opposite
directions. A plain `grep -rl` reported `sec-grip-` as covered because
`hsec-grip-` contains it — a substring pretending to be a match. Fixing that
by demanding a quote or dash after the id then reported `secadd-` as
UNCOVERED, because specs write `secadd-General` and the template ends at the
dash. The number only became trustworthy once known-good and known-bad cases
were asserted in both directions, which is the same discipline as breaking a
test on purpose: a sweep is a check, and a check nobody has seen fail proves
nothing.

### The hit-area spec I did not find, 2026-08-12

Recorded because the mistake is more useful than the work was.

Measuring every control in the exported app turned up the habit section's
colour swatch at 11x11, the smallest in the app, and a grep of `e2e/` for
`WebHitSlop` and `hsec-dot` came back empty. I concluded that a workaround
used in 36 places across 13 files had no test, wrote one, broke it four ways,
and committed it.

`e2e/hitarea.spec.ts` had covered it all along — four tests, in the WebKit
list, opening with "A button is as big as it looks — on the web too." The grep
missed it because it names neither the component nor that control. Two
greps for the mechanism's NAME are not a search for its BEHAVIOUR, and the
file's own title is the thing that would have found it.

The redundant spec was removed. What it would have added, it added worse:
its upper bound clicked 20px out and asserted nothing happened, while
hitarea reads the reach straight off the element on all four sides and pins
it at exactly 7px. That file explains why, and it is the better reason:
"a click landing or missing says as much about what is painted on top as
about the slop, and an earlier version of this test passed a deliberately
broken 40px slop for exactly that reason."

One real gap is left, and left on purpose. hitarea's sweep gives every pad an
UPPER bound across five screens, and its first test gives a LOWER bound for
one control (`cal-completed`). So deleting `WebHitSlop` wholesale is caught,
but deleting it from a single control is not. Thirty-six per-control tests to
close that is worse than the gap: they share one component, and the component
is what the mutation would have to break.

### The freshness gate asked about mtimes, not code, 2026-08-12

`e2e/freshness.ts` refuses to run against a stale export, and it is one of the
most valuable guards here — a suite that tests code which is not there gives
"the worst kind of green". It compared MTIMES.

Two sessions share this repo. An ordinary git operation in the other one — a
pull with autostash, a checkout, a stash pop — rewrites files it restores to
IDENTICAL content. The mtime moves; nothing about the code changes. That read
as STALE three times in one session, every time naming
`packages/core/src/order.ts`, which had no diff against HEAD at all. Three
needless re-exports, and each one teaches whoever hit it that the gate is
noise. `deploy-test.sh` already says the same thing about hiding a gate's
reason: the first person it blocks unfairly is the one who deletes it.

It asks by CONTENT now. `npm run export:web` writes a hash per source file
into `apps/app/dist/.sources.json` (tools/source-digest.mjs, shared by the
writer and the reader so they cannot disagree about what a source is), and
freshness compares hashes. A touched file is fresh. A changed one is not, and
gets NAMED — better than the old message, which could only point at whichever
file was touched most recently.

Broken on purpose, all four ways: fresh export passes; a `touch` with no edit
passes; a real one-line change is caught and named; and with the manifest
removed the old mtime rule still fires, which is what an export made before
this existed will fall back to.

### A neutered copy has to live where the original lived, 2026-08-12

`apps/app` joined the deploy gate's typecheck. Proving a gate fires means
running the script with the fault present, and CLAUDE.md's rule is that any
such run neuters `ssh` and `rsync` in its copy first.

The copy was written to the scratchpad. `deploy-test.sh` opens with
`cd "$(dirname "$0")/.."`, so from there it walked out of the repo: `find`
could not see `server/`, `npx` picked up a stranger's `tsc`, and both runs —
the deliberately broken tree AND the clean one — failed identically at
`packages/core typecheck failed`.

Both failing is what gave it away. Had the script exited 0 for its own reasons
it would have read as a pass, and the gate would have been recorded as proven
without ever having run. `tools/check-deploy-guards.sh` writes its copies to
`server/_guardcheck-$$.sh` for precisely this reason, which is a detail worth
copying rather than rediscovering.

Redone from `server/`, both directions hold: with a type error in
`apps/app/src/watch.ts` the script refuses and names `apps/app`; clean, it
passes typecheck and goes on to the tests, echoing test destinations only.

### What no browser test can see, 2026-08-12

The Habits bug — edit mode with no way out on a phone — hid in a place the
gesture suite cannot look, and it is worth naming every such place rather
than waiting for the next one.

`EditExit` is the shape of the problem: `Platform.OS === 'web'` returns its
children untouched, so on the web the component does NOTHING. Breaking its
native exit outright leaves all 181 gesture tests green. That is measured,
not reasoned — and it means "the suite is green" says exactly nothing about
any branch like it.

Twelve `Platform.OS` branches, in nine files. The ones the suite CAN see are
the web halves, and they are covered: nav's centred column, `ui.tsx`'s
mousedown preventDefault and `WebHitSlop`, `update.ts` (web-only by
construction, and `update.spec.ts` drives it), `config.ts`'s location sniff.

The ones it CANNOT, in rough order of what a failure would cost:

| branch | what hides there |
|---|---|
| `EditExit` (native) | a tap outside leaving edit mode. Had a real bug on Habits; fixed 2026-08-12, still unverified on a device. |
| `watch.ts` — `Platform.OS === 'ios'` | the whole WatchBridge push. The feed's CONTENT is covered by core's `watchRows` and by the Swift decoder checkers; the bridge call itself is not. |
| `ocr.ts` — the iOS path | native photo OCR. `ocr.spec.ts` drives the web route only. |
| `Login.tsx` — `behavior={Platform.OS === 'ios' ? 'padding' : undefined}` | whether the keyboard covers the login fields on a phone. Never seen fail; also never seen at all. |
| `config.ts` — the Android emulator host | only matters on Android, which the owner does not use. |

None of this is a call to write native tests — there is no harness here that
could, and the simulator has its own trap (`check-sim-fresh.sh` exists
because a screenshot of a stale build is extremely convincing). It is a list
of what to LOOK at when something is reported on the phone and the suite says
everything is fine, because for these five the suite was never speaking.

### Compound states: "X while Y", 2026-08-12

Four mutation survivors turned out to share a shape — each guarded a path
where something ELSE was simultaneously true — so that shape was used as a
PREDICTOR rather than just described. Every probe below is "do X while Y is
happening", and the hit rate was worth the trouble: three real bugs, two
load-bearing guards with no coverage, two behaviours that turned out correct.

| X while Y | outcome |
|---|---|
| press a row's cluster button WHILE editing that row | **BUG** — stale `recs`; duplicate copied the pre-edit text, outdent wrote it back over the save |
| swipe a recipe line, then ADD one | **BUG** — swipe keyed by index, the parked × deleted a different line |
| edit a recipe line while an IMPORT lands | **BUG** — `editing.at` is an index; the correction overwrote a freshly imported line |
| drag a recipe line while an import lands | correct-ish: the drag is DROPPED. A no-op rather than a wrong move, which is the safe failure — do not "fix" it into one |
| drag a reminder while a ticked row above it leaves | correct — the right row moves; pinned in `dragunder.spec.ts` |
| sign IN on a device with an empty engine | guard, untested — `seconddevice.spec.ts` |
| a sharing call failing while the network is FINE | guard, untested — `sharedoffline.spec.ts` |

The recipe editor accounts for three of the hits because it keys everything by
INDEX — its lines are plain strings with no identity — while the list moves
under them: adds prepend, imports prepend, drags reorder. Reminders keys the
same states by record id and none of it applies there. That asymmetry is what
made the file worth going through exhaustively rather than sampling.

### The APP layer, mutation-audited, 2026-08-12

Core was audited on 2026-08-11. The screens never had been, and they are the
half where the gesture suite is the only guard — so a survivor there is a
behaviour that could stop working with every suite still green.

Seventeen mutations, chosen where a survivor would mean something rather than
where one was easy to make. FOUR survived, and all four had the same shape: a
guard governing a path no spec walks. Two of them had real bugs sitting
behind them, which is the argument for chasing a survivor rather than
shrugging at it.

The paths, spelled out, because the pattern is the useful part: pressing a
cluster button WHILE a row is being edited; signing IN rather than up;
double-tapping a day-panel row; and a sharing call failing while the network
is otherwise fine. Every existing spec drove the ordinary version of each —
press the button on a row you are not editing, sign up, tap once, share while
online — so the guard was never the thing under test.

| mutation | result |
|---|---|
| `GRACE_MS` 2000 → 0, the uncheck grace gone | caught, all four grace specs |
| `GRACE_MS` → 60000, the grace never ending | caught, by the test whose name says exactly that |
| the sync debounce 800ms → 5 minutes | caught by `toolong.spec` |
| both drags yielding to the ScrollView (`onPanResponderTerminationRequest` → true) | caught by three specs |
| the calendar's `delayLongPress` 350 → 5000 | caught by "the CALENDAR day panel leaves edit mode by tapping out" |
| `justSwiped()` → false, so a swipe also opens the row it swiped | caught by three specs |
| **the calendar's double-tap window → 0** | **SURVIVED — see `caldbltap.spec.ts`** |
| **the `holdCluster` guard removed** | **SURVIVED — see `clusterhold.spec.ts`, and two real bugs were behind it** |
| **`if (hydratedRef.current)` → `if (true)`** | **SURVIVED — see `seconddevice.spec.ts`** |
| `persistNow` debounced by 2s | caught by six, including the two "survives a reload" drag specs its own comment names — the claim was true |
| `useNoteScoped`'s per-note reset removed | caught by four, two named for it |
| the sync coalescing drops a mid-flight request | caught by `synccoalesce.spec.ts` |
| undo stops skipping `superseded` tombstones | caught in core |
| the SERVER drops `superseded` on rebuild | caught by the server suite |
| **`sharedPut`'s both-failed signal removed** | **SURVIVED — see `sharedoffline.spec.ts`** |

Two things are worth taking from the survivor beyond the fix. The gesture
exists FIVE times (a habit name, a reminder row, a reminders section head, a
notes section head, a calendar day-panel row) and four had a `dblclick`
somewhere — so the gap was one copy of something otherwise well covered,
which is the hardest kind to notice by reading. And `doubletap.spec.ts`
exists and is about something else entirely: a double tap not filing TWO
reminders. A name can look like coverage.

The drag result is the interesting near-miss. Five drag specs PASSED with
both drags yielding — they drag in short lists, where the enclosing
ScrollView never asks for the responder. Only the three in scrollable
contexts failed. A mutation that is caught by a minority of the tests that
look relevant is still caught, but it says which of them are actually
exercising the guard.

### Mutation-audited, 2026-08-11

Coverage says a line ran. It does not say anything would have noticed if the
line were wrong, which is the only question worth asking about a guard. So each
branch in seven modules was deleted or inverted in turn and the suite re-run.
**83 mutations.** One module was weak; the rest hold.

| module | mutations | survived |
|---|---|---|
| `update.ts` — shouldReload's six early returns | 6 | 0 |
| `sync.ts` — LWW, the tie-break's three clauses, rejected ids, dirty clearing | 6 | 0 |
| `day.ts` — folder tri-state, riders, overdue | 7 | 0 |
| `watch.ts` — feed filters, widget picker, empty groups, strays | 6 | 0 |
| `habit.ts` — dayShares counting | 1 | 0 |
| `normalize.ts` — every seed, every re-home, the edited report | 9 | 0 |
| `manage.ts` — all 48 single-line error guards | 48 | **33** |
| `server/lib/app.php` — sharing scope, auth, caps, passkeys | 22 | **2** |
| `server/lib/fetchurl.php` — the SSRF guards and redirects | 7 | **4** |
| `server/lib/store.php` — encryption, corrupt-file handling, the lock | 3 | **1** |
| `server/lib/webauthn.php` — the origin check (removed 2026-11-29 with the function and its spec; CalMind no longer carries the file) | 4 | **2** |
| the SWIFT the checkers extract — widget and watch | 6 | 0 |
| `parse.ts`, `undo.ts`, `rules.ts`, `recipe.ts`, `markdown.ts`, `layout.ts` | 30 | **5** |

manage.ts is written up in TODO; the short version is that 27 of the 33 were
bad-id defences that now share one table, five were rules (two of them the
sibling-asymmetry this repo keeps producing), and the last three are
unreachable behind an earlier guard and are deliberately left alone.

The server's two survivors were both real gaps in guards nothing else could
cover, since the server is the only thing enforcing either:

  · **The passkey UP/UV flags.** Every existing spec sent `0x05` — both user
    present and user verified — so deleting the guard that requires them failed
    nothing. It is the difference between someone holding the device and
    someone unlocking it with a face or a PIN, and the flags arrive from the
    client, which is untrusted by definition. Now covered with a correctly
    signed assertion for each of UP-only, UV-only and neither.
  · **require_auth's anchors.** `^Bearer <64 hex>$` loosened to a bare search
    passed everything, because no spec had ever sent a header of the wrong
    shape carrying a real token. Low stakes on its own — you still need the
    secret — and a line's worth of test.

fetchurl.php's four survivors are two different things, and telling them apart
was the work:

  · TWO ARE REDUNDANT, not uncovered. The explicit `127.` / `169.254.` /
    `0.0.0.0` shortcut and the metadata-address line sit BELOW a `filter_var`
    with NO_PRIV_RANGE|NO_RES_RANGE, which already refuses every one of those —
    checked address by address rather than assumed. They cannot change an
    answer, so no test can distinguish them. Defence in depth, left alone.
  · TWO ARE A GENUINE BLIND SPOT: redirects had no cover at all. Replacing the
    recursive call with a function that does not exist broke nothing, and
    neither did removing the hop limit. Nothing local can drive a redirect —
    every server this harness can reach is on 127.0.0.1, which the address
    guard refuses before the redirect branch is reached. The re-check itself
    stays structural (it re-enters fetch_url, so a redirect to a private host
    is refused like a direct one); what was extractable was the arithmetic
    that decides WHERE it goes, and pulling `fetch_next_url` out found two
    bugs in it — see TODO.

TWO THINGS THE TECHNIQUE NEEDS, both learned the hard way here:

  · **A mutation that fails to APPLY prints a green suite** and reads exactly
    like a guard that works. It happened twice in this session's other work —
    a regex that missed its target — so every sweep above checks the file
    actually changed and says `DID NOT APPLY` when it did not. Without that,
    83 green results would have been 83 confident lies.
  · **A fixture can mask the guard under test.** With one calendar in the
    store, manage's 'no such calendar' guard was shadowed by 'the last calendar
    stays' on the very next line: neutering it changed nothing observable, so
    the mutation survived a test written specifically to catch it. Two tests
    were dead on arrival until the fixture grew a second calendar and a second
    habit section. Re-running the sweep AFTER writing the tests is what found
    that; writing them was not enough.

The Swift row is the native seam, and it had never been checked the other way
round: the checkers were trusted to catch a broken Swift function without
anyone breaking one. Six mutations, all caught by exit code —
`check-widget-feed.sh` sees `toggledTicks` losing its remove branch, gaining a
duplicate, and `packed()` ignoring the height it is given (the overfill the owner
reported); `check-watch-feed.sh` sees `capped()` dropping its limit, counting
within days instead of across them, and a Codable field renamed on the wrist,
which is the cross-language drift it exists for. `check-watch-format.sh` had
already recorded its own proof.

  · store.php's one survivor was `flock(LOCK_EX)`, and the reason it had no
    cover is worth knowing: it CANNOT be tested through the API, because
    `php -S` serialises requests by itself — a parallel HTTP test would
    demonstrate the dev server's behaviour, not the lock's. Four real processes
    calling with_lock directly is what makes the race happen. Unlocked, 119 of
    160 increments are lost, on every run; locked, none are. A guard that only
    fires under concurrency needs a test that creates some.

  · A THIRD, from the passkey work: **a shared-state suite makes ORDER part of
    the test.** Placed after the counter-regression spec, all three new flag
    refusals passed — for the wrong reason, because that spec removes the
    passkey at the end and a 401 'not recognised' reads exactly like a 401
    'not verified'. Only the positive case at the end of the same test exposed
    it. Its signCount then had to be chosen against the specs either side:
    above its own attempts, below the 9 the counter spec must succeed with,
    above the 2 it must refuse.

Worth repeating on anything new here. It is the cheapest way to find a branch
nothing is watching, and a clean result is real evidence — but only once both
of the above are ruled out.

## server/ mail — lib/mail.php against a fake SMTP server (`server/tools/mail-test.php`, canon; `mail-app-test.php`, CalMind's)

Flag `mail_enabled` off opens no connection. On: STARTTLS or implicit TLS with authentication and reported refusals (`mail-test.php`); meeting delivery (`mail-app-test.php`). Missing credentials, untrusted certificates, invalid headers and failed login are rejected. Tests cover timeouts, dot-stuffing and message encoding against a disposable local SMTP server; no real mail is sent. Hardening cases, each run against a deliberate break of the code it covers (overall deadline, fwrite failure, STARTTLS guard, secret scrubbing, size limits, TLS 1.2 floor, strict reply codes, address shape, port-465 switch, NUL and HELO handling, final-dot check, 8BITMIME): a server dripping a byte every 300 ms is cut off at six times `smtp_timeout`; plaintext slipped in behind the 220 to STARTTLS is refused before the handshake; a server echoing the AUTH blob, user and password leaves none of them (plain or base64, any length) in the log; a body over 256 KiB, a subject or name over 255 bytes is refused without the body in the log; a TLS 1.1-only server is refused; reply lines over 2048 bytes, over 64 lines or with two codes, `250queued`, RCPT 251/450/550 and a 550/451 after the final dot all fail.

## apps/app — the web build in shared sign-in mode (`apps/app/test/sharedlogin.test.ts`, vitest)

`api.ts` is the one place the web build decides how it proves who it is. The file scripts `fetch` and `location` and loads
a fresh copy of the module per case (it keeps the CSRF secret in memory). It covers the redirect target (path only, the
fixture prefix, the desktop shell and native getting none), what the check made of each server answer (shared `401`, a
good cookie, a legacy `401`, a switched-on server that cannot read its store, offline, not JSON), the cookie session's
calls (the secret learned once, on every write, no `Authorization` header, a changed secret retried once, a cookie that
now names somebody else never carrying the write), the redirect loop guard, and that the bearer path is byte for byte
what it was. Saved web bearers are checked against the current shared cookie before cache hydration; shared logout and unknown identity keep cached work closed and preserved. Known legacy-form sessions retain offline opening; native and desktop retain their scoped bearer. `e2e/sharedsession.spec.ts` drives identity replacement, old-cache preservation, no-bearer writes and unknown-mode password refusal in the mounted app. Each guard was broken on purpose and the file went red (secret header, identity check, bearer header,
double-slash guard, logout wait, the shared branch). MealMind carries the same file against its own `api.ts`.

`e2e-shared/` (its own config, `playwright.shared.config.ts`, and its own port, 8795 or `CALMIND_E2E_SHARED_PORT`) is the same
thing in a real browser: one `php -S` serves the exported app, the real CalMind API and the real `public/account/index.php`
of the site checkout over scratch directories, with two placeholder accounts planted in the shared store (`seed.php`).
Cases: a fresh browser goes app, `/account/?next=/calmind/`, app, holding no token; the cookie session really syncs and the
next browser sees the work; Sign out sticks; a dead cookie and a pre-switch bearer token are dropped and sent to
`/account/`; the sign-in page sending the person back to an API that still refuses ends on a card, not a loop (by
referrer, and by the five-second mark for a browser without one); a shared sign-in that cannot answer shows its words and no
form; a cookie that now belongs to somebody else never carries the page's write (the work stays in its own snapshot);
and held, where CalMind keeps its form and a bearer token. The last case flips one line of the scratch site config
between `on` and `held` on the same server, so the other cases cannot be vacuous. "Off" and "site lib missing" answer the
503 now (shared sign-in is the only sign-in): held is the app's "sign-in unavailable" card with Try again and no form. The
gesture suite (`playwright.config.ts`) signs in the same real way (below, "e2e/").
`e2e-shared/appsignin.spec.ts` is app sign-in in the same harness (`CALMIND_E2E_SHARED_PORT=8905 npx playwright test -c
playwright.shared.config.ts e2e-shared/appsignin.spec.ts`; the router also serves the real `/account/app/`). The desktop shell
is faked at ONE seam, `window.__TAURI__.core.invoke`: node answers `signin_listen` with a real loopback http server, runs
`open_in_browser` in a SECOND browser context (the system browser's own cookie jar) and resolves `signin_wait` with the
query the listener received. Cases: Sign in, no username or password field, the account page with its banner, sign in as
alex, "Continue to CalMind as alex?", Continue, and the app is signed in (a 64-hex token, `suite: true`, scope `calmind` in
the shared store, no request ever carried `login`); the scheme return (a 303 to `com.seancheren.calmind:/signin` with a
64-hex code that redeems once and ends its session on replay); a wrong verifier; Cancel on the page (`access_denied` back to
the listener, the Sign in card, no error) and the app's own Cancel pill; held, where the API is legacy and the old form is
shown; and the screens by eye (the confirm page in midnight and sage at 420 and 1280 wide, the invalid-link page, the app's
Sign in, waiting and offline cards). Not provable here: a real desktop IPC call and an https-to-loopback hand-back inside
a running shell (no app is launched).
"Forgot password?" in the same harness: the app's button opens `/account/?view=recover&next=` the app sign-in page, the
account page's own reset form mails a code (the site's `SUITE_MINDSUITE_RESET_OUTBOX` seam, so nobody is mailed), the code
typed in lower case sets a new password, signing in there lands on "Continue to CalMind as rory?", and the app is signed in
with a `calmind` row and no `login` or `reset` through the app; the web build's stuck card links to the same view with its
`next` kept (`shared.spec.ts`).
Native acceptance: a Release iOS simulator build was tested against a disposable HTTPS account page and API, with a trust root confined to that simulator. XCTest drove the real system authentication session, password sign-in, account confirmation and return to the signed-in app; all assertions passed and the captured screens were inspected. The fixture, trust root and simulator were removed afterward.
Not covered in a browser: MealMind (its dev-host rule aims a page on 127.0.0.1 at port 8788, so its web build cannot be pointed at
this server without a second export built for it); its `api.ts` and `Login.tsx` are covered by the unit file and the same
`Login.tsx` bytes.

## apps/app — a partner's lists and the availability day (`apps/app/test/sharedwrites.test.ts`, `availday.test.ts`; `e2e/sharedoverlay.spec.ts`, `e2e/meetavail.spec.ts`)

`sharedwrites.ts` keeps the pulled copy of a partner's lists apart from my unsettled writes and draws the copy with the
writes laid over it. The unit file drives it with a fake API whose every reply is held until the test releases it, in any
order: a write is drawn before any request is answered (changed, new, deleted); writes go out one at a time in the order
made with strictly increasing stamps; a pull sent before a write and answered after it, a pull older than one already
applied, and a pull while the write is in flight never bring the old copy back; a pull sent after the acknowledgement
shows the server's copy; a refused write takes back exactly its own change, every write still queued for that partner is
taken back with it and never sent, earlier acknowledged writes stay, and the person is told the change was not saved (the
telling clears when dismissed in Settings, on the next acknowledged write or sign-out; no pull clears it, so neither sharing ending nor a switch to another partner hides it); an undo after the pull has landed
is drawn at once; a reply from before a sign-out is ignored. Each guard was broken on purpose and the file went red (stale
pull, drop-on-ack, same-record cancel, stamp). `availday.test.ts` does the same for the editor's day read (no hours until
that date's reply, replies for a date no longer selected ignored in any order, a failure for an old date silent).
`e2e/sharedoverlay.spec.ts` is the same in a browser with two linked accounts and 300 ms to 1.5 s injected on
`shared_put`/`shared_pull`: the undo after the pull has landed never makes the row vanish, an edit, a quick add and a delete
are drawn inside the delay and reach the owner, a forced 403 is taken back and the dot says the partner's change was not saved. A lost write reply (including a 5xx after applying it) pauses dependent writes and stays unconfirmed until a pull sent after the loss lands: a confirmed row resumes the queue without retrying, an absent write takes it back, and a failed pull or ended share cannot claim it was not saved. After a partner becomes unreadable, writes acknowledged or refused for another partner cannot settle the original lost reply; that warning lasts until sign-out/reset (two timing cases, before and after the loss). The browser case applies a real partner write then drops its response and checks that no false refusal or retry appears; a separate outage of both partner routes remains unconfirmed through own-list sync. Own-note status ignores partner failures, and refused-note status has space beside the section chip at 320 and 390 pixels. The retry case of
`e2e/meetavail.spec.ts` fails a day's `meetreq_day` read, asserts the hours stay empty and that tapping the day reads again.

## apps/app — what is kept on this device (`keptedits.test.ts`, `damagedcache.test.ts`, `signoutwarn.test.ts`; `e2e/sheetmerge.spec.ts`, `e2e/corruptboot.spec.ts`, `e2e/signout.spec.ts`; MealMind's `tools/kept-edits.mjs`)

The unit files (the same bytes in both apps) hold the store of a partner's unsaved writes to: written, and nothing else,
is kept; on disk before `made()` returns; gone once it landed or their list says it; one entry for several edits, with
the latest words and the earliest version, and another for words typed into the note opened afresh; entries of a later
version neither shown nor deleted; another account's never seen; two tabs never dropping each other's; storage that
refuses said, and tried again. In a browser: a refused edit left behind is read again after a reload and goes only at a
second press; saved again, it stands beside what the partner wrote meanwhile; the page closed with the cursor in the
words keeps them, and keeps nothing when the server had taken them in; the next account signed in here sees none of it.
A damaged copy says how many unsent changes could not be read, is saved as a file with the exact bytes, and is deleted at
the second press. `kept-edits.mjs` does the same for MealMind, with its sign-out warning and the last save before a
session the server ended is dropped.

## server/ — the API contract (PHP over real HTTP)

`server/tools/test.php` checks all seven days of meeting starts, rejection
before opening and at closing, timed overlaps, all-day events (including spans,
repeats and deletion), and owner overrides.

`server/tools/caldav-tests.php` also runs offline: a calendar larger than 8 MB
passes transport, XML parsing and aggregation intact; 32 MB is accepted at the
download boundary and larger responses and XML are refused.

- Auth: signup validation, hashed storage (no plaintext on disk), login,
  token revocation on password change, recovery codes (single-use, five
  wrong burns it).
- Sync: cursor round-trip, LWW, tombstones, malformed-row tolerance,
  MAX_BATCH/MAX_PAYLOAD caps, per-user walls.
- Sharing: the mutual gate re-checked from both stores on every request,
  bucket-filtered pulls, shared_put scope rules (structure refused, private
  rows unreachable both as stored and as sent), removal ending it instantly.
- The widget feed: read-only token (a bearer is refused as one), dated
  in / undated non-riders out, rolled repeats keeping future dates, hidden
  folders/calendars honoured, the cals= pin (narrow-only, stale → prefs),
  the 12-row cap, spoken times.

## e2e/ — gestures under a real mouse (Playwright)

The suite's by-eye column, given teeth: every spec gets its own fresh
account against a scratch API, so state never leaks. ACCOUNTS COME THROUGH
THE SHARED SIGN-IN, the app's only one: `e2e/router.php` serves the exported
app, the real API and the site checkout's real `/account/` page (plus
`/account/app/`), `e2e/serve.cjs` gives each server a scratch CalMind data
dir, a scratch site data dir (the shared store) and a scratch site config with
no hold, under the site's fixture switch (`SUITE_MINDSUITE_AUTH_TEST=1`), and
`e2e/account.ts` is the one helper: `signup()`/`enroll()` plant a unique
account in the scratch store (the router's `POST /__e2e/account`, as
`/account/`'s enrollment would leave it; there is no other way to make one)
and sign it in through the app, the account page's form and back to the
calendar; `signIn()` is a second device of the same person; `bearer()` and
`sessionBearer()` are the API's own login, for specs that seed through the API
as a native client does; `expectSignedOut()` is "on to /account/, or the app's
card when offline". The site lib is `CALMIND_SITE_LIB_TEST`, else the
seancheren-site checkout beside this repository's; without one the run stops
before the first spec. Specs of the legacy form were rewritten to the shared
behaviour: Delete account is not offered and `delete_account` answers 403
(`deleteaccount.spec.ts`); a password changed at `/account/` signs the other
device out, and this one has to sign in again too (`revoked.spec.ts`); a passkey is added and used on the account
page (`passkey.spec.ts`; the app's own passkey section and its "could not
check" case are gone); an offline boot opens the app's card and keeps the
unconfirmed account closed, its snapshot kept (`offlineboot.spec.ts`).
Covered: sign-up → Calendar
landing; add + tick; manager drag reorder surviving reload; two-press
delete; long-press inline edit; page edit mode's gate (absent → revealed →
Escape); row/section/cross-folder/empty-section drags (measured, entered
through edit mode as a finger must); kind conversion through the ✎ window;
duplicate ⧉; swipe-left delete arriving armed; week mode folding and paging;
rendered rich text; themes (pick → repaint → reload persists → logout
midnight); the full sharing handshake ×2 (live ticks from the @partner view
and the All canvas, shared note editing, recolour swatch, partner-destination
add); ?tick= quick-done; the rolled flash on and off; the remembered day.
(The widget setup page's pin went with the Scriptable widget's removal,
2026-08-12.)

Added since: the day panel's GROUP ORDER (one group per kind and owner, mine
before theirs, in the legend's kind order — read off the headings themselves);
the month cell's fixed two-row mark well, measured on every cell so a quiet
day can't stand shorter than a busy one; a habit dragging to a new spot and
surviving a reload; habits showing five day columns on a phone and seven with
room, with the pages abutting — no overlap, no gap; the web-app head and
manifest an install needs; and the owner's COLOUR CHAIN end to end — the folder's
colour in the manage menu reaching both the legend chip and the date's own
mark, including when the reminder is overdue (the case that was wrong);
a habit renaming on ONE tap once the pencil is on (and not before it); and
the suite's own scar — a day is selected by a TAP and nothing else, so a
sideways swipe pages without picking the cell it lands on and a vertical
one folds without picking either.

Two more shapes the suite had never taken, both added the same way — by
looking at what the tests DON'T vary rather than at the code:

```sh
npx playwright test e2e/desktop.spec.ts             # 1160×800, a desktop window
npx playwright install webkit                       # once
npx playwright test -c playwright.webkit.config.ts  # the spine, in WebKit
```

Every spec but one runs at 420×900 in Chromium. The desktop shell ships a
window at 1160×800 around this same bundle, and the owner's daily use is an iOS
home-screen web app — which is WebKit. So the width the desktop app runs at
and the engine the phone reads it in had both never run a test. The desktop
spec is about shape, not pixels (the column stays a bounded centred column,
nothing scrolls sideways, habits earns its full week at that width); the
WebKit config runs the spine only — sign up, add, tick, rendered markers, the
head an install needs — because gesture specs lean on synthetic mouse
behaviour that differs by engine and a red run full of harness noise teaches
nobody anything. It lives in its own config so the ordinary `npx playwright
test` neither changes nor needs the WebKit download.

**It is IN the deploy gate now** (`deploy-test.sh` runs it after the
Chromium suite), and the history of it being manual is why: through an
entire session of shipping to web it was never run — and the first run of
it found a real defect that Chromium could not see (a 50ms deferred focus
in the note editor). An engine the owner reads the app in every day had, in
practice, zero coverage. The suite count lives in TODO.md's steady-state
line, not here.

**The note-focus flake that haunted this suite is DEAD — fixed 2026-08-18,
by a design decision rather than a patch** (the owner: "tapping the title should
switch to editing the title", so the two orders of the race converge).
Twelve occurrences, two retracted rate claims, and every measurement on the
way are preserved in the pre-compression TODO (`git show 7eefa6c:TODO.md`,
§2) — read it before believing any new intermittent WebKit failure is that
flake reborn, and before spending an evening measuring a rate, which was
tried twice and refuted twice.

Every one of those signs up a FRESH account and drives half a dozen records,
which is not the shape the app actually runs against. `e2e/seeded.spec.ts`
closes that: it runs `server/tools/seed-example.php` against the harness to
build the demo store through the real API — a couple of hundred records over
several folders and sections, overdue rows, a rider, repeats mid-stream, three
calendars, two months of habit history, all anchored on today — then signs in
and reads what the screens make of it. It is the only test where the legend
balancer meets more than two chips, and the only one that would catch a screen
that goes blank or throws at size.

A session dying underneath you is covered too (`e2e/revoked.spec.ts`): the
account page ends every session of the account on a password change — the site's rule,
with its own test — and this is the OTHER end, which had never run. The second
device's next call comes back 401 and it must return to the sign-in, not treat a
dead token as "offline" and keep taking edits that can never land. The device
that made the change signs in again with the new password.

One spec guards the others: `e2e/testids.spec.ts` checks that every testID any
spec reaches for is actually rendered somewhere in the app. A misspelled testID
is not a failing test, it is a PASSING one — `toHaveCount(0)` and
`not.toBeVisible` on a name nothing renders are true forever, and this suite
has a dozen such assertions, all of them guarding behaviour that is hard to
check any other way. A typo would retire the guard silently rather than
announce itself. It handles template-built ids (`share-${bucket}-${name}`) by
prefix, and asserts it read both sides before comparing, so an empty scan
cannot pass for a clean one.

`e2e/chrome.spec.ts` watches the top bar, which nothing did until it broke
twice in one day. Back must sit LEFT of the title on every screen; a screen
with a picker keeps it in every view mode; the username pill is always there.
Both of the day's regressions were controls that came and went or sat on the
wrong side, and either way everything beside them moved — which from outside
looks like "all the button placement is broken". Verified with teeth:
reintroducing both regressions turns two of the three red.

The WebKit run (`npm run test:webkit`) grew on
the day the owner said the button placement was broken. It now carries the header
rules and recipe scaling as well as the original spine, because those are what
he actually looks at and they had only ever been checked in Chromium — an
engine he does not use. His daily reading is an iOS home-screen web app, which
is WebKit, and so is the macOS desktop shell. (Its count lives in TODO.md's
steady-state line — a number written here went stale twice.)

Passkeys are verified TWICE, against different things. `e2e/passkey.spec.ts`
runs locally and proves the wiring; `e2e/live-passkey.spec.ts` runs against the
deployed test server and proves the parts that only exist there — a
relying-party id derived from a real host rather than localhost, an origin with
no port, and a genuinely secure context. Those fail invisibly: every passkey
stops working at once with no error until someone tries to sign in. Both live
specs use the shared sign-in, the app's only one: the app sends the browser to
the target's /account/ and back; the passkey is added and used on /account/,
and removed again at the end.

They are opt-in, with no default target (`e2e/live.ts`): `CALMIND_LIVE_URL`
names the app on a test instance, and a remote one also needs a throwaway
account, since accounts are made by email enrollment:

    CALMIND_LIVE_URL=https://test.<domain>/calmind/ CALMIND_LIVE_USER=… CALMIND_LIVE_PASSWORD=… npx playwright test live-

A target must be loopback or https on a `test.` or `dev.` host, the only
labels the site's `.htaccess` routes to their own instances (any other label,
`staging.` included, would be served by the production root and its account
store); any other host, production included, fails the spec file before a
page opens. That refusal throws when `e2e/live.ts` loads, so a bad or
production `CALMIND_LIVE_URL` left exported fails EVERY Playwright run that
collects the live specs, the deploy gate included: unset it when done. A named
account must have a password (the passkey spec verifies with it and removes
its passkey with it; a passkey-only account skips with that message). A
loopback URL naming the gesture harness (`http://localhost:<port>/calmind/`,
host name not IP for the passkey) plants a fresh account through
`/__e2e/account` and runs both specs locally.

The passkey spec removes the passkey it added even after a mid-test failure,
signing in with the password first if the failure left it signed out; a
cleanup failure is logged and never hides the original error (after a passing
run it fails the test).

`e2e/live-watchtick.spec.ts` is the second live spec (2026-08-19,
unblocked by the throwaway-account approval): the wrist's whole loop against
the deployed test server — a browser types a reminder, the spec builds the
exact `watchFeed` the wrist would receive, answers with the row's id applied
precisely as store.tsx's onWatchTick applies it, syncs through core's own
SyncEngine, and the reloaded browser watches the done row leave the list.
Only WatchConnectivity itself is out of frame; the swift seam checkers hold
that end. Same opt-in and target rules; a named account keeps the one
uniquely named reminder it adds, ticked done, and the API token the spec mints
for its sync is revoked (`logout`) at the end.

SIGNING OUT is checked against a storage that will not delete —
`e2e/signout.spec.ts`, added 2026-08-12. The two tests there are deliberately
unequal, and it is worth knowing which is which. The online one passes with
the fix and without it: it exists to pin the REASON the leftover token is
normally harmless, which is that the server revokes it, and that reason was
being assumed rather than tested. The offline one is the test with teeth —
with no server to revoke anything, the device is the only authority left, and
before the fix it restored the session and showed the account's cached
snapshot on a device where Sign out had been pressed.

Both drive the failure by making `Storage.prototype.removeItem` throw for the
session key alone. Not a dead store: the snapshot still writes, which is what
leaves the data there to be shown. Found by taking CLAUDE.md's own instruction
literally — search for the silent catches and triage each by what is lost.
Nineteen of them; eighteen lose fold state, which costs a re-open. The
nineteenth was this.

The DESKTOP had its own smoke, `./desktop/smoke.sh` (retired with the Tauri shell; kept for the lesson), and one of its five
checks is the only one that says anything hard. Tauri compiles the frontend
into the binary and compresses it, so neither the html nor the app's own
strings can be grepped back out — which makes "it built" extremely easy to
mistake for "it has tonight's work in it". The exported bundle filename is
content-hashed and DOES survive as a plain string in the asset index, so
matching it against apps/app/dist is a real link between the .app and the
source. The other four (bundle exists, launches, survives, quits) are worth
having and prove much less.

A first version of that check globbed a path that did not exist, so it
searched the binary for the empty string and reported a confident YES. It is
worth assuming a green check is lying until it has been shown failing at
least once.

It then went wrong a SECOND way, which is the more interesting one. An export
emits MORE THAN ONE file called index-<hash>.js: the entry bundle (~700KB,
named by index.html) and an async chunk it loads at runtime (~18KB). Nothing
is stale and nothing accumulates — they are both current, and
`find … | head -1` picks between them arbitrarily. So the check could match
the async chunk, find it in the binary, and pass without ever having looked at
the bundle that matters. It now reads the name out of dist/index.html.

The same arbitrary pick sent me chasing a phantom "the deploy is not landing"
for ten minutes. Compare index.html to index.html, never a directory listing
to a directory listing.

My first explanation for this was that expo leaves old bundles behind, and I
briefly had `rm -rf dist` in the export script on the strength of it. That was
wrong — a clean export still emits two — and the change went back out. A fix
resting on a false diagnosis is worse than the bug, because it looks handled.

Nor did any of them have a remote edit land WHILE TYPING.
`e2e/clobber.spec.ts` is the one that found a real bug. The body writes on
every keystroke, so while you are actually typing your copy is always newest
and nothing can land on it — the window is the pause. Type a sentence, stop
to think, and the thirty-second poll arrives with a newer version from the
other device: the field is bound straight to the record, so the half-typed
sentence was replaced in place, silently, with the cursor still in it.

Both fields now hold their own copy while they have the cursor — the record
still gets every keystroke, only the read-back is deferred. The specs pin
both the shelter and its limit: the rest of the editor keeps tracking the
other device, because a guard that froze the whole screen would be a worse
bug than the one it fixed.

Nor did any of them have something DELETED out from under them.
`e2e/deletedunder.spec.ts` opens a note on one device and deletes it on
another — an ordinary Tuesday across three clients, not a stress test. The
editor holds its record by looking it up on every render, so the moment that
delete syncs in the lookup returns nothing; the spec holds that this is a
graceful fall back to a working list rather than a blank screen with no way
out, and that nothing throws on the way.

That answer turned out not to be the whole house's. The item sheet — the
add/edit window over the calendar and reminders — is handed a RECORD rather
than an id, and never looked at it again, so the same delete left it editing
a snapshot of something that no longer existed. Pressing Save wrote the
snapshot back with a fresh `updated`, LWW beat the tombstone, and the deletion
was undone on every device: measured, the row the owner deleted on one client came
back on both, wearing the text he had just typed on the other.
`e2e/zombiesheet.spec.ts` pins the sheet to the editor's behaviour — it leaves
when its record does, and the reminder stays deleted. The wait in it is 36
seconds because the 30-second pull is the only thing that carries another
device's delete in: a reload would close the sheet and destroy the state under
test, and behind a modal there is no mutation to schedule an earlier sync.
Its first draft asked whether the sheet was gone AFTER pressing Save, which
Save does by itself — green with the bug present and with it absent. Breaking
the guard and watching which assertion went red is what caught it, and the
check now reads the sheet's state before the press and asserts it after.

Nor did any of them press a button TWICE. A thumb double-taps constantly, and
`e2e/doubletap.spec.ts` checks the three places a second press would cost
something: Done on the Add tab filing two copies, a section add committing on
both Enter and blur (the pair that already caught Notes out once, which is why
addNote carries a committed-flag), and a toggle put back where it started. All
three hold — but the guards are INCIDENTAL, not deliberate: a field clearing
itself, a screen navigating away, a completed row hiding. That is precisely
the sort of protection that stops existing without anyone noticing, which is
why it is worth pinning.

Nor did any of them get INTERRUPTED. Every spec finishes what it starts —
types, presses Enter, moves on — while a phone constantly does the opposite.
`e2e/interrupted.spec.ts` renames a reminder and switches tab without
pressing Enter (the inline edit holds its text locally and writes it on blur,
so this rests entirely on blur firing when the screen is torn out from under
it), and types half a sentence into a note before navigating away and
reloading. Both survive — and both run in the WebKit config too, because
whether blur fires on a teardown is precisely the sort of thing two engines
answer differently, and an edit that survives in Chromium and vanishes in
WebKit would vanish on the owner's phone specifically.

Nor did any of them type anything LONG. Every spec uses tidy little strings
("buy milk", "peel garlic"), while real use pastes URLs and dictates
sentences. `e2e/longtext.spec.ts` puts a running sentence and an
unbreakable no-spaces URL through the reminders list, the calendar's day
panel (the tightest row there is — tick, chips and an edit cluster beside
the text), the notes list and the note editor, and asserts the one thing
that actually breaks: the document never scrolls SIDEWAYS. Horizontal
overflow on a phone is miserable and permanent, and nothing else was
watching for it.

Nor did any of them run on a day other than today. `e2e/clock.spec.ts` freezes
the app's clock (a `Date` swapped in before the bundle loads) and draws the
screens on the days that break things: New Year's Eve — December paging into
January, and a typed "tomorrow" crossing into the next year — and February
29th, stepping into March and back. Core has vectors for the arithmetic; this
is the other half, the screens on those days, which no vector reaches. Both
passed first try, which is the answer you want and the reason to keep them.

### Edit mode, and the gestures that end it (2026-08-10)

The owner removed the Done button, so tapping out is the ONLY way to leave edit
mode — which makes "can he get stuck?" the question these specs exist to
answer. Each of Reminders, Notes and Habits is driven the same way: hold to
enter, then leave by the FOLDER header, the SECTION header, and blank space
below the list. The headers matter because a full screen has no blank space,
and they are the only always-visible surface that is not a control.

Two rules underneath, both learned by getting them wrong first:

  - The header is a plain View, never a Pressable. As a Pressable it fired
    its own onPress on the release of the long-press that had just opened
    edit mode, so edit mode opened and shut in one gesture; both Habits specs
    caught it. As a View the tap reaches the rules that already exist — the
    document listener on web, the EditExit wrapper on native — and those
    already guard that opening click.
  - Its testID is `head-sec-` / `head-fold-`, not `sechead-` / `foldhead-`.
    The allow-lists keep `[data-testid^="sec"]` and `[data-testid^="fold"]`,
    so the obvious names make the header EXEMPT from the rule it exists to
    trigger. Proven: rename Habits' to `hsec-head-` and its spec goes red.

Zero shift on entering edit mode is measured rather than asserted — see the
scratch measurement in the commit for 2026-08-10: rows identical in height,
y, tick x, tick y and body width, on both ways in.

### Collapse-all, the date sheet, and the two routes into the note editor

`collapse-all` had NO behavioural test on any screen until today. chevrons.spec
checks it is the right glyph in the right box, which says nothing about
whether pressing it folds anything. It now folds and unfolds on the list AND
the calendar's day panel — the latter being a control one day old.

The note date sheet is driven through all three of its controls, including
CLEAR, which is the one that fails silently: a note keeps a date nobody can
see it still has. Its absence is proven the way a date matters — the note is
gone from the calendar afterwards. A typed `12/25` is asserted to store a
real `YYYY-12-25`, because it did not: the field wrote the characters
straight into payload.date while every comparison in the app is against
YYYY-MM-DD.

Both routes into the note editor are pinned — from the calendar's day panel
and from the Add sheet — because Back now returns to whichever tab you came
from, and the Add route is where "stuck" would look most like working
software: the editor closing to the notes list with the tab unchanged.

## Live freshness (`packages/core/test/freshness.test.ts`, `e2e/livesync.spec.ts`, `server/tools/test.php` probe), 2026-12-18

The cadence is core's and runs on a fake clock: how soon a focused, unfocused or hidden surface sees another device's
write, the requests that costs, backoff, a server without `probe`, a stuck space chased once per head, owed edits.
The server spec pins the probe's head to the next sync's cursor (no move on echo or no-op, sidecar rebuilt). The
e2e spec writes through the sync API as another device (MindSuite Desktop's pane, the phone) and measures, with no
reload, the time until the row is drawn. Measured on the same harness, pre-change client against this one:

| Reader | Before (30 s poll) | After |
| --- | --- | --- |
| focused | 26.4 s | 3.3 s |
| visible, unfocused | 29.4 s | 13.8 s |
| hidden, then shown | 31 ms | 29 ms |
| refocused (no visibility change) | 23.4 s | 26 ms |
| network back | 27.9 s | 27 ms |
| MindSuite web shell pane shown (display:none iframe) | 23.0 s | 28 ms |

`CALMIND_LIVESYNC_MEASURE=1` only measures (45 s bounds), for recording an older build. The complication budget gate
is pinned in `tools/check-widget-feed.sh` and the push dedupe in `watchpush.test.ts`.

**Wake-up push** (`server/lib/push.php`; `server/tools/test.php` "silent push", core `pushreg.test.ts`,
`tools/check-push-env.sh`). The server spec runs the push worker against an outbox (`CALMIND_PUSH_OUTBOX`, a 2 s gap
via `CALMIND_PUSH_GAP`; both honoured off the host only): only the other phones are woken, a pull, an echo and a recipe
push nothing, a burst is one push plus one trailing, an unregistered phone is left alone; and the APNs leg against a
stub over cURL (ES256 provider token verified with openssl, headers, a 410 token dropped, the token reused).

**The iOS paths on a simulator**, 2026-12-18: a Release simulator build with `EXPO_PUBLIC_API_URL` at a local API (the
shared sign-in fixture, an account's session written into the app's AsyncStorage), iPhone 17 + Apple Watch Series 11
simulators paired. The phone app was suspended (Settings in front) and another client wrote an event through the
sync API. `xcrun simctl push` delivers a background push to a simulator as a background-fetch launch, so the run goes
through `performFetchWithCompletionHandler`, which shares `wantFresh` with the push handler; the APNs leg and
`didReceiveRemoteNotification` itself need an APNs key and a device. Measured to the widget's App Group feed
(`watchlist.json`):

| Phone app suspended, change made elsewhere | Before | After |
| --- | --- | --- |
| widget feed holds it | not in 92 s (the app made no request at all) | 0.9-1.0 s after the write (0.08 s after delivery; the server queued the push 0.6-0.7 s after the write) |
| watch cache holds it, neither app open | not until the watch app is opened | 2.4 s after delivery: the context woke the watch app in the background (`.backgroundTask(.watchConnectivity)`) |
| watch app opened | the phone's cached list | the server-fresh list 1.3 s after the watch asked (the watch simulator's cold launch took 13 s before it asked) |

`BGTaskScheduler.register` runs at launch without complaint; `submit` answers `Unavailable` on a simulator, so the
background refresh floor only runs on a device. `isComplicationEnabled` is false without a complication on the face,
so the complication transfer was not spent in this run.

## What only an eye can check

- **Icon-button centring** — the suite's pre-deploy rule verbatim: every
  glyph button re-checked visually on touched pages before deploying.
- Colour truth (palettes, washes, contrast on all four themes), font sizes
  and rhythm — the owner steers these from screenshots; match prod's CSS values.
- Native: the iOS/Android sims (login → Calendar smoke) and the watch.
  WatchConnectivity IS proven end-to-end on sims, with two gotchas that
  will bite again: the phone must run the watch-EMBEDDED build (a phone
  app without its companion makes updateApplicationContext throw, silently
  eaten by the try?), and sim pairs drift to 'active, disconnected' —
  bounce the WATCH sim and re-check `xcrun simctl list pairs`.

- **The Modal safe-area trap** — CLAUDE.md's most expensive recurring one: a
  Modal is its own window, so anything absolutely positioned in it is measured
  from the top of the SCREEN and sits under the clock. Three such bugs were
  invisible in every browser test.

  All eighteen Modals were read for that shape on 2026-08-11 and only three
  files position anything absolutely at all. None is the dangerous case:
  Reminders' `editCluster` floats over a ROW, and Notes' `edStatus` lives in
  the note editor, which is a screen rather than a Modal —
  and `App.tsx` wraps every screen in a SafeAreaView on all four edges, so a
  screen-level `top` is already measured from below the notch.

  The one that depends on an assumption is chrome.tsx's user menu: it hangs off
  a `measureInWindow` of the pill, inside a Modal, with no inset added — on the
  reasoning that measureInWindow returns window coordinates which already
  include the SafeAreaView's padding, so they are the same space the Modal lays
  out in. The fallback path beside it DOES add `insets.top`, because it has no
  measurement to work from.

  ATTEMPTED ON THE SIMULATOR, 2026-08-11, AND THE ATTEMPT WAS INVALID —
  which is worth more than the check would have been. The app launched, the
  menu hung neatly under the pill, and it looked like a clean confirmation.
  It was not: the running JS was older than the source. Two independent markers
  said so — the menu had no "Undo last delete" row, which chrome.tsx renders
  UNCONDITIONALLY, and the top bar had no sync dot, which is in every web
  screenshot of the same code.

  The cause is worth knowing before anyone repeats it. The installed .app dates
  from 2026-08-10 and is a Debug build, so it takes its JavaScript from Metro
  rather than from itself — and the Metro on 8081 has been up since 2026-08-08
  and belongs to another session. Two sessions share this repo, so it is not
  ours to restart. Nothing about the screen said any of this; it rendered
  perfectly, just a version behind.

  So "open it on the simulator and look" is a trap in its current state.
  `npm run test:simfresh` now answers the first half of the question — it
  compares the installed .app on every booted simulator, and the Metro on 8081,
  against the newest source file, and says which is behind and by how long. On
  the day it was written it reported all three: two stale .apps and a
  three-day-old dev server.

  It cannot see which bundle the app has already CACHED, so the second half is
  still a MARKER: something today's source renders and yesterday's did not,
  looked for on the screen. The two that caught this were free — the "Undo last
  delete" row in the user menu and the sync dot in the top bar.

  THAT REASONING IS NOT A SIGHTING. It is consistent and it matches the
  comment, and this exact class has been reasoned wrong here three times
  before. The e2e cover is web only, where a Modal is a div in the same
  document and the question does not arise. If the menu ever hangs level with
  the status bar on a phone, this is the line to look at.

**A pass was actually done on 2026-08-11**, at 390px and 1160px, through
Playwright screenshots rather than the in-app browser (whose clicks kept timing
out). Reminders at rest and in edit mode, the calendar grid and day panel, the
notes list, the note editor, habits at five and seven columns, the add page,
the user menu, Settings and the sharing sheet.

It found ONE bug, and it was one nothing else could have found: the note
editor's footer printed the literal string `'Saved'` whatever had happened. A
hardcoded string is exactly as green as a correct one, and mutating it changes
nothing any test asserts. Fixed; see TODO.

TWO THINGS LOOKED WRONG AND WERE NOT, both worth writing down because the
temptation to report them was real:

  · The desktop column looked off-centre in the screenshot. Measured: 260/260
    at 1160px, 400/400 at 1440, 130/130 at 900, a fixed 640px column. The
    screenshot is 2320px shown at 2000 and the arithmetic was done against the
    wrong basis — the same trap that made an earlier click land on the wrong
    button. MEASURE the element; never read a position off a resized image.
  · Habits' pager says "This week" at seven columns and a date range at five.
    That is `w === 0 && cols === 7` in the source, deliberate, and the dates
    are on screen directly beneath it either way.
  The script's FORMATTING is pinned by the widget spec (header row, uppercase
  day headings, the rules, the right-aligned time) because two copies of it
  drifted apart once and the flat one shipped.
- **The NATIVE home-screen widget's pixels.** Everything behind them is
  covered — the entitlements, the cache writer, core's shape, HomeWidget's
  decoder and `drawnDays` — and none of that is the same as having seen it.
  It cannot be seen from here either: a simulator build carries no
  entitlements whether it is signed or not, so App Groups do not exist there
  and the widget has nothing to read. It needs the owner's phone and a look. The
  same goes for the watch, with one difference worth remembering — the watch
  app itself DOES render on a watchOS simulator, and the day someone finally
  looked at one it produced three bugs in an hour, so there is no excuse for
  waiting on a wrist.
- OCR against REAL photographs. e2e/ocr.spec.ts drives the real engine, but
  over a fixture card this repo draws itself (e2e/fixtures/recipe-card.svg,
  rasterised by the browser mid-run) — so it proves the pipeline and the
  parsing rules, not how tesseract copes with a glossy page, a handwritten
  card, or a photo taken at an angle. That needs the owner's camera.
- Anything the export can't exercise: iOS keyboard behavior, safe areas,
  home-screen PWA standalone mode. **The status-bar strip is the live
  example**: the head now carries viewport-fit=cover and the translucent
  style, and a spec holds those in the HTML — but whether an INSTALLED web
  app draws the strip in the theme's colour can only be seen on a phone.
  Two things to know when checking it: iOS caches the head at install, so
  the icon must be DELETED and re-added, not just relaunched; and the
  simulator accepts no synthetic tap anywhere in the bottom toolbar (in
  Safari as much as in our own tab bar), so Add to Home Screen cannot be
  driven from here at all. That last limitation also puts the Habits, Notes
  and Reminders tabs out of reach on the iOS sim — **use ANDROID for any
  native gesture you need to see**: `adb shell input tap/swipe` is accepted
  everywhere the iOS sim refuses it, and that is how the drag was finally
  witnessed (grips revealed by ✎, a habit dragged past its neighbour and
  dragged back). Boot notes for the emulator, both of which cost time once:
  it can come up with a dead graphics state and never open its adb port at
  all (kill it hard — a plain pkill doesn't — and restart with `-gpu
  swiftshader_indirect`), and `expo run:android --device` wants the AVD
  NAME, not the adb serial.
- **Desktop**: `apps/desktop` has its unit tests (`npm run check`: identity, page handler, window
  lockdown, sign-in loopback, release tools, and the guard that it needs nothing of `../Desktop`) and a hidden smoke
  (`node test/smoke.cjs [<packaged executable>]`: offline open, CSP, API through a loopback stand-in, no other network,
  navigation lockdown, the full sign-in round trip), run by CI on the packaged Windows and Linux builds. MindSuite
  Desktop's smoke checks its CalMind pane serves the staged copy of this app. The bundle is the web export the e2e suite drives.

The stalled-sync browser check advances the browser clock through three poll intervals and a request deadline, measures concurrent fetches and verifies retry and status. Removing the in-flight guard makes it fail; healthy sequential retries are allowed. The `requestdeadline` unit in each app also covers headers arriving before a JSON body stalls: the request deadline remains active until the body settles.

Backlog drag regressions: `dragquick.spec.ts` starts a folder grip on reopening and releases outside the card; `dragabove.spec.ts` checks the actual grip stays under the pointer after a synced insertion; `habitsections.spec.ts` moves the last section above the first and reloads. `dragstate.test.ts` covers the same geometry under delayed/native-style measurements. Own-mode passkey fixtures in `server/tools/test.php` cover repeated zero-counter assertions, supplied user handles, attested data on assertions and the account-gone/credential-not-yet-cleaned deletion interval.

The wide layout's right pane (from 1180 px) is a column of cards on a recessed well: quick add, the section's resting card, and under it the open item's editor (the owner, 2026-12-27, who also dropped the Coming up card). Their heights come from one measured rule (`components/panecards.ts`): Add is whole; the resting card never goes and never moves when an item opens, and keeps at least its minimum; the editor takes the rest and scrolls inside itself. While an item is open the resting card leaves the editor up to a fixed room (`EDITOR_ROOM`, the event form with its Time and End rows), never a measured one, so the editor starts at one place for every form and while a form grows; a shorter form leaves empty well under it. The opened item's row is scrolled into view in the resting card (`components/RestingScroll.tsx`). `apps/app/test/panecards.test.ts` pins that rule at every height and the contrast the cards' edges keep in all four themes. `apps/app/test/doublepress.test.ts` pins the guard that drops the second half of a double-click anywhere in the pane but the card the first half was in, and the same rule for menus and windows.

On the Calendar the resting card is the selected day. `e2e/panecards.spec.ts` drives the real pane: gap, border and header rule held by contrast ratios read off the page in Midnight and Sage; every card whole beside an open editor in a tall window; at seven window heights, for an event, a reminder and a read-only event, the day where it was and at its minimum or more, cut only to leave the fixed room, the editor starting at the same place for all three and the opened row in view; + Time, + End and + Repeat, and taking them away, moving nothing under the pointer; a real double-click on a row the form comes to cover, on Close where the day's rows come back, and on Cancel, Save and Close where the bare well is left, with no words selected; the editor card's own scroll in a short window and the day card's in a busy day; Esc, Cancel and Save; opening from the day card and from the grid while another editor is open; and the form's input surviving 1180 px both ways without a remount. `e2e/panecards-shots.spec.ts` is opt-in and writes screenshots to look at: `CALMIND_PANE_SHOTS=<dir> npx playwright test e2e/panecards-shots.spec.ts` after `npm run export:web`, the pane at three window sizes in both themes, resting and editing, plus a read-only event and one of Notes.

On Reminders it is Today (late, then due today; absent when there are none), handed to the shell through `components/restpane.ts` like the others. Which reminders those are is core's `remindersAhead`, held by `spec/remindersahead.json` (`packages/core/test/remindersahead.test.ts`; its `later` days are drawn nowhere now). `apps/app/test/reminderrows.test.ts` holds the due chip the list and the pane share (a late row reads as the list's chip) and the content key the card is memoised on, so a write it does not show leaves it alone; an empty `folders` (a partner's list view) keeps none, as TODO.md §3 records. `e2e/reminderpane.spec.ts` drives it: quick add out of the main column and into the pane, the cards' order and gaps, rows opening their reminder from Today and the list, Save and Esc, a tick taking a late one off Today, a later reminder staying out of the pane, Event picked on the Calendar's Add card leaving Reminders' a reminder (a kind picked on a tab is kept there as the field moves panes), Calendar and Reminders each keeping their own cards, the typed draft surviving 1180 px both ways, 1100 px keeping the over-the-list item and quick add under the top bar, and Today in place in a short window with Save still reached. `e2e/reminderpane-shots.spec.ts` is its opt-in screenshots (1280x820, 1440x1000, 1100x900, Midnight and Sage, resting and editing, many long titles), run the same way.

On Notes it is Recently edited: the five notes of the list written last, by `Rec.updated` (core's `recentNotes` and `writtenLabel`, `packages/core/test/recentnotes.test.ts`), absent when there are none. `e2e/notespane.spec.ts` drives it with notes dated through the API: the order and the Today, Yesterday and short-date labels; a click and Enter opening a note to read, its row marked, the pane staying put; typing bringing a note to the top; a folder the list hides leaving the card; a note added from the pane going Back to the list; a search giving way to a recent note; edit mode ending; an account with no notes showing the Add card alone; and 1179 px keeping quick add under the top bar. Its last test is a phone's: Back from a note searched for on Notes goes to the tab before Notes.

Under the wide layout's section buttons the sidebar holds a navigator (the owner, 2026-12-27): on Reminders and Notes the folders and sections the list is showing, with their counts, handed to the shell through `components/navpane.ts`; Habits has none, and the Calendar's is the next paragraph. What it lists, which section is in view and how far a jump scrolls are core's (`packages/core/src/navigator.ts`, `packages/core/test/navigator.test.ts`); `components/listnav.tsx` measures the list and scrolls it, `components/WideNavRows.tsx` draws the rows. `e2e/navigator.spec.ts` drives it: a click or Enter scrolling the list to a section, the focus staying on the row; the mark following the scroll with the list neither changed nor rendered again; a last or an empty section marked although the next one is as near the top; folds of its own, remembered, and a jump unfolding the list; a tick counted; a folder the list hides left out; a folded folder marked for the section in view inside it; the focus going to the nearest row, or the section's button, when another device deletes the row it is on; the arrows level with their names at twice the text; the marked row brought into view in a short sidebar; a jump leaving a search and an open note; on Notes a section opening to its notes, the open one marked in its opened section; MealMind's recipes; and a partner's folders on All and on their own page. `e2e/navhelpers.ts` seeds its account, `e2e/partner.ts` the partner it shares with `listlayout.spec.ts`. `apps/app/test/navpane.test.ts` holds that a remembered set keeps one subscription.

On the Calendar the navigator is the events ahead on the calendars that show, by week and month or by calendar, chosen by the two icons above it (the owner, 2026-12-27). Which events, their groups, order and dates are core's (`packages/core/src/eventsahead.ts`, `packages/core/test/eventsahead.test.ts`, which also holds it to `dayItems`: the day a row goes to is the first from today with the event on it); `components/WideEventNav.tsx` draws them. Subscribed calendars are not in it: their occurrences are worked out only for the days the grid shows. `e2e/eventnav.spec.ts` drives it with the page's clock on January 6, 2026: both groupings as drawn, the choice and the folds remembered; a click going to the event's day (a rolled grid staying when the day shows, another month or year coming when it does not), opening it in the Editing card and tinting its line on every day; the mark coming and going with the open event, however it was opened; what was typed surviving a second click and a selected day; Week and List staying as they are; the keyboard; the rainbow menu, a new, renamed, moved and deleted event and midnight followed; a full day showing the open event in place of its last line; and a partner's calendar. `seedAhead` in `e2e/navhelpers.ts` seeds its account.

Both rainbow menus end in "Manage reminders…" and "Manage calendars…" and open one window, "Reminders and calendars", at every width (the owner, 2026-12-27): `components/PickMenu.tsx` draws the menus, `components/ManageWindow.tsx` the window, hosted once in `App.tsx` and opened through `components/managestore.ts`; Notes keeps `FolderManager.tsx`, hosted in the same place. The default it shows is core's `defaultFor` (`packages/core/src/defaults.ts`, `packages/core/test/defaults.test.ts`), which the Add lines file by too, so a stale or missing choice shows where a new item really goes. `e2e/managewindow.spec.ts` drives it at 1440x900 and 390x844: the rows of each menu and its boxes by name, state and Space; the column asked for in focus and the focus back on what opened it; everything a folder, a calendar, a subscribed calendar and a partner's can have done to them; the default chosen, tagged in the window and in the Add lists, a one-off choice dropped; "Change the default…"; Escape at once and innermost first; Tab held in the window and nothing scrolled by using it; double-clicks; a press that begins or ends on the backdrop only; long names in many rows; the sidebar following a rename, colour, hiding and deletion at once; and what was typed kept across 900 px. `e2e/manageedges.spec.ts` has what an independent tester found wrong with it: All, Dated and None and the colours clicked in the middle on each of the last three rows, at 1440, 1180, 1000 and 390 px, for a new account and for five folders with a partner's; the default lists open on their current row, and every Tab stop there and in the rainbow menus a control with a name; names with no spaces; a name half typed kept by every way out but Escape, in the windows for Notes' folders and Habits' sections too, where a refused name keeps the window open; the page behind still under the arrow keys and the wheel; everything in reach in a window 320 px tall; an armed cross disarmed by its refusal, by time and by any other press, and not fired by a held Enter; the phone's Add screen after its one-off list is deleted; and a page whose only shown folder, calendar, notes folder or habits section is deleted, which shows All, while a partner's or a subscribed calendar ticked beside it goes on showing alone. What a page shows is one function, `pageView` in `packages/mind-core/src/manage.ts` (`packages/mind-core/test/manage.test.ts`): the pages, the menus' ticks, the deletes and `showAgain` all read it. The delete writes the way back to All itself, and only when nothing else would show; no window writes it for being open, so what another device chose stands (two devices drive that). For a delete by an older app, which writes nothing, the page shows All and the next add or new folder stores it. The two other windows keep their message and Done under the scroll, and an open default list keeps the keyboard when its current row is deleted elsewhere. The guard for double-clicks is `guardWindows` in `components/doublepress.ts`; where the keyboard goes when a control leaves is `components/windowfocus.ts`. `seedManage` in `e2e/navhelpers.ts` seeds its account.

The wheel rolls the wide Month grid by weeks (the owner, 2026-12-27). Which weeks it holds, the month in its title (the one most of the days belong to, the earlier of two with as many), making a day visible and where Week view lands are core's (`packages/core/src/monthplace.ts`, `packages/core/test/monthplace.test.ts`); how far a gesture goes is `components/wheelstep.ts` (`apps/app/test/wheelstep.test.ts`): Month view a week per row of travel while the wheel goes on, Week view one week a gesture. `e2e/calwheel.spec.ts` drives both, in Midnight and Sage at two window sizes: a notch each way, quick notches, a flick and a held scroll, the rows staying as tall, the title, the dimmed days and the cells' items following, ctrl+wheel; a click on a day or an event of a rolled grid leaving it where it is; the arrows, their keys, Today and a sideways drag or trackpad swipe going to a month's own grid; and Week view, a narrow window, a reload and midnight from a rolled grid. Whatever sits beside the calendar moves its grid only through `showDate` in `components/calgrid.ts`.
