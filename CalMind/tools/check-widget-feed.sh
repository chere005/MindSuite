#!/bin/sh
# Does the PHONE widget decode what the phone actually writes?
#
# The same seam as tools/check-watch-feed.sh, one device over, and it has
# already produced two bugs on its own: nothing wrote the cache at all, and
# the day list ignored the calendar's tri-state. Both were invisible to every
# test on either side, because each side was correct about its own idea of the
# shape and nothing ran them against each other.
#
# core's watchFeed() writes the JSON that WatchBridge caches in the App Group;
# HomeWidget.swift's Codable structs read it. This generates the first with
# the real function — from a store whose folders carry real "Manage reminders"
# modes — and decodes it with the real structs lifted out of the widget.
#
#   sh tools/check-widget-feed.sh
set -e
cd "$(dirname "$0")/.."

TMP=$(mktemp -d "${TMPDIR:-/tmp}/widgetfeed.XXXXXX")
trap 'rm -rf "$TMP"' EXIT

cat > "$TMP/feed.mjs" <<'JS'
import { watchFeed } from '__CORE__';
import { prefsPut } from '__MANAGE__';
const f = (id, name, ord) => ({ id, type: 'folder', updated: 1, payload: { name, color: '#123456', ord, app: 'reminders' } });
const s = (id, folderId) => ({ id, type: 'section', updated: 1, payload: { name: id, folderId, ord: 'a' } });
const r = (id, due, time, folderId) => ({ id, type: 'reminder', updated: 1,
  payload: { text: id, due, time, done: false, repeat: null, folderId, sectionId: 's1', indent: 0, ord: id } });
const TODAY = '2026-08-09';
const recs = [
  f('f1', 'Shown', 'a'), s('s1', 'f1'),
  f('f2', 'Hidden', 'b'), s('s2', 'f2'),
  f('f3', 'Rides', 'c'), s('s3', 'f3'),
  { id: 'c1', type: 'calendar', updated: 1, payload: { name: 'Personal', color: '#60a5fa', ord: 'a' } },
  { id: 'e1', type: 'event', updated: 1, payload: { text: 'dentist', date: TODAY, time: '10:00', repeat: null, calendarId: 'c1', ord: 'a' } },
  r('shown', TODAY, '09:00', 'f1'),
  r('hidden', TODAY, null, 'f2'),      // its folder is 'none' — must NOT travel
  r('rider', null, null, 'f3'),        // undated, folder is 'all' — rides today
  r('late', '2026-08-01', null, 'f1'), // overdue — the calendar puts it on today
  // A LATER day, so the second-day assertions actually execute. Without one
  // the fixture had a single day, dropFirst().first was nil, and every check
  // about a non-today heading was skipped — it passed with the comma put
  // back, which is the bug it exists to catch.
  r('later', '2026-08-12', '14:00', 'f1'),
  // A day whose ONLY line is an event, so the calendar picker can empty it.
  // Every other day here carries a reminder, and a reminder survives every
  // selection — so without this day the "an emptied day disappears" rule
  // below could not fail, whatever the code did.
  { id: 'e2', type: 'event', updated: 1, payload: { text: 'solo', date: '2026-08-11', time: '11:00', repeat: null, calendarId: 'c1', ord: 'a' } },
  prefsPut([], 'calendar', { folderModes: { f1: 'dated', f2: 'none', f3: 'all' } }),
];
// The partner's store. Their calendar's colour is deliberately NOT '#60a5fa',
// which is the fallback an unresolved calendarId gets — with the same colour
// on both sides a shared event would look right while the colour map was
// missing it entirely.
const shared = [
  { id: 'p1', type: 'calendar', updated: 1, payload: { name: 'Personal', color: '#ff00aa', ord: 'a' } },
  // On TODAY on purpose: today already has reminders that outlive any calendar
  // selection, so adding this event changes no day's existence and the
  // emptied-day arithmetic further down still holds.
  { id: 'pe1', type: 'event', updated: 1, payload: { text: 'their thing', date: TODAY, time: '08:00', repeat: null, calendarId: 'p1', ord: 'a' } },
  // A partner REMINDER has to exist in the fixture or the assertion that they
  // stay off the widget cannot fail — an absence check against a store that
  // never held the thing is the "check that cannot fail" this repo keeps
  // catching. Proven: folding shared reminders into widgetDays makes it red.
  { id: 'theirrem', type: 'reminder', updated: 1,
    payload: { text: 'theirs', due: TODAY, time: null, done: false, repeat: null, folderId: 'pf1', sectionId: 'ps1', indent: 0, ord: 'a' } },
];
process.stdout.write(JSON.stringify(watchFeed(recs, TODAY, { recs: shared, partner: 'sam' })));
JS
# packages/core/src/watch.ts and manage.ts are one-line stubs of @mind/core;
# the temp dir has no node_modules to resolve that name from, so import the
# package's own files, which re-export the canon code the app ships (one copy
# of each, shared by both imports). sed writes a new file rather than `-i`,
# whose argument differs between BSD (macOS) and GNU (Linux) sed.
MIND_CORE=$(cd ../packages/mind-core && pwd)
sed -e "s#__CORE__#$MIND_CORE/src/watch.ts#" -e "s#__MANAGE__#$MIND_CORE/src/manage.ts#" "$TMP/feed.mjs" > "$TMP/feed.mjs.new"
mv "$TMP/feed.mjs.new" "$TMP/feed.mjs"
npx tsx "$TMP/feed.mjs" > "$TMP/feed.json"
[ -s "$TMP/feed.json" ] || { echo "the feed fixture came out empty" >&2; exit 1; }

python3 - "$TMP/decode.swift" "$TMP/feed.json" <<'PY'
import sys
src = open('apps/app/targets/appwidget/HomeWidget.swift').read()

def grab(name):
    i = src.index('struct %s' % name)
    depth, k = 0, src.index('{', i)
    while True:
        if src[k] == '{': depth += 1
        elif src[k] == '}':
            depth -= 1
            if depth == 0: break
        k += 1
    return src[i:k+1]

types = '\n'.join(grab(n) for n in ['WRow', 'WEvent', 'WFolder', 'WCalendar', 'WDay', 'WLine', 'Feed'])
# Identifiable needs SwiftUI/Foundation's protocol; the structs only use it
# for ForEach, so it is dropped for this compile.
types = types.replace(', Identifiable, Hashable', '').replace(', Identifiable', '')

