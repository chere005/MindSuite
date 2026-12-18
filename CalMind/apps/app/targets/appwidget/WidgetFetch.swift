import CryptoKit
import Foundation
import JavaScriptCore
import Security

/**
 The widget keeps ITSELF current. Before this the widget drew only what the phone app pushed into the App Group, and
 the app only runs when iOS lets it: a force-quit app gets no background refresh and no silent push, so the widget sat
 on its last push until the app was opened again (the owner, 2026-12-18: "not lagging behind until I open the app").

 Now each timeline asks the server itself (`widget_pull`, server/lib/widgetpull.php) with the signed-in session the app
 shares through the keychain (WidgetSession.swift in the app's watch-bridge module), keeps the records in the App Group
 container, and runs CORE over them — mind-core's widgetFeedFrom, bundled into WidgetCore.generated.swift by
 tools/gen-widget-core.mjs and evaluated in JavaScriptCore — with the app's unsent edits (WidgetFetch.owed) laid over
 them. No Swift copy of the calendar rule: the widget's feed is the app's feed, from the same source, so it cannot
 disagree with the phone about carry-over or anything else.

 Nothing here writes to the server. Logs carry status codes, byte counts and booleans only: never the token, a body or
 a title.
 */
private let GROUP_ID = "group.com.seancheren.calmind"
/// The keychain item the app writes (WidgetSession.swift): {serverUrl, token, user}.
let WIDGET_SESSION_SERVICE = "com.seancheren.calmind.widget-session"
/// The records as the server last sent them (the raw widget_pull reply), and what is known about that pull.
private let SRV_RECS = "widget-srv.json"
private let SRV_META = "widget-srv-meta.json"
/// App Group keys, all written here: when the last pull was tried, a back-off, a rejected token's hash, and the marker
/// that is set while JavaScriptCore runs (a widget killed mid-run leaves it behind; see WidgetCore.guarded).
private let FETCH_AT = "widgetFetchAt"
private let FETCH_BACKOFF = "widgetFetchBackoff"
private let FETCH_REJECTED = "widgetFetchRejected"
private let CORE_RUNNING = "widgetCoreRunning"
private let CORE_SKIP = "widgetCoreSkipUntil"
/// Written by the app (WidgetSession.swift): this install's nonce, also inside the keychain item. The App Group goes
/// with the app on uninstall and the keychain item does not, so a session from before a reinstall never matches.
private let SESSION_INSTALL = "widgetSessionInstall"
/// Written by the app (WatchBridgeModule.setWidgetOwed): {user, recs} of the edits the server has not had yet.
private let OWED = "widgetOwed"

/// The session the app shared, read from the keychain.
struct SharedSession: Codable {
    let serverUrl: String
    let token: String
    let user: String
    /// This install's nonce (SESSION_INSTALL). nil in an item from before the nonce: not used.
    var install: String? = nil

    /// Only an item written by this install of the app counts (see SESSION_INSTALL).
    func belongs(toInstall nonce: String?) -> Bool { install != nil && install == nonce }

    static func read() -> SharedSession? {
        let q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: WIDGET_SESSION_SERVICE,
            kSecAttrAccessGroup as String: GROUP_ID,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var out: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &out)
        guard status == errSecSuccess, let data = out as? Data else {
            if status != errSecItemNotFound { NSLog("[WidgetFetch] session read: OSStatus %d", status) }
            return nil
        }
        guard let s = try? JSONDecoder().decode(SharedSession.self, from: data),
              s.belongs(toInstall: UserDefaults(suiteName: GROUP_ID)?.string(forKey: SESSION_INSTALL)) else { return nil }
        return s
    }

    /// A local test server (php -S on loopback) refreshes every minute; anything else gets the 15-minute policy.
    var isLoopback: Bool {
        guard let host = URL(string: serverUrl)?.host else { return false }
        return host == "127.0.0.1" || host == "localhost" || host == "::1"
    }

    var tokenHash: String {
        SHA256.hash(data: Data(token.utf8)).map { String(format: "%02x", $0) }.joined()
    }
}

/// What is known about the stored records: whose they are (account AND server: the test and prod servers can share a
/// username), when the server last answered, and its tag.
struct ServerMeta: Codable {
    let user: String
    var at: Double
    let tag: String
    var serverUrl: String? = nil

