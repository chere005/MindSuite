import SwiftUI

/// The watch's four pages: Summary, Reminders, Events, and a month at a
/// glance.
///
/// HORIZONTAL paging, with the dot indicator. It was .verticalPage first,
/// and the owner reported 'I can't see any events' while the events sat one page
/// below him — left/right is the gesture anyone tries on a watch, and it did
/// nothing. Vertical paging is for a single scrolling story (Workout's
/// metrics), not for peer tabs. The dots are the point: they say how many
/// pages exist and which one you are on, which is exactly what was missing.
struct WatchTabs: View {
    @EnvironmentObject var store: WatchStore

    var body: some View {
        TabView {
            SummaryView().environmentObject(store)
            ReminderListView().environmentObject(store)
            EventListView().environmentObject(store)
            MonthView().environmentObject(store)
        }
        .tabViewStyle(.page)
    }
}

private func todayStr() -> String {
    let fmt = DateFormatter()
    fmt.dateFormat = "yyyy-MM-dd"
    return fmt.string(from: Date())
}

/// "2026-08-12" -> "Wed, Aug 12", or Today/Tomorrow where it reads better.
private func dayLabel(_ date: String) -> String {
    let inFmt = DateFormatter()
    inFmt.dateFormat = "yyyy-MM-dd"
    guard let d = inFmt.date(from: date) else { return date }
    if Calendar.current.isDateInToday(d) { return "Today" }
    if Calendar.current.isDateInTomorrow(d) { return "Tomorrow" }
    let out = DateFormatter()
    out.dateFormat = "EEE, MMM d"
    return out.string(from: d)
}

/// The first page: exactly what the home-screen widget is showing.
///
/// The owner, 2026-08-10: "the first watch tab should match what is shown in the
/// widget entirely including reminders" — and "watch should mirror folders
/// selected by widget". Both are one rule: draw core's `days` (the widget's
/// own shape, decided in widgetDays) and apply the widget's calendar
/// selection, which now travels in the feed because the widget writes it into
/// the App Group where the phone can read it.
///
/// This REPLACED a hand-built summary — a "due today" count and the next
/// event. That page was assembled from `items` and `events` with its own idea
/// of what mattered, so it could not help but disagree with the widget: it
/// had no notion of the tri-state, of an overdue item landing on today, or of
/// a repeat expanding onto a date. Those rules exist once, in core, and this
/// page now reads their output instead of re-deriving a version of them.
struct SummaryView: View {
    @EnvironmentObject var store: WatchStore