# The widget's OWN logic: what it draws once core's days are in hand — the
# folder filter, the optimistic tick removal, the day headings, and the cap.
# It is static and pure for exactly this reason; as a method reaching into
# UserDefaults and a WidgetKit configuration it could only run inside a
# rendered widget on a phone.
def grab_func(name):
    i = src.index('static func %s(' % name)
    depth, k = 0, src.index('{', i)
    while True:
        if src[k] == '{': depth += 1
        elif src[k] == '}':
            depth -= 1
            if depth == 0: break
        k += 1
    return src[i:k+1].replace('static func', 'func')

def grab_top(name):
    """A free function at file scope — TickIntent's queue rule lives there so
    something can run it, and grab_func/grab_priv both assume a member."""
    i = src.index('\nfunc %s(' % name) + 1
    depth, k = 0, src.index('{', i)
    while True:
        if src[k] == '{': depth += 1
        elif src[k] == '}':
            depth -= 1
            if depth == 0: break
        k += 1
    return src[i:k+1]

def grab_priv(name):
    i = src.index('private func %s(' % name)
    depth, k = 0, src.index('{', i)
    while True:
        if src[k] == '{': depth += 1
        elif src[k] == '}':
            depth -= 1
            if depth == 0: break
        k += 1
    return src[i:k+1].replace('private func', 'func')

# Colour is SwiftUI; the check is about grouping and filtering, so Line's
# colour becomes a plain string and hexColor is stubbed to pass it through.
# TICK_GRACE is a top-level `let`, not a func, so the grabbers cannot reach
# it — taken by line, the way check-watch-format.sh takes LATE_HOUR. Reading
# it rather than re-typing the 2 is the point: the check and the widget cannot
# disagree about how long the grace is.
_src_all = open('apps/app/targets/appwidget/HomeWidget.swift').read()
_grace = next(l for l in _src_all.splitlines() if l.startswith('let TICK_GRACE'))
widget_logic = (_grace + '\n' + grab_func('carriedOver') + '\n' + grab_func('rolled') + '\n' + grab_func('drawnDays') + '\n' + grab_func('packed') + '\n' + grab_top('toggledTicks') + '\n' + grab_func('drawnHeight') + '\n' + grab_priv('dayHeading') + '\n' + grab_priv('clock12'))

# The union rule lives one file over, in the BRIDGE (the reader of what the
# widgets write) — grabbed the same way, run against the same generated file,
# because writer and reader disagreeing about the sets dict is exactly the
# cross-process seam this checker exists for.
_bridge_src = open('apps/app/modules/watch-bridge/ios/WatchBridgeModule.swift').read()
_i = _bridge_src.index('func unionWidgetSelections(')
_depth, _k = 0, _bridge_src.index('{', _i)
while True:
    if _bridge_src[_k] == '{': _depth += 1
    elif _bridge_src[_k] == '}':
        _depth -= 1
        if _depth == 0: break
    _k += 1
widget_logic += '\n' + _bridge_src[_i:_k+1]
# The complication budget gate, from the same file the same way.
_i = _bridge_src.index('func shouldTransferComplication(')
_depth, _k = 0, _bridge_src.index('{', _i)
while True:
    if _bridge_src[_k] == '{': _depth += 1
    elif _bridge_src[_k] == '}':
        _depth -= 1
        if _depth == 0: break
    _k += 1
widget_logic += '\n' + _bridge_src[_i:_k+1]
# The header is not part of packed() — it is subtracted in the view — so the
# only way to keep it charged is to read the view. The owner's card sliced its own
# "Calendar" title through the middle because the day list was handed the FULL
# card height; if that subtraction ever goes away again, this says so.
src_view = open('apps/app/targets/appwidget/HomeWidget.swift').read()
if 'geo.size.height - Self.HEADER_H' not in src_view:
    print("the day list is not being given the card height MINUS the header — the title will be sliced")
    raise SystemExit(1)
if 'GeometryReader' not in src_view:
    print("the card no longer measures itself; a per-family budget cannot be right on every device")
    raise SystemExit(1)

# Do the four cost constants still match what the view actually DRAWS?
#
# Without this the sweep below is self-referential: it packs with 20/20/12 and
# proves 20/20/12 never overflows, which stays green while the widget's own
# SEPARATOR_H drifts to 0 and the real card overflows again. Proven by setting
# it to 0 and watching this file stay green — so the numbers are re-derived
# here from the view's literals instead.
#
# The line heights are the view's own fixed frames, so each must be applied
# where the text is drawn, not only declared.
import re as _re
def _const(name):
    m = _re.search(r'static let %s: Double = ([0-9.]+)' % name, src_view)
    if not m:
        print("HomeWidget has no %s — the card's costs are no longer stated" % name); raise SystemExit(1)
    return float(m.group(1))

def _num(pat, what):
    m = _re.search(pat, src_view)
    if not m:
        print("could not read %s out of HomeWidget — the checker and the view have parted company" % what)
        raise SystemExit(1)
    return float(m.group(1))

# the divider drawn between two days
sep_rule = _num(r'Rectangle\(\)\.fill\(Color\.white\.opacity\(0\.16\)\)\.frame\(height: ([0-9.]+)\)', 'the day divider height')
sep_pad  = _num(r'opacity\(0\.16\)\)\.frame\(height: [0-9.]+\)\.padding\(\.vertical, ([0-9.]+)\)', 'the day divider padding')
# the heading's own rule and gaps
head_top = _num(r'\.frame\(height: 1\)\.padding\(\.top, ([0-9.]+)\)', 'the heading rule top padding')
head_bot = _num(r'\.frame\(height: 1\)\.padding\(\.top, [0-9.]+\)\.padding\(\.bottom, ([0-9.]+)\)', 'the heading rule bottom padding')
row_pad  = _num(r'\.padding\(\.bottom, ([0-9.]+)\)\n    \}\n\}', 'the row bottom padding')
head_pad = _num(r'\.padding\(\.bottom, ([0-9.]+)\)\n\n            if entry\.days\.isEmpty', 'the header bottom padding')

for _line, _count in [('LINE', 1), ('HEADING_LINE', 1), ('HEADER_LINE', 1)]:
    if src_view.count('.frame(height: Self.%s)' % _line) != _count:
        print("%s is not the height its text is drawn at — the card's sums no longer describe it" % _line); raise SystemExit(1)
row_line, head_line, header_line = _const('LINE'), _const('HEADING_LINE'), _const('HEADER_LINE')

