import WidgetKit
import SwiftUI
import AppIntents

/**
 The iPhone home-screen widget, drawn to match the Scriptable widget the owner had
 actually been living with — `tools/scriptable-widget.js`, REMOVED ENTIRELY on
 2026-08-12 on his word, so this native one is now the only home-screen
 widget and the references to it below are lineage rather than a file you can
 open. That widget's decisions are kept deliberately: near-black card, one heading per DAY rather than per kind, a
 square tick box for a reminder (a thing to DO) against a coloured dot for an
 event, the label one line, the time right-aligned in grey, a hairline under
 each date and a heavier rule between days.

 It is its own process. It draws one of two feeds, whichever is fresher
 (pickSource): the App Group cache WatchBridge writes on every store change —
 the same feed the watch and the complication read — or the feed it computes
 ITSELF from records it pulled from the server (WidgetFetch.swift), so it keeps
 up with changes made elsewhere while the app is suspended or force-quit.
 */
private let GROUP = "group.com.seancheren.calmind"
private let CACHE = "watchlist.json"
private let TICKS = "pendingTicks"
/// When each queued tick happened, so the row can leave after the grace the
/// phone and the watch both give. Keyed by row id, epoch seconds.
private let TICK_TIMES = "pendingTickTimes"
/// the owner's two seconds, the same number in every app.
let TICK_GRACE: Double = 2
/// The calendars THIS widget is configured for, written back so the phone can
/// read a WidgetKit configuration it otherwise has no access to. The watch's
/// first page mirrors it. See Provider.build for why the last render wins.
private let WIDGET_CALS = "widgetCalendars"
/// Every instance's selection, keyed by widget FAMILY, each entry stamped —
/// the union of the fresh ones is what the watch mirrors. The owner's word,
/// 2026-08-19 ("union"), after two differently-configured instances spent an
/// evening overwriting each other's idea of the selection and the watch
/// mirrored whichever rendered last. Family is the only identity WidgetKit
/// exposes, so two same-family instances still share one slot (documented
/// limitation, much narrower than every-instance-shares-one); a deleted
/// widget's entry ages out in the bridge's 48h window rather than haunting
/// the union forever.
private let WIDGET_CAL_SETS = "widgetCalSets"

// The Scriptable widget's palette, carried over rather than re-invented.
private let BG = Color(red: 0.067, green: 0.067, blue: 0.067)   // #111111
private let LABEL = Color(white: 0.933)                          // #eeeeee
private let META = Color(red: 0.541, green: 0.541, blue: 0.541)  // #8a8a8a
private let OVERDUE = Color(red: 1.0, green: 0.4, blue: 0.4)     // #ff6666
// The Scriptable widget's own colours. The tick box was Color.accentColor,
// which is the SYSTEM tint and had nothing to do with this app — the owner saw a
// blue box beside green dots, the exact inverse of the reference. A reminder
// is green here; an EVENT keeps its calendar's colour, which is why the dot
// reads from the line rather than from a constant.
private let REMINDER = Color(red: 0.204, green: 0.827, blue: 0.600)  // #34d399
private let HEADING = Color(white: 0.604)                            // #9a9a9a
private let RULE_TODAY = Color(red: 0.184, green: 0.373, blue: 0.302) // #2f5f4d
private let RULE_DAY = Color(white: 0.141)                           // #242424
private let DATE_LABEL = Color(white: 0.722)                         // #b8b8b8

struct WRow: Codable, Identifiable {
    let id: String
    let text: String
    let due: String?
    let time: String?
    let done: Bool
    let folderId: String?   // optional: a cache written before the picker existed
}

struct WEvent: Codable, Identifiable {
    let id: String
    let text: String
    let date: String
    let time: String?
    let color: String
}

struct WFolder: Codable, Identifiable, Hashable {
    let id: String
    let name: String
    let color: String
}

/// A calendar the picker offers. `sharedFrom` is the partner's name when the
/// calendar is theirs — the app badges it, the picker says it in words.
struct WCalendar: Codable, Identifiable, Hashable {
    let id: String
    let name: String
    let color: String
    let sharedFrom: String?
}

/// The day-grouped shape, decided in core (widgetDays) so the rules — the
/// day is the section, an undated reminder lands on today, no time leads —
/// live somewhere a test can reach. The widget still applies the FOLDER
/// filter and the pending ticks itself: both live in the App Group and
/// change without the phone pushing anything.
struct WDay: Codable {
    let date: String
    let lines: [WLine]
}

struct WLine: Codable, Identifiable {
    let id: String
    let text: String
    let time: String?
    let isReminder: Bool
    let overdue: Bool
    let color: String?
    /// Which calendar an EVENT belongs to, so the picker can filter it. Null
    /// for a reminder — a reminder has no calendar, and whether it appears at
    /// all is the tri-state's business, decided in the app.
    let calendarId: String?
    /// When the line LEAVES the card (the owner, 2026-08-19): the event's end, or
    /// an hour past a bare start — RESOLVED in core (eventLeave), so this
    /// side only compares. Nil for reminders, timeless events, and feeds
    /// from before the field existed — none of those expire.
    let end: String?
    /// A reminder's due date; nil for an undated one, an event, or a cache
    /// from before the field existed (carriedOver).
    var due: String? = nil
}

