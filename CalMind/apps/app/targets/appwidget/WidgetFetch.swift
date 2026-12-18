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
 container, and runs CORE over them — mind-core's watchFeed, bundled into WidgetCore.generated.swift by
 tools/gen-widget-core.mjs and evaluated in JavaScriptCore. No Swift copy of the calendar rule: the widget's feed is the
 app's feed, from the same source, so it cannot disagree with the phone about carry-over or anything else.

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

/// The session the app shared, read from the keychain.
struct SharedSession: Codable {
    let serverUrl: String
    let token: String
    let user: String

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
        return try? JSONDecoder().decode(SharedSession.self, from: data)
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

/// What is known about the stored records: whose they are, when the server last answered, and its tag.
struct ServerMeta: Codable {
    let user: String
    var at: Double
    let tag: String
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

    private static func write(_ data: Data, _ name: String) throws {
        guard let url = container?.appendingPathComponent(name) else { throw CocoaError(.fileNoSuchFile) }
        try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    /// The stored records' `at` when they belong to the signed-in account; nil otherwise (signed out, another
    /// account, never pulled). What pickSource weighs against the app's push.
    static func serverAt(session: SharedSession?) -> Double? {
        guard let s = session, let m = meta(), m.user == s.user, records() != nil else { return nil }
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
        if let m = known, m.user == s.user, records() != nil { body["tag"] = m.tag }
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
            switch status {
            case 200:
                guard let obj = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                      obj["ok"] as? Bool == true, let tag = obj["tag"] as? String else {
                    NSLog("[WidgetFetch] 200 but not a widget_pull reply (%d bytes)", data.count)
                    return
                }
                if obj["unchanged"] as? Bool == true, var m = known, m.user == s.user {
                    m.at = t
                    try write(try JSONEncoder().encode(m), SRV_META)
                    NSLog("[WidgetFetch] unchanged in %d ms", ms)
                } else if obj["recs"] is [Any] {
                    try write(data, SRV_RECS)
                    try write(try JSONEncoder().encode(ServerMeta(user: s.user, at: t, tag: tag)), SRV_META)
                    WidgetCore.forget()
                    NSLog("[WidgetFetch] records: %d bytes in %d ms", data.count, ms)
                }
                d?.removeObject(forKey: FETCH_BACKOFF)
            case 401, 403:
                // This token will not work again: stop asking until the app shares another. What is drawn stays.
                d?.set(s.tokenHash, forKey: FETCH_REJECTED)
                NSLog("[WidgetFetch] %d: the shared session was refused", status)
            case 400:
                let unknown = ((try? JSONSerialization.jsonObject(with: data)) as? [String: Any])?["error"] as? String == "unknown action"
                d?.set(t + (unknown ? 86_400 : 1_800), forKey: FETCH_BACKOFF)
                NSLog("[WidgetFetch] 400 (server without widget_pull: %@)", unknown ? "yes" : "no")
            default:
                if status >= 500 { d?.set(t + 1_800, forKey: FETCH_BACKOFF) }
                NSLog("[WidgetFetch] status %d", status)
            }
        } catch {
            NSLog("[WidgetFetch] request failed: %@", String(describing: type(of: error)))
        }
    }
}

/// Core, in JavaScriptCore: the app's own watchFeed over the stored records.
enum WidgetCore {
    enum Failure: Error { case load, exception(String), result }

    /// Core's feed for `today` from a widget_pull reply (or any {recs, shared} JSON). Pure: tools/check-widget-core.sh
    /// runs this very function against node's watchFeed on the carry-over vectors and a seeded fuzz.
    static func feedJSON(pulled: Data, today: String) -> Result<Data, Failure> {
        guard let ctx = JSContext() else { return .failure(.load) }
        var thrown: String?
        ctx.exceptionHandler = { _, e in thrown = e?.objectForKeyedSubscript("name")?.toString() ?? "exception" }
        ctx.evaluateScript(WIDGET_CORE_JS)
        guard thrown == nil, let fn = ctx.objectForKeyedSubscript("CalMindCore")?.objectForKeyedSubscript("widgetFeedJSON"),
              !fn.isUndefined else { return .failure(thrown.map { .exception($0) } ?? .load) }
        let out = fn.call(withArguments: [String(decoding: pulled, as: UTF8.self), today])
        if let t = thrown { return .failure(.exception(t)) }
        guard let s = out?.toString(), out?.isString == true else { return .failure(.result) }
        return .success(Data(s.utf8))
    }

    /// One computation per (records, day) for the life of this process: a timeline asks for the feed many times.
    nonisolated(unsafe) private static var memo: (key: String, feed: Feed)?
    static func forget() { memo = nil }

    /// The decoded feed for `today` from the stored records, or nil (none stored, too large, a crash last time, an
    /// exception, a decode failure — each logged by kind, and each leaves the caller on the app's feed).
    static func guarded(today: String, now: Double = Date().timeIntervalSince1970) -> Feed? {
        guard let data = WidgetFetch.records(), let m = WidgetFetch.meta() else { return nil }
        let key = "\(m.user)|\(m.tag)|\(data.count)|\(today)"
        if let hit = memo, hit.key == key { return hit.feed }
        // Widget extensions live in roughly 30 MB. The records arrive as text and JavaScriptCore holds a few copies.
        guard data.count <= 4_000_000 else { NSLog("[WidgetCore] skipped: %d bytes", data.count); return nil }
        let d = UserDefaults(suiteName: GROUP_ID)
        if let until = d?.object(forKey: CORE_SKIP) as? Double, now < until { return nil }
        if d?.object(forKey: CORE_RUNNING) != nil {
            // Set before the last run and never cleared: that run was killed (memory, most likely). Not again for 6 h.
            d?.removeObject(forKey: CORE_RUNNING)
            d?.set(now + 6 * 3600, forKey: CORE_SKIP)
            NSLog("[WidgetCore] the last run did not finish; skipping JavaScriptCore for 6 h")
            return nil
        }
        d?.set(now, forKey: CORE_RUNNING)
        let started = Date()
        let result = feedJSON(pulled: data, today: today)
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