for name, want, how in [
    ('SEPARATOR_H', sep_rule + 2 * sep_pad,      '%gpt rule + 2 x %gpt' % (sep_rule, sep_pad)),
    ('HEADING_H',   head_line + 1 + head_top + head_bot, '%gpt line + 1pt rule + %g + %g' % (head_line, head_top, head_bot)),
    ('ROW_H',       row_line + row_pad,          '%gpt line + %gpt' % (row_line, row_pad)),
    ('HEADER_H',    header_line + head_pad,      '%gpt line + %gpt' % (header_line, head_pad)),
    ('ROW_TRAILING', row_pad,                    'the row bottom padding, %gpt' % row_pad),
]:
    got = _const(name)
    if abs(got - want) > 0.001:
        print("%s is %g but the view draws %g (%s) — the card will mis-fit by that much per item" % (name, got, want, how))
        raise SystemExit(1)

# The sweep uses the view's OWN numbers, so a drifted constant reaches it.
ROW_H, HEADING_H, SEPARATOR_H = _const('ROW_H'), _const('HEADING_H'), _const('SEPARATOR_H')
TRAILING = _const('ROW_TRAILING')

widget_logic = widget_logic.replace('Provider.drawnDays', 'drawnDays')
types += '''
struct Line { let id: String; let text: String; let time: String?; let isReminder: Bool; let overdue: Bool; let color: String?; var pending: Bool = false }
struct DaySection { let heading: String; let isToday: Bool; let lines: [Line] }
func hexColor(_ hex: String) -> String { hex }
let LABEL: String? = nil
let REMINDER: String? = nil
''' + widget_logic + ('\nlet ROW: Double = %g\nlet HEAD: Double = %g\nlet SEP: Double = %g\nlet TRAIL: Double = %g\n' % (ROW_H, HEADING_H, SEPARATOR_H, TRAILING))