struct Feed: Codable {
    let items: [WRow]
    let events: [WEvent]?
    let folders: [WFolder]?
    /// Optional: a cache written before the picker offered calendars still
    /// decodes, it just has none to offer.
    let calendars: [WCalendar]?
    let days: [WDay]?
    /// The owner's Settings choice. Optional, so a cache written before the
    /// setting existed still decodes as the 12-hour it always was.
    let clock24: Bool?
    /// Tomorrow as core will draw it once it is today (rolled). Optional: an older phone build sends none.
    var roll: WDay? = nil
    /// The app's stamps on its push (src/watch.ts): edits not yet on the server, and `at`, when the app's view of the
    /// server was last current (the end of its last sync that landed, epoch seconds; absent before its first). pickSource
    /// weighs `at` against the widget's own pull. Absent from a feed the widget computed.
    var dirty: Bool? = nil
    var at: Double? = nil
}

/// What the widget knows. Three states, never collapsed into one: a widget
/// that draws 'Nothing due' when it actually failed to read the list is the
/// same bug that cost an evening on the watch — a failure rendered as a
/// normal, reassuring screen.
enum Load {
    case waiting            // CalMind has not written a cache yet
    case ok(Feed)
    case failed
}

/// What this render draws: the app's push or the widget's own pull, as pickSource decides. The server side is core run
/// for `today` in JavaScriptCore over the pulled records with the app's unsent edits laid over them
/// (WidgetCore.guarded); any failure there falls back to the app's push.
private func loadFeed(now: Date = Date()) -> Load {
    let app = loadAppFeed()
    let session = SharedSession.read()
    let srvAt = WidgetFetch.serverAt(session: session)
    var stamp: Provider.Stamp? = nil
    if case let .ok(f) = app { stamp = Provider.Stamp(at: f.at) }
    guard Provider.pickSource(app: stamp, serverAt: srvAt) == .server,
          let feed = WidgetCore.guarded(today: todayStr(now), owed: WidgetFetch.owed(session: session),
                                        now: now.timeIntervalSince1970) else { return app }
    return .ok(feed)
}

private func loadAppFeed() -> Load {
    guard let raw = UserDefaults(suiteName: GROUP)?.data(forKey: CACHE) else { return .waiting }
    // do/catch rather than try?, which was the last `try?` left in the three
    // native targets — and the two beside it both rejected it in writing.
    // WatchStore: "try? here was the same silence that hid WCSession 7006 for
    // a day." ComplicationWidget: "a silent decode failure here draws exactly
    // like a genuinely empty calendar."
    //
    // The state was never the problem here — .failed already draws "Can't
    // read the list", distinct from "Nothing due." — so this is the smaller
    // half: WHY it failed. Without it the widget can say it could not read
    // the list and leave nothing anywhere that says what was wrong with it,
    // which is a bad place to start from when the cache is on a device.
    do {
        return .ok(try JSONDecoder().decode(Feed.self, from: raw))
    } catch {
        NSLog("[HomeWidget] decode FAILED: %@", String(describing: error))
        return .failed
    }
}

private func todayStr(_ at: Date = Date()) -> String {
    let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.calendar = Calendar(identifier: .gregorian); f.dateFormat = "yyyy-MM-dd"
    return f.string(from: at)
}

/// "2026-08-12" -> "WED · AUG 12", today -> "TODAY · AUG 10".
///
/// The Scriptable widget's own longDate, uppercased. Three things it does
/// that this did not: today KEEPS its date, the separator is a middle dot
/// rather than a comma, and there is no TOMORROW case — the reference has
/// only the two forms and the owner asked to match it.
private func dayHeading(_ ymd: String, today: String) -> String {
    let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.calendar = Calendar(identifier: .gregorian); f.dateFormat = "yyyy-MM-dd"
    guard let d = f.date(from: ymd) else { return ymd.uppercased() }
    let md = DateFormatter(); md.dateFormat = "MMM d"
    let day = md.string(from: d).uppercased()
    if ymd == today { return "TODAY · " + day }
    let wd = DateFormatter(); wd.dateFormat = "EEE"
    return wd.string(from: d).uppercased() + " · " + day
}

/// The header's own date, top right: "Wed Aug 12".
///
/// The owner, 2026-08-12: the corner carried "Aug 12" and he asked for the weekday
/// with it. Written out with a pattern rather than SwiftUI's
/// `.dateTime.weekday().month().day()`, which punctuates it "Wed, Aug 12" —
/// he wrote it without the comma, and the day headings below use no comma
/// either (they use the middle dot). One less thing that reads as almost
/// right.
private func headerDate(_ d: Date) -> String {
    let f = DateFormatter(); f.dateFormat = "EEE MMM d"
    return f.string(from: d)
}

/// "15:30" -> "3:30pm", "14:00" -> "2pm".
///
/// The widget was drawing the feed's raw "HH:MM", so it read 24-hour while
/// every other surface spoke 12. This is the SCRIPTABLE reference's style —
/// the suffix always shown — deliberately NOT the watch's compact rule,
/// where am/pm is dropped below 8pm because a wrist has no room for it. A
/// home-screen widget does.
private func clock12(_ hhmm: String, clock24: Bool = false) -> String {
    let parts = hhmm.split(separator: ":")
    guard parts.count == 2, let h = Int(parts[0]), let m = Int(parts[1]) else { return hhmm }
    // 24-hour keeps its leading zero and its minutes: "09:00", never "9".
    if clock24 { return "\(String(format: "%02d", h)):\(String(format: "%02d", m))" }
    let suffix = h < 12 ? "am" : "pm"
    let h12 = h % 12 == 0 ? 12 : h % 12
    return m == 0 ? "\(h12)\(suffix)" : "\(h12):\(String(format: "%02d", m))\(suffix)"
}