    func belongs(to s: SharedSession) -> Bool { user == s.user && serverUrl == s.serverUrl }
}

/// What one widget_pull answer means. Pure, so tools/check-widget-fetch.sh runs the table.
enum PullReply: Equatable {
    /// New records to store, and their tag.
    case records(tag: String)
    /// Nothing changed since the tag sent.
    case unchanged
    /// The server refused this token (its Bearer answer: 401 with a JSON body). Not again until the app shares a session.
    case refused
    /// Ask again no sooner than this many seconds from now.
    case retryAfter(Double)

    static func of(status: Int, body: Data) -> PullReply {
        let obj = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any]
        switch status {
        case 200:
            guard let o = obj, o["ok"] as? Bool == true, let tag = o["tag"] as? String else { return .retryAfter(1_800) }
            if o["unchanged"] as? Bool == true { return .unchanged }
            return o["recs"] is [Any] ? .records(tag: tag) : .retryAfter(1_800)
        case 401:
            // Bearer auth answers 401 with JSON for a bad or missing token. A 401 page from anything in front of the
            // server (an HTML challenge, a proxy) says nothing about the token.
            return obj != nil ? .refused : .retryAfter(1_800)
        case 400:
            // A server from before widget_pull: retried every 6 h, and at once whenever the app runs (share()).
            return .retryAfter(obj?["error"] as? String == "unknown action" ? 6 * 3_600 : 1_800)
        default:
            // 403 included: this server never answers a Bearer request 403 (lib/mindsuite-site-auth.php gives it to
            // cookie sessions only), so it is a host block, a WAF or a bot challenge, and it passes.
            return .retryAfter(1_800)
        }
    }
}

enum WidgetFetch {
    static var container: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: GROUP_ID)
    }

    static func meta() -> ServerMeta? {
        guard let url = container?.appendingPathComponent(SRV_META), let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(ServerMeta.self, from: data)
    }

    static func records() -> Data? {
        guard let url = container?.appendingPathComponent(SRV_RECS) else { return nil }
        return try? Data(contentsOf: url)
    }

    /// The app's unsent edits, when they are this account's; nil otherwise.
    static func owed(session: SharedSession?) -> Data? {
        guard let s = session, let data = UserDefaults(suiteName: GROUP_ID)?.data(forKey: OWED) else { return nil }
        return owedBelongs(data, to: s.user) ? data : nil
    }

    /// Does an owed blob name this account? Pure, for check-widget-fetch.sh.
    static func owedBelongs(_ data: Data, to user: String) -> Bool {
        struct Head: Decodable { let user: String }
        return (try? JSONDecoder().decode(Head.self, from: data))?.user == user
    }

    /// The stored records and what is known about them, gone: a refused session, or one that changed under a pull.
    static func forgetPulled() {
        for name in [SRV_RECS, SRV_META] {
            if let url = container?.appendingPathComponent(name) { try? FileManager.default.removeItem(at: url) }
        }
        WidgetCore.forget()
    }

    private static func write(_ data: Data, _ name: String) throws {
        guard let url = container?.appendingPathComponent(name) else { throw CocoaError(.fileNoSuchFile) }
        try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    /// The stored records' `at` when they belong to the signed-in account; nil otherwise (signed out, another
    /// account, never pulled). What pickSource weighs against the app's push.
    static func serverAt(session: SharedSession?) -> Double? {
        guard let s = session, let m = meta(), m.belongs(to: s), records() != nil else { return nil }
        return m.at
    }

    /// How long WidgetKit should wait before asking for the next timeline.
    static func policySeconds(session: SharedSession?) -> Double {
        session?.isLoopback == true ? 60 : 15 * 60
    }

    /// Pull when due. Never throws and never blanks anything: any failure leaves the stored records as they were.
    static func refreshIfDue(now: Date = Date()) async {
        guard let s = SharedSession.read(), let url = URL(string: s.serverUrl) else { return }
        let d = UserDefaults(suiteName: GROUP_ID)
        let t = now.timeIntervalSince1970
        let gap: Double = s.isLoopback ? 10 : 240
        if let last = d?.object(forKey: FETCH_AT) as? Double, t - last < gap, t >= last { return }
        if let until = d?.object(forKey: FETCH_BACKOFF) as? Double, t < until { return }
        if d?.string(forKey: FETCH_REJECTED) == s.tokenHash { return }
        d?.set(t, forKey: FETCH_AT)

        let known = meta()
        var body: [String: Any] = ["action": "widget_pull"]
        if let m = known, m.belongs(to: s), records() != nil { body["tag"] = m.tag }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("Bearer \(s.token)", forHTTPHeaderField: "Authorization")
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        req.timeoutInterval = 6
        let cfg = URLSessionConfiguration.ephemeral
        cfg.timeoutIntervalForRequest = 6
        cfg.timeoutIntervalForResource = 10
        cfg.waitsForConnectivity = false
        cfg.urlCache = nil
        let session = URLSession(configuration: cfg)
        defer { session.finishTasksAndInvalidate() }
        let started = Date()
        do {
            let (data, resp) = try await session.data(for: req)
            let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
            let ms = Int(Date().timeIntervalSince(started) * 1000)
            let reply = PullReply.of(status: status, body: data)
            // Signed out, or another account, while the request was out: what it brought is not this phone's to keep.
            guard SharedSession.read()?.tokenHash == s.tokenHash else {
                NSLog("[WidgetFetch] the session changed during the pull; dropped")
                return
            }
            switch reply {
            case let .records(tag):
                try write(data, SRV_RECS)
                try write(try JSONEncoder().encode(ServerMeta(user: s.user, at: t, tag: tag, serverUrl: s.serverUrl)), SRV_META)
                WidgetCore.forget()
                d?.removeObject(forKey: FETCH_BACKOFF)
                NSLog("[WidgetFetch] records: %d bytes in %d ms", data.count, ms)
            case .unchanged:
                if var m = known, m.belongs(to: s) {
                    m.at = t
                    try write(try JSONEncoder().encode(m), SRV_META)
                }
                d?.removeObject(forKey: FETCH_BACKOFF)
                NSLog("[WidgetFetch] unchanged in %d ms", ms)
            case .refused:
                // This token will not work again (revoked, account deleted): stop asking until the app shares another,
                // and stop drawing what it pulled — the app's own push is drawn until the app runs.
                d?.set(s.tokenHash, forKey: FETCH_REJECTED)
                forgetPulled()
                NSLog("[WidgetFetch] 401: the shared session was refused")
            case let .retryAfter(seconds):
                d?.set(t + seconds, forKey: FETCH_BACKOFF)
                NSLog("[WidgetFetch] status %d (%d bytes): retry in %d s", status, data.count, Int(seconds))
            }
            // A sign-out that landed between the check above and the writes: take them back.
            if SharedSession.read()?.tokenHash != s.tokenHash { forgetPulled() }
        } catch {
            NSLog("[WidgetFetch] request failed: %@", String(describing: type(of: error)))
        }
    }
}