open(sys.argv[1], 'w').write('''
import Foundation
%s
let data = try Data(contentsOf: URL(fileURLWithPath: "%s"))
let feed = try JSONDecoder().decode(Feed.self, from: data)

var bad = 0
func check(_ ok: Bool, _ what: String) { if !ok { print("  x " + what); bad += 1 } }

let days = feed.days ?? []
check(!days.isEmpty, "the widget must be given days at all")

let today = "2026-08-09"
let todayLines = days.first(where: { $0.date == today })?.lines ?? []
let ids = todayLines.map { $0.id }

// the owner's rule, end to end: the widget shows what the CALENDAR shows.
check(ids.contains("shown"), "a 'dated' folder's dated reminder shows — got \\(ids)")
check(ids.contains("rider"), "an 'all' folder's undated reminder rides on today — got \\(ids)")
check(ids.contains("late"),  "an overdue reminder is gathered onto today — got \\(ids)")
check(ids.contains("e1"),    "the day's event shows beside its reminders — got \\(ids)")
check(!ids.contains("hidden"), "a folder set to 'none' must NOT reach the widget — got \\(ids)")

// …and nowhere else in the window either.
let everywhere = days.flatMap { $0.lines.map { $0.id } }
check(!everywhere.contains("hidden"), "'none' must not appear on any day — got \\(everywhere)")

// The shape the view actually reads off each line.
// Unconditional. An `if let` that finds nothing does not run, and a check
// that did not run reads exactly like one that passed — the same trap that
// let the middle-dot rule go unverified until a second day was added to this
// fixture. The contains() checks above would catch a missing row, but only
// while they exist; these no longer depend on that.
let ev = todayLines.first(where: { $0.id == "e1" })
check(ev != nil, "the event must be on today for the checks below to mean anything")
check(ev?.isReminder == false, "an event is not a reminder")
check(ev?.color != nil, "an event carries its calendar colour")
check(ev?.time == "10:00", "an event keeps its time")
check(ev?.calendarId == "c1", "an event names its calendar, so the picker can filter it")

let late = todayLines.first(where: { $0.id == "late" })
check(late != nil, "the overdue reminder must be on today for the checks below to mean anything")
check(late?.overdue == true, "the overdue line is flagged overdue")
check(late?.color == "#123456", "a reminder carries its folder's colour (2ade327) — got \(String(describing: late?.color))")
check(late?.calendarId == nil, "a reminder names no calendar — its visibility is the tri-state's")
// The folder filter resolves through items, so every drawn reminder must be
// findable there — otherwise selecting a folder silently empties the widget.
let itemIds = Set(feed.items.map { $0.id })
for l in todayLines where l.isReminder {
    check(itemIds.contains(l.id), "reminder '\\(l.id)' is in items, so the folder picker can place it")
}

// The widget's own layer, both branches of every rule it applies.
let all = drawnDays(feed: feed, ticked: [], wanted: [], today: today)
check(!all.isEmpty, "with no folder selection the widget draws something — an empty picker must not mean an empty widget")
let firstHeading = all.first?.heading ?? ""
// the owner's reference: "TODAY · AUG 10", and a middle dot on every other day.
check(firstHeading.hasPrefix("TODAY · "), "today's heading keeps its DATE — got '\(firstHeading)'")
check(all.first?.isToday == true, "the first day knows it is today, so the view can colour it green")
check(!firstHeading.contains(","), "the separator is a middle dot, not a comma — got '\(firstHeading)'")
// Unconditional: an `if let` that finds nothing is a check that did not run,
// and reads exactly like one that passed.
check(all.count >= 2, "the fixture must produce a SECOND day, or the checks below never execute")
let later = all.dropFirst().first
check(later?.heading.contains(" · ") == true, "a later day uses the middle dot — got '\(later?.heading ?? "nil")'")
check(later?.heading.contains(",") == false, "…and no comma — got '\(later?.heading ?? "nil")'")
check(later?.isToday == false, "a later day is not today")
// 12-hour, the reference's style: the suffix always shown. NOT the watch's
// compact rule, which drops it below 8pm because a wrist has no room.
check(clock12("15:30") == "3:30pm", "3:30pm — got \(clock12("15:30"))")
check(clock12("14:00") == "2pm", "2pm — got \(clock12("14:00"))")
check(clock12("09:05") == "9:05am", "9:05am — got \(clock12("09:05"))")
check(clock12("00:00") == "12am", "midnight is 12am — got \(clock12("00:00"))")
check(clock12("12:00") == "12pm", "noon is 12pm — got \(clock12("12:00"))")

// THE LEAVE RULE (the owner, 2026-08-19): an event goes at its resolved end — the
// end, or an hour past a bare start — decided in core (eventLeave) and only
// COMPARED here, against a clock that is passed in, which is the only reason
// this is checkable at all. e1 starts at 10:00 with no end, so core says it
// leaves at 11:00.
check(ev?.end == "11:00", "core resolved the bare 10:00 start to an 11:00 leave — got \(String(describing: ev?.end))")
let at1059 = drawnDays(feed: feed, ticked: [], wanted: [], today: today, nowHM: "10:59")
check(at1059.first?.lines.contains { $0.id == "e1" } == true, "at 10:59 the event is still on the card")
let at1100 = drawnDays(feed: feed, ticked: [], wanted: [], today: today, nowHM: "11:00")
check(at1100.first?.lines.contains { $0.id == "e1" } == false, "at 11:00, gone — the leave is <=, not <")
check(at1100.first?.lines.contains { $0.id == "late" } == true, "a reminder never expires")
check(at1100.flatMap { $0.lines }.contains { $0.id == "e2" }, "another DAY's event is untouched by today's clock")
check(all.first?.lines.contains { $0.id == "e1" } == true, "a caller with no clock expires nothing — the old call shape is unchanged")
// A STALE feed after midnight still holds yesterday (the owner, 2026-08-20):
// judged from the day after the fixture, yesterday's EVENT is over — but its
// reminder is overdue, not done, and a reminder never expires.
let nextDay = drawnDays(feed: feed, ticked: [], wanted: [], today: "2026-08-10", nowHM: "08:00")
let nextIds = nextDay.flatMap { $0.lines }.map { $0.id }
check(!nextIds.contains("e1"), "yesterday's EVENT is over however the stale cache remembers it")
check(nextIds.contains("late"), "…but yesterday's reminder stays — overdue, not done")
check(nextIds.contains("e2"), "…and a coming day's event is untouched")
// CARRY-OVER on that stale feed (mind-core day.ts): yesterday's reminders are
// not left under yesterday's heading — they are on TODAY, the dated ones
// overdue, the rider not, each exactly once, and yesterday has no section.
let staleToday = nextDay.first
check(staleToday?.isToday == true, "the stale feed's first section is TODAY — got '\(staleToday?.heading ?? "nil")'")
check(staleToday?.heading.hasPrefix("TODAY · AUG 10") == true, "…headed with the new date — got '\(staleToday?.heading ?? "nil")'")
let staleFlags = Dictionary(uniqueKeysWithValues: (staleToday?.lines ?? []).map { ($0.id, $0.overdue) })
check(staleFlags["shown"] == true, "yesterday's own reminder is carried onto today, overdue — got \(staleFlags)")
check(staleFlags["late"] == true, "an older late reminder is on today, overdue — got \(staleFlags)")
check(staleFlags["rider"] == false, "the rider rides on today, never overdue — got \(staleFlags)")
check(nextIds.filter { $0 == "late" }.count == 1 && nextIds.filter { $0 == "shown" }.count == 1, "each carried reminder is drawn once — got \(nextIds)")
check(!nextDay.contains { $0.heading.hasPrefix("SUN · AUG 9") }, "no section is left for yesterday")
check(nextDay.dropFirst().first?.lines.contains { $0.id == "e2" } == true, "the coming day follows today")
// A feed from before `due` existed: a past day's reminder still moves to
// today (never hidden) and keeps its own flag.
let oldCache = Feed(items: feed.items, events: feed.events, folders: feed.folders, calendars: feed.calendars, days: [
    WDay(date: "2026-08-09", lines: [WLine(id: "old", text: "from an old cache", time: nil, isReminder: true, overdue: false, color: nil, calendarId: nil, end: nil)]),
], clock24: nil)
let oldDrawn = drawnDays(feed: oldCache, ticked: [], wanted: [], today: "2026-08-10")
check(oldDrawn.first?.isToday == true && oldDrawn.first?.lines.map { $0.id } == ["old"], "an old cache's reminder is on today, not hidden — got \(oldDrawn.map { $0.heading })")
// Two days stale, a daily repeat on both past days and on today: one row, overdue.
let twoStale = Feed(items: feed.items, events: feed.events, folders: feed.folders, calendars: feed.calendars, days: [
    WDay(date: "2026-08-08", lines: [WLine(id: "daily", text: "d", time: "07:00", isReminder: true, overdue: false, color: nil, calendarId: nil, end: nil, due: "2026-08-08")]),
    WDay(date: "2026-08-09", lines: [WLine(id: "daily", text: "d", time: "07:00", isReminder: true, overdue: false, color: nil, calendarId: nil, end: nil, due: "2026-08-08")]),
    WDay(date: "2026-08-10", lines: [WLine(id: "daily", text: "d", time: "07:00", isReminder: true, overdue: false, color: nil, calendarId: nil, end: nil, due: "2026-08-08"),
                                     WLine(id: "mine", text: "m", time: nil, isReminder: true, overdue: false, color: nil, calendarId: nil, end: nil, due: "2026-08-10")]),
], clock24: nil)
let twoDrawn = drawnDays(feed: twoStale, ticked: [], wanted: [], today: "2026-08-10")
check(twoDrawn.count == 1, "two stale days fold into today — got \(twoDrawn.map { $0.heading })")
check(twoDrawn.first?.lines.map { $0.id } == ["mine", "daily"], "one row per reminder, untimed first — got \(twoDrawn.first?.lines.map { $0.id } ?? [])")
check(twoDrawn.first?.lines.first { $0.id == "daily" }?.overdue == true, "the repeat already on today is flagged overdue")
check(twoDrawn.first?.lines.first { $0.id == "mine" }?.overdue == false, "today's own reminder is not")

// A queued tick STAYS, drawn done, until the app drains it. This asserted the
// opposite until 2026-08-11 — the row vanished the instant it was tapped, and
// with it any way to take the tap back. The owner asked for a mis-tap to be
// undoable "in all apps", and the widget was the only surface with no route at
// all. The window was "until the app next comes forward" until 2026-08-12,
// when the owner asked for the widget to match the other two — it is two seconds
// here now as well, measured from the tick, and the cases below are that
// rule. A row with no recorded time is treated as just-ticked.
let afterTick = drawnDays(feed: feed, ticked: ["shown"], wanted: [], today: today)
let afterIds = afterTick.flatMap { $0.lines.map { $0.id } }
check(afterIds.contains("shown"), "a queued row stays, so the tap can be taken back — got \(afterIds)")
check(afterTick.flatMap { $0.lines }.first { $0.id == "shown" }?.pending == true,
      "…and is drawn as done while it waits")

// THE TWO-SECOND GRACE, the widget's copy of it. A queued row is drawn while
// the grace is running and gone once it has passed — still queued for the app
// either way, so nothing is lost by the row leaving. `now` is passed rather
// than read from the clock, which is the only reason this is checkable at all.
let graceDay = [WDay(date: today, lines: [
    WLine(id: "fresh", text: "just ticked", time: nil, isReminder: true, overdue: false, color: nil, calendarId: nil, end: nil),
    WLine(id: "stale", text: "ticked a while ago", time: nil, isReminder: true, overdue: false, color: nil, calendarId: nil, end: nil),
])]
let graceFeed = Feed(items: [], events: nil, folders: nil, calendars: nil, days: graceDay, clock24: nil)
let T0 = 1_000_000.0
let duringGrace = drawnDays(feed: graceFeed, ticked: ["fresh", "stale"], wanted: [], today: today,
                            tickedAt: ["fresh": T0, "stale": T0 - 5], now: T0 + 1)
let duringIds = duringGrace.flatMap { $0.lines.map { $0.id } }
check(duringIds.contains("fresh"), "a tick one second old is still drawn, so it can be taken back — got \(duringIds)")
check(!duringIds.contains("stale"), "one five seconds old is gone — got \(duringIds)")

let afterGrace = drawnDays(feed: graceFeed, ticked: ["fresh"], wanted: [], today: today,
                           tickedAt: ["fresh": T0], now: T0 + TICK_GRACE)
check(!afterGrace.flatMap { $0.lines.map { $0.id } }.contains("fresh"),
      "at exactly two seconds it has gone, not at 2.001")

// A tick with no recorded time is one queued by an older build. It must draw,
// not vanish on upgrade.
let legacy = drawnDays(feed: graceFeed, ticked: ["fresh"], wanted: [], today: today,
                       tickedAt: [:], now: T0 + 9_999)
check(legacy.flatMap { $0.lines.map { $0.id } }.contains("fresh"),
      "a tick from before this rule existed still draws")

// The picker chooses CALENDARS, so it filters EVENTS. A reminder is never
// filtered here — whether it appears was already decided by the tri-state in
// Manage reminders, and filtering it twice on an axis nobody chose is how the
// widget came to disagree with the calendar it is named after.
let picked = drawnDays(feed: feed, ticked: [], wanted: ["c1"], today: today)
let pickedIds = picked.flatMap { $0.lines.map { $0.id } }
check(pickedIds.contains("e1"), "the picked calendar's event stays — got \(pickedIds)")
check(pickedIds.contains("shown"), "a REMINDER survives a calendar selection — got \(pickedIds)")
check(pickedIds.contains("rider"), "…every reminder does, not just some — got \(pickedIds)")
check(!pickedIds.contains("pe1"), "a SHARED event on an unpicked calendar goes, like any other — got \(pickedIds)")

// the owner, 2026-08-10: "i don't see shared events in my widget". The picker had
// been offering his partner's calendars for a while, but the days were built
// from his records alone — so their events were never in the feed and picking
// their calendar showed nothing. Both halves are checked: that the event
// arrives at all, and that picking THEIR calendar is what selects it.
let theirs = todayLines.first(where: { $0.id == "pe1" })
check(theirs != nil, "a partner's shared event reaches the widget — got \(ids)")
check(theirs?.calendarId == "p1", "…naming THEIR calendar, so the picker can filter it")
check(theirs?.color == "#ff00aa", "…and wearing THEIR calendar's colour, not the fallback — got \(String(describing: theirs?.color))")
check(theirs?.isReminder == false, "a shared event is an event")

let pickedShared = drawnDays(feed: feed, ticked: [], wanted: ["p1"], today: today)
let sharedIds = pickedShared.flatMap { $0.lines.map { $0.id } }
check(sharedIds.contains("pe1"), "picking the SHARED calendar shows their event — got \(sharedIds)")
check(!sharedIds.contains("e1"), "…and drops mine, which was not picked — got \(sharedIds)")

// Their REMINDERS deliberately do not travel: a widget tick queues an id the
// app applies to MY store, so a partner's row would draw a box that does
// nothing. This is the assertion that will fail if that ever changes silently.
check(!everywhere.contains("theirrem"), "a partner's reminders stay off the widget — got \(everywhere)")

let other = drawnDays(feed: feed, ticked: [], wanted: ["nosuchcalendar"], today: today)
let otherIds = other.flatMap { $0.lines.map { $0.id } }
check(!otherIds.contains("e1"), "an event on an UNPICKED calendar goes — got \(otherIds)")
check(otherIds.contains("shown"), "…and the reminders still stay — got \(otherIds)")

// A day the filter empties must DISAPPEAR, not draw a bare heading with no
// rows under it. 'e2' is the only line on its day, and it is an event, so a
// calendar selection can strip that day to nothing — which is what makes the
// two checks after the precondition able to fail at all.
let soloDay = all.first(where: { $0.lines.contains(where: { $0.id == "e2" }) })
check(soloDay != nil, "the fixture must have a day whose only line is an event, or the rule below is untestable")
check(soloDay?.lines.count == 1, "…and only that one line — got \(soloDay?.lines.map { $0.id } ?? [])")
check(other.count == all.count - 1, "the emptied day is dropped, not drawn headless — \(all.count) days became \(other.count)")
check(other.allSatisfy { !$0.lines.isEmpty }, "no day is ever drawn with an empty line list")

// The picker's own list: mine first, then the partner's, theirs naming who
// shared it so the configuration sheet can say so.
let cals = feed.calendars ?? []
check(cals.count == 2, "the picker is offered my calendar AND the partner's — got \(cals.map { $0.name })")
check(cals.first?.sharedFrom == nil, "my own calendar names no sharer")
check(cals.last?.sharedFrom == "sam", "a partner's names them — got \(String(describing: cals.last?.sharedFrom))")

// How much of the card gets filled. The owner, 2026-08-10: "only show as many
// upcoming days as will fully fit on the size of the widget" — a later day is
// all-or-nothing, where it used to be truncated to the rows that were left.
// The first day is the deliberate exception; see packed() for why.
let big  = [DaySection(heading: "TODAY", isToday: true,  lines: (1...3).map { Line(id: "t\($0)", text: "t", time: nil, isReminder: true, overdue: false, color: nil) }),
            DaySection(heading: "TUE",   isToday: false, lines: (1...6).map { Line(id: "u\($0)", text: "u", time: nil, isReminder: true, overdue: false, color: nil) }),
            DaySection(heading: "WED",   isToday: false, lines: [Line(id: "w1", text: "w", time: nil, isReminder: true, overdue: false, color: nil)])]

// A QUEUED TICK KEEPS ITS ROW. The owner asked for the ability to uncheck a
// mis-tap in every app, and the widget was the one surface with no way back:
// drawnDays dropped the row the moment its id was queued, so there was
// nothing left to tap. It stays now, flagged pending, and the intent toggles
// the queue rather than only appending — see HomeWidget's TickIntent.
let tickedDay = [WDay(date: today, lines: [
    WLine(id: "keepme", text: "queued", time: nil, isReminder: true, overdue: false, color: nil, calendarId: nil, end: nil),
    WLine(id: "other",  text: "not queued", time: nil, isReminder: true, overdue: false, color: nil, calendarId: nil, end: nil),
])]
let withTick = drawnDays(feed: Feed(items: [], events: nil, folders: nil, calendars: nil, days: tickedDay, clock24: nil),
                         ticked: ["keepme"], wanted: [], today: today)
let keptIds = withTick.flatMap { $0.lines.map { $0.id } }
check(keptIds.contains("keepme"), "a queued tick keeps its row, or there is nothing left to untick — got \(keptIds)")
check(withTick.flatMap { $0.lines }.first { $0.id == "keepme" }?.pending == true,
      "…and it is marked pending, so it draws as done")
check(withTick.flatMap { $0.lines }.first { $0.id == "other" }?.pending == false,
      "…while an untouched row is not")

// The undo itself: a second tap takes the id back OUT of the queue, so the
// app never hears about it. Appending only — which is what this did until
// 2026-08-11 — makes the first tap final, and a widget has no timer with which
// to offer anything else.
check(toggledTicks([], "a") == ["a"], "a first tap queues it")
check(toggledTicks(["a"], "a") == [], "a second tap takes it back")
check(toggledTicks(["a", "b"], "a") == ["b"], "…and leaves the other queued ticks alone")
check(toggledTicks(["b"], "a") == ["b", "a"], "queuing a second row keeps the first")

// The widget-selection UNION (the owner, 2026-08-19: "union"). Two instances used
// to overwrite one key and the watch mirrored whichever rendered last — an
// extra widget could silently HIDE a calendar from the wrist. The union can
// only add; these pin its whole rule.
let NOW: Double = 1_000_000_000
func entry(_ cals: [String], age: Double) -> [String: Any] { ["cals": cals, "at": NOW - age] }
check(unionWidgetSelections(["systemMedium": entry(["b", "a"], age: 60),
                             "accessoryRectangular": entry(["c", "a"], age: 120)],
                            legacy: nil, now: NOW) == ["a", "b", "c"],
      "two fresh instances union, sorted — order is configuration, not dictionary noise")
check(unionWidgetSelections(["systemMedium": entry(["a"], age: 60),
                             "systemSmall": entry(["ghost"], age: 49 * 3600)],
                            legacy: nil, now: NOW) == ["a"],
      "an entry older than 48h is a deleted widget's ghost, not a voice")
check(unionWidgetSelections(["systemMedium": entry(["a", "b"], age: 60),
                             "systemSmall": entry([], age: 60)],
                            legacy: nil, now: NOW) == [],
      "one widget showing ALL means the union is all — the empty-selection rule, kept")
check(unionWidgetSelections([:], legacy: ["old"], now: NOW) == ["old"],
      "no fresh entries falls back to the legacy key, so an update mirrors yesterday, not nothing")
check(unionWidgetSelections([:], legacy: nil, now: NOW) == [],
      "nothing anywhere reads as all calendars, the rule an empty selection has always meant")

// The watch face's ~50 complication transfers a day (2026-12-18): spent only while a CalMind complication is on the face,
// only while some are left, and never while the watch app is open (the live message already reloaded the face).
check(shouldTransferComplication(enabled: true, remaining: 50, reachable: false), "a face to wake, budget left, app closed: transfer")
check(!shouldTransferComplication(enabled: false, remaining: 50, reachable: false), "no CalMind complication on the face: none spent")
check(!shouldTransferComplication(enabled: true, remaining: 0, reachable: false), "the day's budget spent: the context waits for the app")
check(!shouldTransferComplication(enabled: true, remaining: 50, reachable: true), "the watch app open: the live message did it")

// The card's real costs, in points, as HomeWidget.swift measures them:
// a row is 20 (12pt text = 15pt line + 5 padding), a heading 20 (10pt bold =
// 12pt line + 1 rule + 2 + 5), the divider between days 12 (2 + 5 + 5).

// 150pt of room: TODAY costs 20 + 3x20 = 80. TUE would need 12 + 20 + 6x20 =
// 152 more and must be dropped WHOLE rather than showing 1 of its 6.
let fit = packed(days: big, available: 150, rowH: ROW, headingH: HEAD, sepH: SEP, trailing: TRAIL)
check(fit.count == 1, "a later day that cannot fit ENTIRELY is not drawn at all — got \(fit.map { $0.heading })")
check(fit.first?.lines.count == 3, "…and the day that did fit keeps every row — got \(fit.first?.lines.count ?? -1)")
// Not skipped-and-continued: WED would fit in what TUE left, and drawing it
// would tell the owner nothing is happening on Tuesday.
check(!fit.contains { $0.heading == "WED" }, "it stops at the first day that does not fit, rather than hopping over it")

// Given room, the same days all draw — otherwise the check above would pass
// on a packer that simply drew one day forever.
let roomy = packed(days: big, available: 400, rowH: ROW, headingH: HEAD, sepH: SEP, trailing: TRAIL)
check(roomy.count == 3, "with room, every day is drawn — got \(roomy.count)")
check(roomy.map { $0.lines.count } == [3, 6, 1], "…each in full — got \(roomy.map { $0.lines.count })")

// The exception, stated as a test: a first day too big for the card still
// draws what fits. Whole-days-only here would mean a busy today shows nothing.
let flood = [DaySection(heading: "TODAY", isToday: true, lines: (1...30).map { Line(id: "f\($0)", text: "f", time: nil, isReminder: true, overdue: false, color: nil) })]
let partial = packed(days: flood, available: 150, rowH: ROW, headingH: HEAD, sepH: SEP, trailing: TRAIL)
check(partial.count == 1, "an overflowing FIRST day is still drawn")
check(partial.first!.lines.count > 0 && partial.first!.lines.count < 30,
      "…filling the card, not emptying it and not overflowing it — got \(partial.first!.lines.count)")

// THE INVARIANT THE OWNER ACTUALLY REPORTED, twice: it must never draw more than
// the space it was handed. Swept across every height a real card can be —
// and every day count — because the overflow only showed up once enough day
// groups were on screen for their uncharged dividers to add up.
var worst = 0.0
for h in stride(from: 40.0, through: 420.0, by: 2.0) {
    for n in 1...8 {
        let days = (0..<n).map { d in
            DaySection(heading: "D\(d)", isToday: d == 0,
                       lines: (0..<((d & 3) + 1)).map { Line(id: "d\(d)-\($0)", text: "x", time: nil, isReminder: true, overdue: false, color: nil) })
        }
        let out = packed(days: days, available: h, rowH: ROW, headingH: HEAD, sepH: SEP, trailing: TRAIL)
        // Two different questions, two different heights: how far the INK
        // reaches (trailing margin forgiven) is what must not overflow, but
        // what the packer has SPENT includes every row's margin.
        let drawn = drawnHeight(out, rowH: ROW, headingH: HEAD, sepH: SEP, trailing: TRAIL)
        let full  = drawnHeight(out, rowH: ROW, headingH: HEAD, sepH: SEP, trailing: 0)
        worst = max(worst, drawn - h)
        if drawn > h {
            check(false, "overflows a \(h)pt card by \(drawn - h)pt with \(n) days — the bug the owner saw")
            break
        }
        // …and it must not be timid either: whatever was dropped has to be
        // something that genuinely did not fit. Otherwise "never overflow" is
        // satisfied by a packer that draws nothing at all. Free space left
        // over is FINE and expected — a later day is all-or-nothing, so a big
        // day can be refused while several rows' worth of room remains.
        if out.count < days.count {
            let next = days[out.count]
            let sep = out.isEmpty ? 0.0 : SEP
            // A first day takes what fits, so it is only absent if even one
            // row could not; a later day needs room for every row it has.
            let need = sep + HEAD + (out.isEmpty ? ROW : Double(next.lines.count) * ROW) - TRAIL
            if full + need <= h {
                check(false, "dropped \(next.heading) though \(h - full)pt was free and it needs \(need)pt")
            }
        }
    }
}
check(worst <= 0, "worst overflow across the sweep was \(worst)pt")

print(bad == 0
      ? "widget feed: the phone's JSON and the widget's decoder agree"
      : "widget feed: \\(bad) MISMATCHES")
exit(bad == 0 ? 0 : 1)
''' % (types, sys.argv[2]))
PY