private func hexColor(_ hex: String) -> Color {
    var s = hex.trimmingCharacters(in: CharacterSet(charactersIn: "#"))
    if s.count == 3 { s = s.map { "\($0)\($0)" }.joined() }
    guard let v = UInt64(s, radix: 16), s.count == 6 else { return META }
    return Color(red: Double((v >> 16) & 0xff) / 255, green: Double((v >> 8) & 0xff) / 255, blue: Double(v & 0xff) / 255)
}

// MARK: - Calendar selection

/// The CALENDARS the picker offers, read from the same cache. A widget cannot
/// ask the app at configuration time, so the feed carries them.
///
/// This offered reminder FOLDERS before, which is the wrong axis. In this app
/// a folder decides which reminders exist, and "which of those reach the
/// calendar" is already answered by the tri-state in Manage reminders — the
/// widget honours that through core's dayItems. What a widget instance still
/// gets to choose is which calendars' EVENTS it shows, which is exactly what
/// the app's own calendar picker chooses. The owner's ask.
struct CalendarOption: AppEntity, Identifiable, Hashable {
    let id: String
    let name: String
    /// The partner's name when this calendar is theirs, nil when it is mine.
    let sharedFrom: String?

    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Calendar"
    var displayRepresentation: DisplayRepresentation {
        // A configuration list is a plain iOS list: no colour swatches, and no
        // badge view of our own. Where the app draws a chip naming the partner, the label
        // says it — the owner's "a badge if possible otherwise text is fine".
        // subtitle rather than the title so the calendar's own name still
        // reads first when two partners have a "Personal".
        sharedFrom.map { DisplayRepresentation(title: "\(name)", subtitle: "Shared by \($0)") }
            ?? DisplayRepresentation(title: "\(name)")
    }
    static var defaultQuery = CalendarQuery()
}

struct CalendarQuery: EntityQuery {
    func entities(for identifiers: [String]) async throws -> [CalendarOption] {
        all().filter { identifiers.contains($0.id) }
    }
    func suggestedEntities() async throws -> [CalendarOption] { all() }
    private func all() -> [CalendarOption] {
        guard case let .ok(feed) = loadFeed() else { return [] }
        // Mine first, then the partner's — the feed's own order, which is the
        // app's: my calendars, then SHARED WITH ME.
        return (feed.calendars ?? []).map { CalendarOption(id: $0.id, name: $0.name, sharedFrom: $0.sharedFrom) }
    }
}

struct SelectFolders: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Choose calendars"
    static var description = IntentDescription("Show only the calendars you pick. Leave empty for all of them. Which REMINDERS appear is set in the app, under Manage reminders.")

    @Parameter(title: "Calendars")
    var folders: [CalendarOption]?

    init() {}
}

// MARK: - Check-off

/// Queue the id for the app and redraw at once. The app applies queued ticks
/// through the SAME reminderToggle a phone tap uses — repeats roll, sync runs
/// — next time it is foregrounded. The watch's tick pattern, one transport
/// over. If the app never comes back, the tick is queued, not lost.
/// The queue after a tap on `id` — pure, so check-widget-feed.sh can run it.
///
/// Split out of TickIntent because an AppIntent reaches into UserDefaults and
/// nothing in this repo can execute one: the toggle was written, and breaking
/// it deliberately produced a green suite. This is the rule, and it is now
/// checked.
func toggledTicks(_ ticks: [String], _ id: String) -> [String] {
    if let at = ticks.firstIndex(of: id) {
        var out = ticks
        out.remove(at: at)
        return out
    }
    return ticks + [id]
}

struct TickIntent: AppIntent {
    static var title: LocalizedStringResource = "Complete reminder"
    static var isDiscoverable = false

    @Parameter(title: "Reminder") var id: String
    init() {}
    init(id: String) { self.id = id }

    func perform() async throws -> some IntentResult {
        let d = UserDefaults(suiteName: GROUP)
        var ticks = d?.stringArray(forKey: TICKS) ?? []
        // TOGGLE, not append. Tapping a queued row again removes it from the
        // queue, which is the undo — the app never hears about it, so nothing
        // has to be reversed and a repeating reminder cannot roll twice.
        let wasQueued = ticks.contains(id)
        ticks = toggledTicks(ticks, id)
        d?.set(ticks, forKey: TICKS)
        // WHEN it was ticked, so the row can leave two seconds later the way
        // it does on the phone and the watch. The owner, 2026-08-12: the check did
        // not disappear here, and this surface was the odd one out.
        //
        // The tick itself STAYS queued — only the drawing stops. The app still
        // drains the queue when it next comes forward, so nothing is lost by
        // the row going; what ends after two seconds is the chance to undo it
        // by tapping again, which is exactly the bargain everywhere else.
        var times = (d?.dictionary(forKey: TICK_TIMES) as? [String: Double]) ?? [:]
        if wasQueued { times[id] = nil } else { times[id] = Date().timeIntervalSince1970 }
        d?.set(times, forKey: TICK_TIMES)
        WidgetCenter.shared.reloadAllTimelines()
        return .result()
    }
}

// MARK: - Timeline

/// One line as the widget draws it — a reminder or an event, already placed
/// under its day. The day is the section, not the kind: Scriptable's rule.
struct Line: Identifiable {
    let id: String
    let text: String
    let time: String?
    let isReminder: Bool
    let overdue: Bool
    let color: Color
    /// Ticked here and queued for the app, which has not drained it yet. The
    /// row stays on the card, drawn done, so the tap can be taken back.
    var pending: Bool = false
}

/// A day as the view draws it. `isToday` travels because the heading STRING
/// cannot answer it — today is green over a green rule, every other day grey
/// over a dark one, and a view that re-parsed the heading to find out would
/// be deciding the same thing twice.
struct DaySection: Identifiable {
    var id: String { heading }
    let heading: String
    let isToday: Bool
    let lines: [Line]
}