/// Core, in JavaScriptCore: the app's own watchFeed over the stored records, with the app's unsent edits laid over them.
enum WidgetCore {
    enum Failure: Error { case load, exception(String), result }

    /// Core's feed for `today` from a widget_pull reply (or any {recs, shared} JSON) and the app's owed edits ({user,
    /// recs}, or nil). Pure: tools/check-widget-core.sh runs this very function against node's widgetFeedFrom on the
    /// carry-over vectors and a seeded fuzz.
    static func feedJSON(pulled: Data, today: String, owed: Data? = nil) -> Result<Data, Failure> {
        guard let ctx = JSContext() else { return .failure(.load) }
        var thrown: String?
        ctx.exceptionHandler = { _, e in thrown = e?.objectForKeyedSubscript("name")?.toString() ?? "exception" }
        ctx.evaluateScript(WIDGET_CORE_JS)
        guard thrown == nil, let fn = ctx.objectForKeyedSubscript("CalMindCore")?.objectForKeyedSubscript("widgetFeedJSON"),
              !fn.isUndefined else { return .failure(thrown.map { .exception($0) } ?? .load) }
        let out = fn.call(withArguments: [String(decoding: pulled, as: UTF8.self), today,
                                          owed.map { String(decoding: $0, as: UTF8.self) } ?? ""])
        if let t = thrown { return .failure(.exception(t)) }
        guard let s = out?.toString(), out?.isString == true else { return .failure(.result) }
        return .success(Data(s.utf8))
    }