    /// CARRY-OVER on a stale feed (mind-core day.ts, CalMind's most critical
    /// rule). The feed is built for the day it was written; after midnight its
    /// first days are past, and a reminder on a past day is still open (the
    /// feed carries no done rows). It belongs on TODAY: dated ones overdue, an
    /// undated rider not (`due` tells them apart; a cache from before `due`
    /// keeps its own flag). A past day keeps only its events, which the caller
    /// drops. One row per reminder: a repeat already on today keeps its row,
    /// flagged overdue when a past copy was. Today's events, then the moved rows, then
    /// today's own reminders, then a stable sort by time — core's order for the new day.
    /// Keep identical to the copy in HomeWidget.swift: tools/check-watch-feed.sh compares them and runs both.
    static func carriedOver(_ days: [WatchDay], today: String) -> [WatchDay] {
        var moved: [WatchLine] = []
        var kept: [WatchDay] = []
        for day in days {
            guard day.date < today else { kept.append(day); continue }
            for l in day.lines where l.isReminder {
                let late = l.overdue || l.due != nil
                if let i = moved.firstIndex(where: { $0.id == l.id }) {
                    if late && !moved[i].overdue { moved[i] = WatchLine(id: l.id, text: l.text, time: l.time, isReminder: true, overdue: true, color: l.color, calendarId: l.calendarId, end: l.end, due: l.due) }
                } else {
                    moved.append(WatchLine(id: l.id, text: l.text, time: l.time, isReminder: true, overdue: late, color: l.color, calendarId: l.calendarId, end: l.end, due: l.due))
                }
            }
            let events = day.lines.filter { !$0.isReminder }
            if !events.isEmpty { kept.append(WatchDay(date: day.date, lines: events)) }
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
        let todayDay = WatchDay(date: today, lines: sorted)
        if at < kept.count && kept[at].date == today { kept[at] = todayDay } else { kept.insert(todayDay, at: at) }
        return kept
    }

    /// THE MIDNIGHT ROLL. A feed carries `roll`: the day after the one it was built for, computed by core with that
    /// day as today (mind-core watch.ts) — carry-over, riders, repeats landing, all core's own answer. Once that day
    /// has come, it replaces the feed's past days: [roll] + the feed's days after it. A feed older than one roll still
    /// starts from it, and carriedOver moves what is left onto today. No roll (an older phone build): the days as sent.
    /// Keep identical to the copy in HomeWidget.swift: tools/check-watch-feed.sh compares them.
    static func rolled(_ days: [WatchDay], roll: WatchDay?, today: String) -> [WatchDay] {
        guard let r = roll, r.date <= today else { return days }
        return (r.lines.isEmpty ? [] : [r]) + days.filter { $0.date > r.date }
    }

    /// The widget's filter, in the watch's copy — pure and static so
    /// tools/check-watch-feed.sh can run it against the same core feed it
    /// runs HomeWidget's copy against. Keep the two identical; a checker,
    /// not discipline, is what says they still are.
    ///
    /// The rule, and it is the whole rule: a selection filters EVENTS by
    /// calendar and never touches a reminder, because whether a reminder
    /// appears was already decided by the tri-state in Manage reminders. An
    /// empty selection means everything. A day left with no lines disappears
    /// rather than drawing a bare heading.
    static func drawnWidgetDays(days: [WatchDay], wanted: Set<String>,
                                today: String? = nil, nowHM: String? = nil, roll: WatchDay? = nil) -> [WatchDay] {
        // The midnight roll first (core's own tomorrow), then CARRY-OVER for a feed older than that (carriedOver).
        (today.map { carriedOver(rolled(days, roll: roll, today: $0), today: $0) } ?? days).compactMap { day in
            let lines = day.lines.filter { l in
                // An EVENT on a finished day is over however a stale cache
                // remembers it (the owner, 2026-08-20) — the watch may not have
                // fetched for hours. Events only: a reminder on that day is
                // overdue, not done, and a reminder never expires. Same
                // clause as HomeWidget's drawnDays.
                if !l.isReminder, let t = today, day.date < t { return false }
                // An event leaves the wrist once its resolved end has passed
                // (the owner, 2026-08-19) — the same clause, word for word, as the
                // widget's drawnDays; check-watch-feed.sh runs both. `nowHM`
                // nil means the caller has no clock and nothing expires.
                if let leave = l.end, let hm = nowHM, day.date == today, leave <= hm { return false }
                if !l.isReminder, !wanted.isEmpty {
                    guard let c = l.calendarId, wanted.contains(c) else { return false }
                }
                return true
            }
            return lines.isEmpty ? nil : WatchDay(date: day.date, lines: lines)
        }
    }

    /// How many items this page shows, in TOTAL rather than per day.
    ///
    /// The owner, 2026-08-11: "first tab should have up to 10 reminders/events
    /// from the future total (but from the same sources as the widget)".
    static let PAGE_LIMIT = 10

    /// The cap, counted across days instead of within them.
    ///
    /// It was two nested caps — the first FOUR days, and six lines inside
    /// each — which multiply into something nobody chose: a wrist showing at
    /// most four days could not reach an event on the fifth however empty the
    /// days in front of it were. That is why the owner's shared events were on the
    /// widget and missing here; they sit further out than four days, and the
    /// widget packs eight. One total cap has no such blind spot, and a quiet
    /// day now costs one row rather than a whole slot.
    ///
    /// The day grouping survives — the last day drawn may be partial, which
    /// is the point of counting items rather than days.
    ///
    /// Pure and static so check-watch-feed.sh can run it; the divergence this
    /// replaces was invisible precisely because nothing could.
    static func capped(_ days: [WatchDay], limit: Int = PAGE_LIMIT) -> [WatchDay] {
        var left = limit
        var out: [WatchDay] = []
        for day in days {
            if left <= 0 { break }
            let take = Array(day.lines.prefix(left))
            if take.isEmpty { continue }
            left -= take.count
            out.append(WatchDay(date: day.date, lines: take))
        }
        return out
    }

    var body: some View {
        // TimelineView is the wrist's run loop for the leave rule: the page
        // re-renders each minute, so an event drops at its end even while
        // the screen stays up — pushes only arrive when the STORE changes,
        // and a passing hour is not a store change.
        TimelineView(.everyMinute) { context in
            summary(now: context.date)
        }
    }

    @ViewBuilder
    private func summary(now: Date) -> some View {
        let mirrored = Self.capped(Self.drawnWidgetDays(days: store.days, wanted: Set(store.widgetCalendars),
                                                        today: WatchFormat.todayStr(), nowHM: WatchFormat.hm(now),
                                                        roll: store.roll))
        // An older phone build sends no `days` at all. Falling back to the old
        // summary would mean keeping two pages alive forever; saying what is
        // actually true costs one line and ages out on its own.
        if store.days.isEmpty, case .loaded = store.feed {
            ScrollView {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Update your iPhone app").font(.custom("SourceSans3-Medium", size: 16, relativeTo: .headline))
                    Text("This page mirrors your home-screen widget, which needs a newer build on the phone.")
                        .font(.custom("SourceSans3-Regular", size: 12, relativeTo: .caption2)).foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .scrollIndicators(.hidden)
            .navigationTitle("Today")
        } else {
            WidgetMirrorView(days: mirrored).environmentObject(store)
        }
    }
}

/// The mirror itself, split out so the fallback above stays readable.
struct WidgetMirrorView: View {
    @EnvironmentObject var store: WatchStore
    let days: [WatchDay]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                switch store.feed {
                case .waiting:
                    Text("Waiting for your phone")
                        .font(.custom("SourceSans3-Medium", size: 16, relativeTo: .headline)).foregroundStyle(.secondary)
                    Text("Open CalMind on your iPhone once, with this app on screen.")
                        .font(.custom("SourceSans3-Regular", size: 12, relativeTo: .caption2)).foregroundStyle(.secondary)
                case let .failed(why):
                    Text("Can't read the list")
                        .font(.custom("SourceSans3-Medium", size: 16, relativeTo: .headline)).foregroundStyle(.orange)
                    Text(why).font(.custom("SourceSans3-Regular", size: 12, relativeTo: .caption2)).foregroundStyle(.secondary)
                case .loaded:
                    if days.isEmpty {
                        // Distinct from 'waiting' on purpose: this one means
                        // the list arrived and there is genuinely nothing on
                        // it. The same words for both is what an evening of
                        // "my watch isn't syncing" turned out to be.
                        Text("Nothing coming up").font(.custom("SourceSans3-Medium", size: 16, relativeTo: .headline)).foregroundStyle(.secondary)
                    }
                }
                // No prefix here — `days` arrives already capped to
                // SummaryView.PAGE_LIMIT items in total. Two nested caps
                // here (four days, six lines each) is what hid the owner's shared
                // events, so the counting lives in one place now.
                ForEach(days, id: \.date) { day in
                    Text(dayLabel(day.date))
                        .font(.custom("SourceSans3-Regular", size: 13, relativeTo: .caption)).bold()
                        .foregroundStyle(day.date == todayStr() ? Color.green : .secondary)
                    ForEach(day.lines) { l in
                        Label {
                            VStack(alignment: .leading, spacing: 1) {
                                Text(l.text).lineLimit(2)
                                if let t = l.time {
                                    Text(WatchFormat.clockFull(t) ?? t)
                                        .font(.custom("SourceSans3-Regular", size: 12, relativeTo: .caption2))
                                        .foregroundStyle(l.color.map { Color(hex: $0) } ?? .secondary)
                                }
                            }
                        } icon: {
                            // A reminder gets the tick outline the Reminders
                            // page uses; an event gets its calendar's dot, the
                            // same colour the widget draws it in.
                            //
                            // AND THE REMINDER'S IS A BUTTON (the owner,
                            // 2026-08-12: "watch should be able to
                            // check/uncheck on the first tab"). It was drawn
                            // as a circle here and pressed nothing, so the
                            // page you land on could show a reminder and not
                            // let you finish it — you had to know to swipe to
                            // the Reminders page for the same row.
                            //
                            // Same store.tick as that page, so it is the same
                            // two-second grace and the same undo: filled while
                            // it waits, tapped again inside the window cancels
                            // before the phone is ever told. An EVENT is not
                            // tickable and keeps its plain icon.
                            if l.isReminder {
                                Button {
                                    store.tick(l.id)
                                } label: {
                                    Image(systemName: store.pendingTicks.contains(l.id) ? "checkmark.circle.fill" : "circle")
                                        .foregroundStyle(store.pendingTicks.contains(l.id) ? Color.green
                                                         : l.overdue ? Color.orange : Color.secondary)
                                }
                                .buttonStyle(.plain)
                            } else {
                                Image(systemName: "calendar")
                                    .foregroundStyle(l.overdue ? Color.orange
                                                     : l.color.map { Color(hex: $0) } ?? .secondary)
                            }
                        }
                        .font(.custom("SourceSans3-Regular", size: 16, relativeTo: .body))
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .scrollIndicators(.hidden)
        .navigationTitle("Today")
    }
}

/// The coming events, grouped by day — the phone sends them already sorted.
struct EventListView: View {
    @EnvironmentObject var store: WatchStore

    /// The leave rule on this page too: today's event goes at its resolved
    /// end (core's eventLeave, carried as `end`). Static and pure so
    /// check-watch-feed.sh can run it beside the widget-mirror's copy.
    static func upcoming(_ evs: [WatchEvent], today: String, nowHM: String) -> [WatchEvent] {
        evs.filter { e in
            // A finished DAY goes whole — a stale feed still holds yesterday
            // (the owner, 2026-08-20); the fresh-feed case never sends one.
            if e.date < today { return false }
            guard let leave = e.end, e.date == today else { return true }
            return leave > nowHM
        }
    }

    var body: some View {
        TimelineView(.everyMinute) { context in
            list(now: context.date)
        }
        .navigationTitle("Events")
    }

    @ViewBuilder
    private func list(now: Date) -> some View {
        let events = Self.upcoming(store.events, today: WatchFormat.todayStr(), nowHM: WatchFormat.hm(now))
        Group {
            if events.isEmpty {
                Text(store.feed == .waiting ? "Waiting for your phone" : "No events coming")
                    .foregroundStyle(.secondary)
            } else {
                List {
                    ForEach(groupByDate(events), id: \.0) { date, evs in
                        Section(dayLabel(date)) {
                            ForEach(evs) { e in
                                HStack(alignment: .firstTextBaseline, spacing: 6) {
                                    Circle()
                                        .fill(Color(hex: e.color))
                                        .frame(width: 8, height: 8)
                                    VStack(alignment: .leading, spacing: 1) {
                                        Text(e.text).font(.custom("SourceSans3-Regular", size: 16, relativeTo: .body))
                                        if let t = WatchFormat.clockFull(e.time) {
                                            Text(t).font(.custom("SourceSans3-Regular", size: 12, relativeTo: .caption2)).foregroundStyle(Color(hex: e.color))
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                .scrollIndicators(.hidden)
            }
        }
    }

    private func groupByDate(_ evs: [WatchEvent]) -> [(String, [WatchEvent])] {
        var order: [String] = []
        var byDate: [String: [WatchEvent]] = [:]
        for e in evs {
            if byDate[e.date] == nil { order.append(e.date) }
            byDate[e.date, default: []].append(e)
        }
        return order.map { ($0, byDate[$0]!) }
    }
}

/// This month, dots on the days that hold events — a glance, not a planner.
struct MonthView: View {
    @EnvironmentObject var store: WatchStore

    var body: some View {
        let today = todayStr()
        let ym = String(today.prefix(7))
        let dated = Set(store.events.filter { $0.date.hasPrefix(ym) }.map { $0.date })
        let cal = Calendar.current
        let now = Date()
        let days = cal.range(of: .day, in: .month, for: now)?.count ?? 30
        let first = cal.date(from: cal.dateComponents([.year, .month], from: now))!
        let lead = (cal.component(.weekday, from: first) - cal.firstWeekday + 7) % 7
        // Rows built BY HAND rather than with LazyVGrid.
        //
        // The grid was handed correct data — a diagnostic confirmed
        // ym=2026-08 days=31 lead=6 weekdayOfFirst=7, all right — and still
        // dropped its first eleven cells: the whole leading row and the 1st
        // through 5th, with everything from the 6th on placed perfectly. Three
        // theories died against that (an empty Text() cell not being laid out,
        // a row hidden above, lazy materialisation), and the arithmetic was
        // never wrong. Seven cells to a row in an HStack is boring, has no
        // laziness to misjudge, and can be read at a glance.
        let cells: [Int?] = Array(repeating: nil, count: lead) + (1...days).map { Optional($0) }
        let weeks = stride(from: 0, to: cells.count, by: 7).map {
            Array(cells[$0 ..< min($0 + 7, cells.count)])
        }
        ScrollView {
            Text(now.formatted(.dateTime.month(.wide)))
                .font(.custom("SourceSans3-Medium", size: 16, relativeTo: .headline))
            VStack(spacing: 3) {
                ForEach(Array(weeks.enumerated()), id: \.offset) { _, week in
                    HStack(spacing: 2) {
                        ForEach(0..<7, id: \.self) { i in
                            let d = i < week.count ? week[i] : nil
                            VStack(spacing: 1) {
                                Text(d.map(String.init) ?? " ")
                                    .font(.custom("SourceSans3-Regular", size: 11))
                                    .foregroundStyle(
                                        d.map { String(format: "%@-%02d", ym, $0) } == today ? Color.green : .primary)
                                Circle()
                                    .fill(d.map { dated.contains(String(format: "%@-%02d", ym, $0)) } == true
                                          ? Color.accentColor : .clear)
                                    .frame(width: 4, height: 4)
                            }
                            .frame(maxWidth: .infinity)
                        }
                    }
                }
            }
        }
        .scrollIndicators(.hidden)
        .navigationTitle("Month")
    }
}

extension Color {
    /// The calendars' own hex colours, as the legend and the phone draw them.
    init(hex: String) {
        var s = hex.trimmingCharacters(in: .alphanumerics.inverted)
        if s.count == 3 { s = s.map { "\($0)\($0)" }.joined() }
        let v = UInt64(s, radix: 16) ?? 0x60A5FA
        self.init(
            red: Double((v >> 16) & 0xFF) / 255,
            green: Double((v >> 8) & 0xFF) / 255,
            blue: Double(v & 0xFF) / 255
        )
    }
}