struct Entry: TimelineEntry {
    let date: Date
    let days: [DaySection]
    /// Carried so the ROW can format its time. The view cannot reach the feed.
    var clock24 = false
    /// Carried so the view can say WHICH empty it is.
    let state: Load
}

struct Provider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> Entry {
        Entry(date: Date(), days: [DaySection(heading: "TODAY · AUG 10", isToday: true, lines: [Line(id: "x", text: "Water the plants", time: nil, isReminder: true, overdue: false, color: LABEL)])], state: .waiting)
    }

    func snapshot(for configuration: SelectFolders, in context: Context) async -> Entry {
        let now = Date()
        return build(configuration, family: String(describing: context.family), state: loadFeed(now: now), now: now)
    }

    func timeline(for configuration: SelectFolders, in context: Context) async -> Timeline<Entry> {
        // The widget's own pull first (WidgetFetch): what changed elsewhere reaches the card with the app suspended or
        // force-quit. Throttled, backed off and never blanking: a failure draws what was there.
        await WidgetFetch.refreshIfDue()
        let now = Date()
        let session = SharedSession.read()
        let cal = Calendar(identifier: .gregorian)
        // Midnight changes what "today" and "overdue" mean even when no data changes.
        let midnight = Provider.nextMidnight(after: now, calendar: cal)
        let state = loadFeed(now: now)

        // A queued tick has to STOP being drawn two seconds after it happened,
        // and a widget cannot wait — it has no run loop of its own. What it
        // can do is hand WidgetKit further, already-rendered entries dated at
        // the moments the card must change; the system swaps to each without
        // asking for a new timeline. That is the whole mechanism, and it is
        // why neither the grace nor an event's leaving needs a timer.
        let times = (UserDefaults(suiteName: GROUP)?.dictionary(forKey: TICK_TIMES) as? [String: Double]) ?? [:]
        var deadlines = times.values
            .map { Date(timeIntervalSince1970: $0 + TICK_GRACE) }
            .filter { $0 > now }
        // An event LEAVES the card at its resolved end (the owner, 2026-08-19) —
        // EVERY one of today's remaining ends is such a moment. Pre-rendered
        // entries cost no reload budget, so there is no cap (there was a cap of
        // four, and the fifth event of a day stayed on the card until midnight).
        if case let .ok(feed) = state {
            deadlines += Provider.leaveMoments(feed: feed, today: todayStr(now), now: now, calendar: cal)
        }
        let first = build(configuration, family: String(describing: context.family), state: state, now: now)
        var entries = [first]
        for d in Array(Set(deadlines)).sorted() where d < midnight {
            // Each entry is built AT its deadline — `now:` is that moment,
            // not this one — so the card it draws is the card without the
            // line whose moment passed.
            entries.append(Entry(date: d,
                                 days: buildDays(configuration, state: state, at: d),
                                 clock24: first.clock24,
                                 state: state))
        }
        // THE NEW DAY, already drawn: at midnight the card is tomorrow's, built from the feed's `roll` (core's own
        // tomorrow, carry-over applied) with no app and no network.
        entries.append(Entry(date: midnight, days: buildDays(configuration, state: state, at: midnight),
                             clock24: first.clock24, state: state))
        // As often as WidgetKit's budget sensibly allows (~40-70 reloads a day; iOS stretches this when it must).
        let next = now.addingTimeInterval(WidgetFetch.policySeconds(session: session))
        return Timeline(entries: entries, policy: .after(min(next, midnight.addingTimeInterval(60))))
    }

    /// The next local midnight: a calendar day on, never 24 hours on — on a daylight-saving day that is 23:00 or 01:00,
    /// and the new day's entry would come an hour early or late. Pure, for check-widget-feed.sh.
    static func nextMidnight(after now: Date, calendar cal: Calendar) -> Date {
        let start = cal.startOfDay(for: now)
        return cal.date(byAdding: .day, value: 1, to: start) ?? start.addingTimeInterval(86_400)
    }

    /// Today's leave moments still ahead of `now` — every one. Pure, for check-widget-feed.sh.
    static func leaveMoments(feed: Feed, today: String, now: Date, calendar cal: Calendar) -> [Date] {
        var out: [Date] = []
        for day in rolled(feed.days ?? [], roll: feed.roll, today: today) where day.date == today {
            for l in day.lines {
                guard let leave = l.end, leave.count == 5,
                      let h = Int(leave.prefix(2)), let m = Int(leave.suffix(2)),
                      let d = cal.date(bySettingHour: h, minute: m, second: 0, of: now), d > now
                else { continue }
                out.append(d)
            }
        }
        return out
    }

    /// Which feed to draw: the one whose view of the server is newer. The app's push carries `at`, the end of its last
    /// sync that landed (a push made at launch, before the first sync, carries the last one's); the widget's pull
    /// carries when its request STARTED, so a pull counts as newer only when it began after that sync had finished,
    /// and so holds everything that sync sent. Edits the app has not sent are not a reason to prefer its push: the app
    /// hands them to the widget (WidgetFetch.owed) and core lays them over the pull, so the newer view wins either way.
    /// Pure, so check-widget-feed.sh runs the table.
    ///  - no pull for this account: the app's push;
    ///  - no push: the pull;
    ///  - otherwise the newer wins (the push on a tie; a push with no `at` loses to any pull).
    struct Stamp { let at: Double? }
    enum Source: Equatable { case app, server }
    static func pickSource(app: Stamp?, serverAt: Double?) -> Source? {
        guard let srv = serverAt else { return app == nil ? nil : .app }
        guard let a = app else { return .server }
        return (a.at ?? 0) >= srv ? .app : .server
    }

    /// The day sections as they would be drawn at `now`. Split out so the
    /// timeline can render the after-the-grace entry without pretending the
    /// clock has moved.
    private func buildDays(_ configuration: SelectFolders, state: Load, at: Date) -> [DaySection] {
        guard case let .ok(feed) = state else { return [] }
        let ticked = Set(UserDefaults(suiteName: GROUP)?.stringArray(forKey: TICKS) ?? [])
        let tickedAt = (UserDefaults(suiteName: GROUP)?.dictionary(forKey: TICK_TIMES) as? [String: Double]) ?? [:]
        let wanted = Set((configuration.folders ?? []).map(\.id))
        let now = at.timeIntervalSince1970
        return Provider.drawnDays(feed: feed, ticked: ticked, wanted: wanted, today: todayStr(at),
                                  tickedAt: tickedAt, now: now, nowHM: Provider.hm(now))
    }

    /// The clock the expiry compares against — 'HH:mm' of a moment, local.
    static func hm(_ epoch: Double) -> String {
        let f = DateFormatter()
        // POSIX and Gregorian: a 12-hour or non-Gregorian phone must still read 24-hour digits and today's real date.
        f.locale = Locale(identifier: "en_US_POSIX"); f.calendar = Calendar(identifier: .gregorian); 
        f.dateFormat = "HH:mm"
        return f.string(from: Date(timeIntervalSince1970: epoch))
    }

    private func build(_ configuration: SelectFolders, family: String, state: Load, now: Date) -> Entry {
        guard case let .ok(feed) = state else { return Entry(date: now, days: [], state: state) }
        let ticked = Set(UserDefaults(suiteName: GROUP)?.stringArray(forKey: TICKS) ?? [])
        let tickedAt = (UserDefaults(suiteName: GROUP)?.dictionary(forKey: TICK_TIMES) as? [String: Double]) ?? [:]
        // No selection means everything — an empty picker must not mean an
        // empty widget. (Tested in core; the one-line version of that rule
        // shipped a blank widget in an earlier draft.)
        let wanted = Set((configuration.folders ?? []).map(\.id))
        // Hand the selection back out through the App Group, because nothing
        // else can see it. A WidgetKit configuration belongs to ONE widget
        // instance and the containing app has no API to read it, so the
        // phone — and through it the watch — had no way to know which
        // calendars this widget was showing. The owner: "watch should mirror
        // folders selected by widget".
        //
        // Written on every render, which is when it can have changed: editing
        // a widget's configuration reloads its timeline, so this runs. With
        // more than one widget instance the last render wins, which is a real
        // limitation and the honest one to have — a single watch page cannot
        // mirror two differently-configured widgets at once.
        let store = UserDefaults(suiteName: GROUP)
        // The legacy last-writer key keeps being written so a phone build
        // older than the union still mirrors SOMETHING.
        store?.set(Array(wanted), forKey: WIDGET_CALS)
        var sets = (store?.dictionary(forKey: WIDGET_CAL_SETS) as? [String: [String: Any]]) ?? [:]
        sets[family] = ["cals": Array(wanted), "at": Date().timeIntervalSince1970]
        store?.set(sets, forKey: WIDGET_CAL_SETS)
        let nowEpoch = now.timeIntervalSince1970
        return Entry(date: now,
                     days: Provider.drawnDays(feed: feed, ticked: ticked, wanted: wanted, today: todayStr(now),
                                              tickedAt: tickedAt, now: nowEpoch, nowHM: Provider.hm(nowEpoch)),
                     clock24: feed.clock24 ?? false,
                     state: state)
    }

    /// CARRY-OVER on a stale feed (mind-core day.ts, CalMind's most critical
    /// rule). The feed is built for the day it was written; after midnight its
    /// first days are past, and a reminder on a past day is still open (the
    /// feed carries no done rows). It belongs on TODAY: dated ones overdue, an
    /// undated rider not (`due` tells them apart; a cache from before `due`
    /// keeps its own flag). A past day keeps only its events, which the caller
    /// drops. One row per reminder: a repeat already on today keeps its row,
    /// flagged overdue when a past copy was. Today's events, then the moved rows, then
    /// today's own reminders, then a stable sort by time — core's order for the new day.
    /// Keep identical to the copy in WatchTabs.swift: tools/check-watch-feed.sh compares them and runs both.
    static func carriedOver(_ days: [WDay], today: String) -> [WDay] {
        var moved: [WLine] = []
        var kept: [WDay] = []
        for day in days {
            guard day.date < today else { kept.append(day); continue }
            for l in day.lines where l.isReminder {
                let late = l.overdue || l.due != nil
                if let i = moved.firstIndex(where: { $0.id == l.id }) {
                    if late && !moved[i].overdue { moved[i] = WLine(id: l.id, text: l.text, time: l.time, isReminder: true, overdue: true, color: l.color, calendarId: l.calendarId, end: l.end, due: l.due) }
                } else {
                    moved.append(WLine(id: l.id, text: l.text, time: l.time, isReminder: true, overdue: late, color: l.color, calendarId: l.calendarId, end: l.end, due: l.due))
                }
            }
            let events = day.lines.filter { !$0.isReminder }
            if !events.isEmpty { kept.append(WDay(date: day.date, lines: events)) }
        }
        if moved.isEmpty { return days }
        let at = kept.firstIndex { $0.date >= today } ?? kept.count
        let own = at < kept.count && kept[at].date == today ? kept[at].lines : []
        // Core's order before its time sort: the day's events, then its reminders by due date. Every moved one is due
        // before today (or an undated rider), so they lead today's own; a repeat already on today keeps the moved row.
        var lines = own.filter { !$0.isReminder }
        lines += moved
        lines += own.filter { l in l.isReminder && !moved.contains { $0.id == l.id } }
        let sorted = lines.enumerated().sorted { a, b in
            let ta = a.element.time ?? "", tb = b.element.time ?? ""
            return ta != tb ? ta < tb : a.offset < b.offset
        }.map { $0.element }
        let todayDay = WDay(date: today, lines: sorted)
        if at < kept.count && kept[at].date == today { kept[at] = todayDay } else { kept.insert(todayDay, at: at) }
        return kept
    }

    /// THE MIDNIGHT ROLL. A feed carries `roll`: the day after the one it was built for, computed by core with that
    /// day as today (mind-core watch.ts) — carry-over, riders, repeats landing, all core's own answer. Once that day
    /// has come, it replaces the feed's past days: [roll] + the feed's days after it. A feed older than one roll still
    /// starts from it, and carriedOver moves what is left onto today. No roll (an older phone build): the days as sent.
    /// Keep identical to the copy in WatchTabs.swift: tools/check-watch-feed.sh compares them.
    static func rolled(_ days: [WDay], roll: WDay?, today: String) -> [WDay] {
        guard let r = roll, r.date <= today else { return days }
        return (r.lines.isEmpty ? [] : [r]) + days.filter { $0.date > r.date }
    }

    /// Pure and static so something can actually RUN it — the same reason
    /// ReminderListView.drawnGroups is. As a method reaching into
    /// UserDefaults and a WidgetKit configuration it could only execute
    /// inside a rendered widget on a phone, which is the one place nothing in
    /// this repo can look. tools/check-widget-feed.sh calls this directly.
    ///
    /// Grouping and ordering are already decided in core. What is left is what
    /// core cannot know: which folders THIS INSTANCE of the widget was
    /// configured for, and which ticks are queued but not yet applied.
    /// `tickedAt` is empty and `now` irrelevant for a caller that does not
    /// care about the grace — and a queued id with NO timestamp is treated as
    /// just-ticked, which is both what the older callers mean and what a tick
    /// queued by a previous build should do rather than vanishing on upgrade.
    static func drawnDays(feed: Feed, ticked: Set<String>, wanted: Set<String>, today: String,
                          tickedAt: [String: Double] = [:], now: Double = Date().timeIntervalSince1970,
                          nowHM: String? = nil) -> [DaySection] {
        // The midnight roll first (core's own new day), then CARRY-OVER for a feed older than that (carriedOver).
        let days: [DaySection] = carriedOver(rolled(feed.days ?? [], roll: feed.roll, today: today), today: today).compactMap { day in
            let lines = day.lines.compactMap { l -> Line? in
                // An EVENT on a finished day is over however a stale cache
                // remembers it (the owner, 2026-08-20) — the feed may be hours
                // old after midnight. Events only: a reminder on that day is
                // not done, it is overdue, and a reminder never expires.
                // Same clause as the watch's drawnWidgetDays.
                if !l.isReminder, day.date < today { return nil }
                // An event leaves the card once its resolved end has passed
                // (the owner, 2026-08-19) — core already decided WHEN (line.end:
                // the end, or an hour past a bare start; nil never leaves).
                // Only today's clock can pass a time, so only today expires.
                // `nowHM` nil means the caller has no clock — old checker
                // call sites and the placeholder — and nothing expires.
                if let leave = l.end, let hm = nowHM, day.date == today, leave <= hm { return nil }
                // A queued tick used to remove the row outright, which left
                // nothing to undo — the owner asked for the ability to uncheck a
                // mis-tap "in all apps", and this was the surface with no way
                // back at all. It stays, drawn done, until the app drains the
                // queue; tapping it again takes it out of the queue.
                //
                // No timer, because a widget has none: the window is "until
                // the app next comes forward" rather than two seconds. That is
                // longer than the phone's grace and shorter than nothing.
                let pending = ticked.contains(l.id)
                // Past the grace it is gone from the widget, still queued for
                // the app. No timestamp means it was ticked by a build that
                // did not record one — draw it rather than drop it.
                if pending, let at = tickedAt[l.id], now - at >= TICK_GRACE { return nil }
                // The picker chooses CALENDARS, so it filters EVENTS. A
                // reminder is never filtered here: whether it appears at all
                // was already decided by the tri-state in Manage reminders,
                // which core applied when it built these days. Filtering it
                // twice, on an axis the user did not choose, is how the widget
                // came to disagree with the calendar it is named after.
                if !l.isReminder, !wanted.isEmpty {
                    guard let c = l.calendarId, wanted.contains(c) else { return nil }
                }
                // THE FALLBACK IS PER KIND, since 2026-09-21. A reminder's
                // colour is its FOLDER's and it drives the tick box, so when
                // the feed has none — a cache written before the feed sent
                // one, or a folder since deleted — the box falls back to the
                // green it always was, not to LABEL, which is text grey and
                // would draw an invisible box on the card's dark ground.
                let fallback = l.isReminder ? REMINDER : LABEL
                return Line(id: l.id, text: l.text, time: l.time, isReminder: l.isReminder,
                            overdue: l.overdue, color: l.color.map(hexColor) ?? fallback,
                            pending: pending)
            }
            return lines.isEmpty ? nil
                : DaySection(heading: dayHeading(day.date, today: today), isToday: day.date == today, lines: lines)
        }
        // Enough days that the SPACE budget below is what runs out, not this.
        // It was 6 and the budget rarely reached it; the widget still stopped
        // early because the budget counted only rows and every heading it
        // drew was free. Both are honest now.
        return Array(days.prefix(8))
    }
}