swift "$TMP/decode.swift"

# ---------------------------------------------------------------------------
# THE WIDGET WITHOUT ITS APP. After midnight the widget draws a feed built for
# an earlier day. Two paths, both run here against core over the carry-over
# vectors and 150 fuzzed accounts (packages/mind-core/test/widget-fuzz.ts):
#   · the ROLL: a feed carries `roll`, core's own tomorrow; at T+1 the widget
#     draws [roll] + the feed's later days, and at T+2 carry-over moves what is
#     left — both must equal core's widgetDays for that day;
#   · a feed with NO roll (an older phone build), a day stale: carriedOver must
#     equal core's widgetDays for T..T+12, ORDER INCLUDED. Past dates are never
#     compared, so this holds under the copy rule and the move rule alike.
#   · the ROLL ALONE: the same feed with tomorrow taken out of its days, so only `roll` can bring tomorrow's own
#     events and reminders; at T+1 the widget must still draw core's day (carriedOver over the rest cannot).
# Plus the source table (pickSource), the leave moments (every one of them) and midnight on DST days.
cat > "$TMP/stale.mjs" <<'JS'
import { addDays } from '__MC__/src/day.ts';
import { sharedForWatch, watchFeed, widgetDays } from '__MC__/src/watch.ts';
import { carrySpec, caseRecs } from '__MC__/test/carryover-vectors.ts';
import { widgetStore } from '__MC__/test/widget-fuzz.ts';
const sig = (days, from, to) => days.filter((d) => d.date >= from && d.date <= to)
  .map((d) => d.date + '=' + d.lines.map((l) => l.id + (l.isReminder ? 'R' : 'E') + (l.overdue ? '!' : '')).join(',')).join('|');