    /// One run at a time in this process. Snapshot, each timeline (one per size and instance) and the configuration
    /// picker all land in guarded() on their own threads; serialised, the second caller gets the first one's memo, the
    /// run marker below can only mean a run that died, and `memo` is never read while another thread writes it.
    private static let lock = NSLock()
    /// One computation per (records, owed edits, day) for the life of this process: a timeline asks for the feed many
    /// times. Read and written only under `lock`.
    nonisolated(unsafe) private static var memo: (key: String, feed: Feed)?
    static func forget() {
        lock.lock()
        memo = nil
        lock.unlock()
    }

    /// This process, as the run marker names it: a killed run's marker names a process that is gone.
    private static let me = "\(getpid()):\(UUID().uuidString)"

    /// What a run marker found in the App Group says. Pure, so check-widget-core.sh runs the table.
    ///  - none: no run in progress;
    ///  - mine: this process's own (it cannot be in progress: runs are serialised here) — cleared;
    ///  - busy: another live widget process is running core right now, started under 2 minutes ago — not a crash;
    ///  - killed: a run that never finished — a process that is gone, a marker too old to be running, or one from a
    ///    build before the marker named its process.
    enum Marker: Equatable { case none, mine, busy, killed }
    static func marker(_ found: Any?, me: String, now: Double, alive: (Int32) -> Bool) -> Marker {
        guard let found else { return .none }
        guard let s = found as? String else { return .killed }
        let parts = s.split(separator: "|", maxSplits: 1).map(String.init)
        guard parts.count == 2, let at = Double(parts[1]) else { return .killed }
        if parts[0] == me { return .mine }
        guard let pid = Int32(parts[0].split(separator: ":").first ?? ""), now - at < 120, now >= at, alive(pid) else { return .killed }
        return .busy
    }

    /// Is a process still there? EPERM means it is, and belongs to someone else.
    static func alive(_ pid: Int32) -> Bool { kill(pid, 0) == 0 || errno == EPERM }

    /// The decoded feed for `today` from the stored records, or nil (none stored, too large, a crash last time, an
    /// exception, a decode failure — each logged by kind, and each leaves the caller on the app's feed).
    static func guarded(today: String, owed: Data? = nil, now: Double = Date().timeIntervalSince1970) -> Feed? {
        guard let data = WidgetFetch.records(), let m = WidgetFetch.meta() else { return nil }
        let owedKey = owed.map { SHA256.hash(data: $0).map { String(format: "%02x", $0) }.joined() } ?? "-"
        let key = "\(m.user)|\(m.serverUrl ?? "")|\(m.tag)|\(data.count)|\(owedKey)|\(today)"
        lock.lock()
        defer { lock.unlock() }
        if let hit = memo, hit.key == key { return hit.feed }
        // Widget extensions live in roughly 30 MB. The records arrive as text and JavaScriptCore holds a few copies.
        guard data.count + (owed?.count ?? 0) <= 4_000_000 else { NSLog("[WidgetCore] skipped: %d bytes", data.count); return nil }
        let d = UserDefaults(suiteName: GROUP_ID)
        if let until = d?.object(forKey: CORE_SKIP) as? Double, now < until { return nil }
        switch marker(d?.object(forKey: CORE_RUNNING), me: me, now: now, alive: alive) {
        case .none, .mine:
            break
        case .busy:
            NSLog("[WidgetCore] another widget process is running core; the app's feed this time")
            return nil
        case .killed:
            // Set before that run and never cleared: it was killed (memory, most likely). Not again for 6 h.
            d?.removeObject(forKey: CORE_RUNNING)
            d?.set(now + 6 * 3600, forKey: CORE_SKIP)
            NSLog("[WidgetCore] the last run did not finish; skipping JavaScriptCore for 6 h")
            return nil
        }
        d?.set("\(me)|\(now)", forKey: CORE_RUNNING)
        let started = Date()
        let result = feedJSON(pulled: data, today: today, owed: owed)
        d?.removeObject(forKey: CORE_RUNNING)
        switch result {
        case let .success(json):
            do {
                let feed = try JSONDecoder().decode(Feed.self, from: json)
                memo = (key, feed)
                NSLog("[WidgetCore] feed for the day in %d ms", Int(Date().timeIntervalSince(started) * 1000))
                return feed
            } catch {
                NSLog("[WidgetCore] decode failed: %@", String(describing: type(of: error)))
                return nil
            }
        case let .failure(f):
            NSLog("[WidgetCore] failed: %@", String(describing: f))
            return nil
        }
    }
}