// MARK: - View

struct HomeWidgetView: View {
    var entry: Entry

    /// What each piece of the card actually costs, in POINTS.
    ///
    /// This replaces a budget denominated in "rows" with a heading charged at
    /// "about 1.4 rows". That model overflowed the card — the owner, twice — for
    /// three separate reasons, and the row unit hid all of them:
    ///
    ///   · the HEADER ("Calendar" + the date) was never charged at all, so
    ///     every card started 26pt over budget and sliced its own title;
    ///   · the 2pt divider between days, with 5pt of air each side, was also
    ///     free — six of them on a seven-day card is 72pt nobody paid for;
    ///   · a heading was charged 1.4 rows (28pt) for a 20pt block, which
    ///     masked some of the above and made the error hard to reason about.
    ///
    /// Every number below is the sum of the literals the view draws with. Each
    /// line of text has a FIXED height (LINE, HEADING_LINE, HEADER_LINE): Source
    /// Sans 3 asks for 1.42 times its size, far more than its letters fill, so
    /// left to itself every row stood taller than the card was charged for.
    ///
    ///   row       14pt text in a 17pt line, + 3 bottom padding       = 20
    ///   heading   12pt text in a 14pt line, + 1 rule + 2 + 4         = 21
    ///   separator 2pt rule + 5 above + 5 below                       = 12
    ///   header    17pt text in a 20pt line, + 6 bottom padding       = 26
    ///
    /// The sizes are two points up on the system font they replaced (12, 10 and
    /// 15): Source Sans draws smaller letters at the same size, and at 12 the
    /// widget was too small to read (Sean, 2026-12-21).
    ///
    /// Change a line height or a padding in this file and the matching number
    /// here has to move with it; check-widget-feed.sh asserts the packing never
    /// exceeds the space it was given, which is what keeps that honest.
    static let LINE: Double = 17
    static let HEADING_LINE: Double = 14
    static let HEADER_LINE: Double = 20
    static let ROW_H: Double = 20
    static let HEADING_H: Double = 21
    static let SEPARATOR_H: Double = 12
    static let HEADER_H: Double = 26