const stores = carrySpec().cases.map((c) => ({ name: c.name, today: c.today, recs: caseRecs(c), shared: null }));
for (let i = 0; i < 150; i++) {
  const s = widgetStore(1000 + i);
  stores.push({ name: `fuzz ${i}`, today: s.today, recs: s.recs, shared: s.shared ? sharedForWatch(s.recs, s.shared.partner, s.shared.recs) : null });
}
const out = stores.map(({ name, today: T, recs, shared }) => {
  const core = (t) => widgetDays(recs, t, { sharedRecs: shared?.recs });
  const prev = watchFeed(recs, addDays(T, -1), shared);
  delete prev.roll;
  return {
    name, T, T1: addDays(T, 1), T2: addDays(T, 2), T12: addDays(T, 12), T13: addDays(T, 13),
    prev, cur: watchFeed(recs, T, shared),
    staleWant: sig(core(T), T, addDays(T, 12)),
    rollWant: sig(core(addDays(T, 1)), addDays(T, 1), addDays(T, 13)),
    roll2Want: sig(core(addDays(T, 2)), addDays(T, 2), addDays(T, 13)),
  };
});
process.stdout.write(JSON.stringify(out));
JS
sed -e "s#__MC__#$MIND_CORE#g" "$TMP/stale.mjs" > "$TMP/stale.mjs.new" && mv "$TMP/stale.mjs.new" "$TMP/stale.mjs"
npx tsx "$TMP/stale.mjs" > "$TMP/stale.json"
[ -s "$TMP/stale.json" ] || { echo "the stale-feed fixture came out empty" >&2; exit 1; }

python3 - "$TMP/stale.swift" "$TMP/stale.json" <<'PY'
import sys
src = open('apps/app/targets/appwidget/HomeWidget.swift').read()
def block(start):
    i = src.index(start)
    depth, k = 0, src.index('{', i)
    while True:
        if src[k] == '{': depth += 1
        elif src[k] == '}':
            depth -= 1
            if depth == 0: break
        k += 1
    return src[i:k+1]
types = '\n'.join(block('struct %s' % n) for n in ['WRow', 'WEvent', 'WFolder', 'WCalendar', 'WDay', 'WLine', 'Feed'])
types = types.replace(', Identifiable, Hashable', '').replace(', Identifiable', '')
logic = '\n'.join(block(s).replace('static func', 'func') for s in [
    'static func carriedOver(', 'static func rolled(', 'static func pickSource(', 'static func leaveMoments(',
    'static func nextMidnight('])
logic += '\n' + block('struct Stamp') + '\n' + block('enum Source')
open(sys.argv[1], 'w').write('''
import Foundation
%s
%s
struct Case: Codable { let name: String; let T: String; let T1: String; let T2: String; let T12: String; let T13: String
    let prev: Feed; let cur: Feed; let staleWant: String; let rollWant: String; let roll2Want: String }
func sig(_ days: [WDay], _ from: String, _ to: String) -> String {
    days.filter { $0.date >= from && $0.date <= to }
        .map { d in d.date + "=" + d.lines.map { $0.id + ($0.isReminder ? "R" : "E") + ($0.overdue ? "!" : "") }.joined(separator: ",") }
        .joined(separator: "|")
}
var bad = 0
func check(_ ok: Bool, _ why: @autoclosure () -> String) { if !ok { bad += 1; if bad <= 12 { print("widget feed: " + why()) } } }
let cases = try JSONDecoder().decode([Case].self, from: Data(contentsOf: URL(fileURLWithPath: "%s")))
var rolls = 0, rollOnly = 0
for c in cases {
    // No roll, a day stale: carriedOver alone, against core for the real today.
    let stale = sig(carriedOver(rolled(c.prev.days ?? [], roll: c.prev.roll, today: c.T), today: c.T), c.T, c.T12)
    check(c.prev.roll == nil, "\\(c.name): the no-roll fixture carries a roll")
    check(stale == c.staleWant, "\\(c.name): a day-stale feed draws \\(stale)\\n    core draws        \\(c.staleWant)")
    // The roll at midnight.
    check(c.cur.roll?.date == c.T1, "\\(c.name): roll is for \\(c.cur.roll?.date ?? "nil"), not \\(c.T1)")
    let r1 = sig(carriedOver(rolled(c.cur.days ?? [], roll: c.cur.roll, today: c.T1), today: c.T1), c.T1, c.T13)
    check(r1 == c.rollWant, "\\(c.name): at midnight the widget draws \\(r1)\\n    core draws          \\(c.rollWant)")
    if !(c.cur.roll?.lines.isEmpty ?? true) { rolls += 1 }
    // Two midnights with no new feed: the roll, then carry-over.
    let r2 = sig(carriedOver(rolled(c.cur.days ?? [], roll: c.cur.roll, today: c.T2), today: c.T2), c.T2, c.T13)
    check(r2 == c.roll2Want, "\\(c.name): two days on the widget draws \\(r2)\\n    core draws           \\(c.roll2Want)")
    // The roll alone: tomorrow's own lines exist only in `roll`. Without the roll, carriedOver over the remaining days
    // could not draw them, so a rolled() that ignores `roll` fails here even where the two rules agree.
    let bare = (c.cur.days ?? []).filter { $0.date != c.T1 }
    let r1Bare = sig(carriedOver(rolled(bare, roll: c.cur.roll, today: c.T1), today: c.T1), c.T1, c.T13)
    check(r1Bare == c.rollWant, "\\(c.name): with tomorrow only in its roll the widget draws \\(r1Bare)\\n    core draws        \\(c.rollWant)")
    if (c.cur.days ?? []).contains(where: { $0.date == c.T1 && $0.lines.contains { l in !l.isReminder } }) { rollOnly += 1 }
}
check(rolls > 20, "only \\(rolls) cases had anything on the rolled day — the roll checks prove too little")
check(rollOnly > 20, "only \\(rollOnly) cases had an event of tomorrow's own for the roll alone to bring — that check proves too little")

// The source table (HomeWidget.pickSource).
let H = 3600.0, now = 1_800_000_000.0
check(pickSource(app: nil, serverAt: nil) == nil, "nothing at all draws nothing")
check(pickSource(app: Stamp(at: now - H), serverAt: nil) == .app, "no pull: the push")
check(pickSource(app: nil, serverAt: now - H) == .server, "no push: the pull")
check(pickSource(app: Stamp(at: now - 2 * H), serverAt: now - H) == .server, "a pull begun after the app's last sync wins")
check(pickSource(app: Stamp(at: now - H), serverAt: now - 2 * H) == .app, "a sync after the pull wins")
check(pickSource(app: Stamp(at: now - H), serverAt: now - H) == .app, "a tie is the push")
check(pickSource(app: Stamp(at: now - H + 0.4), serverAt: now - H + 0.2) == .app, "fractions count: a sync that ended after the pull began wins within the same second")
check(pickSource(app: Stamp(at: nil), serverAt: now - 30 * 24 * H) == .server, "a push with no sync behind it loses to any pull")

// Every leave moment of today, not the first four.
let lines = (0..<7).map { i in WLine(id: "e\\(i)", text: "e", time: String(format: "%%02d:00", 13 + i), isReminder: false, overdue: false,
                                    color: nil, calendarId: nil, end: String(format: "%%02d:30", 13 + i)) }
let leaveFeed = Feed(items: [], events: nil, folders: nil, calendars: nil, days: [WDay(date: "2026-08-10", lines: lines)], clock24: nil)
var cal = Calendar(identifier: .gregorian)
cal.timeZone = TimeZone(identifier: "America/Chicago")!
let noon = cal.date(from: DateComponents(year: 2026, month: 8, day: 10, hour: 12))!
check(leaveMoments(feed: leaveFeed, today: "2026-08-10", now: noon, calendar: cal).count == 7, "every one of seven leave moments is an entry")
check(leaveMoments(feed: leaveFeed, today: "2026-08-11", now: noon, calendar: cal).isEmpty, "another day's ends are not today's")

// Midnight is a calendar day on, not 86 400 s: on DST days the new day's entry must land at 00:00 local.
for (zone, y, m, d) in [("America/Chicago", 2026, 11, 1), ("America/Chicago", 2026, 3, 8), ("Europe/London", 2026, 10, 25),
                        ("Europe/London", 2026, 3, 29), ("America/Chicago", 2026, 8, 10)] {
    var z = Calendar(identifier: .gregorian)
    z.timeZone = TimeZone(identifier: zone)!
    let afternoon = z.date(from: DateComponents(year: y, month: m, day: d, hour: 15))!
    let late = z.date(from: DateComponents(year: y, month: m, day: d, hour: 23, minute: 30))!
    for at in [afternoon, late] {
        let mid = nextMidnight(after: at, calendar: z)
        let c = z.dateComponents([.year, .month, .day, .hour, .minute, .second], from: mid)
        check(c.hour == 0 && c.minute == 0 && c.second == 0 && c.day != d && mid > at,
              "\\(zone) \\(y)-\\(m)-\\(d): the next midnight is \\(c.year!)-\\(c.month!)-\\(c.day!) \\(c.hour!):\\(c.minute!), not 00:00 of the next day")
    }
}

print(bad == 0 ? "widget feed: \\(cases.count) stale and rolled feeds draw what core draws; source table and leave moments hold"
               : "widget feed: \\(bad) MISMATCHES in the stale/roll checks")
exit(bad == 0 ? 0 : 1)
''' % (types, logic, sys.argv[2]))
PY
swift "$TMP/stale.swift"