    /// The last row's bottom padding is TRAILING WHITESPACE — there is
    /// nothing under it, so it does not have to fit on the card.
    ///
    /// The owner, 2026-08-11: "widget could maybe take one more event". Charging
    /// that final padding (5pt then, 3pt now) is the one place the fit was conservative rather than
    /// wrong: a card with 115pt of room was told it could hold five rows
    /// (100pt) when the sixth's ink ends at 115 and only its empty margin
    /// spills. Reclaiming it adds a row whenever the shortfall is under 5pt,
    /// and never lets ink past the edge — which is what the sweep in
    /// check-widget-feed.sh actually asserts.
    static let ROW_TRAILING: Double = 3

    var body: some View {
        // The card measures ITSELF. WidgetKit hands the view its real content
        // size — after the system's own margins, and different on every device
        // and family — so there is nothing left to guess and no table of
        // family sizes to keep right. NOTHING here reads the family any more:
        // small, medium and large all pack by measurement alone. (A stale
        // comment claimed a small-card row cap survived; it had already gone.)
        GeometryReader { geo in
            layout(available: max(0, geo.size.height - Self.HEADER_H))
        }
    }

    private func layout(available: Double) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            // firstTextBaseline, not the default centring: two different type
            // sizes centred against each other is exactly what makes a header
            // like this look a pixel off, and the owner asked for the baselines to
            // line up rather than the boxes.
            HStack(alignment: .firstTextBaseline) {
                Text("Calendar").font(.custom("SourceSans3-SemiBold", size: 17)).foregroundStyle(.white)
                    .fixedSize()
                Spacer(minLength: 6)
                // The small card has no room for the weekday beside the title.
                ViewThatFits(in: .horizontal) {
                    Text(headerDate(entry.date))
                    Text(entry.date.formatted(.dateTime.month(.abbreviated).day()))
                }
                .font(.custom("SourceSans3-SemiBold", size: 15))
                .foregroundStyle(DATE_LABEL)
                .lineLimit(1)
            }
            .frame(height: Self.HEADER_LINE)
            .padding(.bottom, 6)

            if entry.days.isEmpty {
                switch entry.state {
                case .waiting:
                    Text("Open CalMind once").font(.custom("SourceSans3-Regular", size: 14)).foregroundStyle(META)
                case .failed:
                    Text("Can't read the list").font(.custom("SourceSans3-Regular", size: 14)).foregroundStyle(OVERDUE)
                case .ok:
                    Text("Nothing due.").font(.custom("SourceSans3-Regular", size: 14)).foregroundStyle(META)
                }
            } else {
                content(available: available)
            }
            Spacer(minLength: 0)
        }
    }

    /// Which days actually get drawn, and how much of each.
    ///
    /// The owner, 2026-08-10: "only show as many upcoming days as will fully fit on
    /// the size of the widget". Before this, a day was truncated to whatever
    /// rows were left — so the last day on the card showed two of its five
    /// items with nothing saying the rest existed, which is worse than not
    /// showing that day at all.
    ///
    /// THE FIRST DAY IS THE EXCEPTION, and it is a deliberate one. Applying
    /// "whole days only" to the first day means a today with more items than
    /// the card can hold draws NOTHING — a busy day would empty the widget,
    /// which is the opposite of what it is for. So the first day fills what
    /// space there is; every day after it is all-or-nothing.
    ///
    /// Stops at the first day that will not fit rather than skipping ahead to
    /// a smaller one: a card that silently omits Tuesday and shows Wednesday
    /// is lying about what is coming up.
    ///
    /// Static and pure for the usual reason — as a computed property over
    /// `entry` and `@Environment(\.widgetFamily)` it could only ever run
    /// inside a rendered widget on a phone, which is the one place nothing in
    /// this repo can look. tools/check-widget-feed.sh calls it directly.
    /// `available` is the room left for the day list AFTER the header, in
    /// points — measured from the real card at render time rather than looked
    /// up in a table of family sizes. The old code guessed a budget per
    /// family; a guess cannot be right on every device, and it was the guess
    /// that overflowed.
    static func packed(days: [DaySection], available: Double,
                       rowH: Double, headingH: Double, sepH: Double,
                       trailing: Double = 0) -> [DaySection] {
        var used = 0.0
        var out: [DaySection] = []
        for (i, day) in days.enumerated() {
            let sep = i == 0 ? 0 : sepH
            // A day is only worth starting if its heading AND at least one of
            // its rows will fit; a heading alone is a promise with nothing
            // under it. `trailing` is forgiven because whatever ends up last
            // has nothing drawn beneath its bottom margin.
            if used + sep + headingH + rowH - trailing > available { break }
            let room = available - used - sep - headingH + trailing
            let canTake = Int((room / rowH).rounded(.down))
            let take: [Line]
            if i == 0 {
                // The first day fills what there is — see above for why it is
                // the exception.
                take = Array(day.lines.prefix(canTake))
            } else {
                // Every later day is all-or-nothing.
                if day.lines.count > canTake { break }
                take = day.lines
            }
            if take.isEmpty { break }
            used += sep + headingH + Double(take.count) * rowH
            out.append(DaySection(heading: day.heading, isToday: day.isToday, lines: take))
        }
        return out
    }

    /// What `packed`'s result will actually occupy. Pure, so the checker can
    /// assert the thing that matters — that it never exceeds what it was
    /// given — instead of re-deriving the arithmetic and agreeing with itself.
    /// How far the INK reaches — the last row's bottom margin is excluded,
    /// because that is the space being deliberately allowed to spill.
    static func drawnHeight(_ days: [DaySection], rowH: Double, headingH: Double, sepH: Double,
                            trailing: Double = 0) -> Double {
        var h = 0.0
        for (i, day) in days.enumerated() {
            h += (i == 0 ? 0 : sepH) + headingH + Double(day.lines.count) * rowH
        }
        return days.isEmpty ? 0 : h - trailing
    }

    private func content(available: Double) -> some View {
        let out = Self.packed(days: entry.days, available: available,
                              rowH: Self.ROW_H, headingH: Self.HEADING_H, sepH: Self.SEPARATOR_H,
                              trailing: Self.ROW_TRAILING)
        return VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(out.enumerated()), id: \.offset) { idx, day in
                if idx > 0 {
                    // The heavier rule is the only thing separating one day
                    // from the next — Scriptable's 2pt divider.
                    Rectangle().fill(Color.white.opacity(0.16)).frame(height: 2).padding(.vertical, 5)
                }
                Text(day.heading)
                    .font(.custom("SourceSans3-SemiBold", size: 12))
                    .foregroundStyle(day.isToday ? REMINDER : HEADING)
                    .frame(height: Self.HEADING_LINE)
                // Today's underline is green, every other day's nearly black:
                // the reference's own two rules, and the thing that makes
                // today findable at a glance.
                Rectangle().fill(day.isToday ? RULE_TODAY : RULE_DAY)
                    .frame(height: 1).padding(.top, 2).padding(.bottom, 4)
                ForEach(day.lines) { line in row(line) }
            }
        }
    }

    @ViewBuilder
    private func row(_ line: Line) -> some View {
        HStack(spacing: 6) {
            if line.isReminder {
                // The box is the control. Everything else falls through to
                // the widget's own tap, which opens the app.
                // THE BOX TAKES ITS FOLDER'S COLOUR — the owner, 2026-09-21:
                // "calmind widget make sure checkbox matches folder color."
                // The feed sends it now (core's watchWidget); REMINDER is the
                // fallback for a cache written before it did, and for a
                // reminder whose folder has gone.
                //
                // OVERDUE STILL WINS. Red is the one thing on this row that
                // is news, and a folder colour that overwrote it would trade
                // a signal for decoration. The dot beside an event has
                // always worked this way too.
                Button(intent: TickIntent(id: line.id)) {
                    Image(systemName: line.pending ? "checkmark.square.fill" : "square")
                        .font(.custom("SourceSans3-Medium", size: 13))
                        .foregroundStyle(line.overdue ? OVERDUE : line.color)
                }
                .buttonStyle(.plain)
            } else {
                Text("●").font(.custom("SourceSans3-Regular", size: 10)).foregroundStyle(line.color)
            }
            Text(line.text)
                .font(.custom("SourceSans3-Regular", size: 14))
                .foregroundStyle(line.overdue ? OVERDUE : LABEL)
                .lineLimit(1)
            Spacer(minLength: 0)
            if let t = line.time {
                Text(clock12(t, clock24: entry.clock24)).font(.custom("SourceSans3-Regular", size: 13)).foregroundStyle(META)
            }
        }
        .frame(height: Self.LINE)
        .padding(.bottom, 3)
    }
}

@main
struct CalMindWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "CalMindWidget", intent: SelectFolders.self, provider: Provider()) { entry in
            HomeWidgetView(entry: entry).font(.custom("SourceSans3-Regular", size: 14))
                .containerBackground(BG, for: .widget)
        }
        .configurationDisplayName("Calendar")
        .description("Today's reminders and events. Tap a box to tick it off.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}
