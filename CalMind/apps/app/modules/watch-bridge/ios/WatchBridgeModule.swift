import BackgroundTasks
import ExpoModulesCore
import UIKit
import WatchConnectivity
import WidgetKit

/**
 The JS side calls WatchBridge.push(json) after every store change (src/watch.ts);
 this keeps the latest list and ships it as the application context — the suite's
 phone→watch pattern: the watch always gets the newest full list, never a queue.

 The RETURN path (the owner's reversal of the read-only rule, 2026-08-09): the watch
 queues {tick: id} as transferUserInfo — it survives the phone being away — and
 it lands here as an "onTick" event. JS applies it through the same
 reminderToggle the phone's own tap uses, so repeats roll, sync runs, and the
 next push closes the loop by refreshing the watch. Two-device conflicts keep
 the suite's existing rule: last writer wins through the ordinary store.
 */
public class WatchBridgeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("WatchBridge")

    Events("onTick", "onWantFresh", "onPushToken")

    OnCreate {
      WatchSession.shared.activate()
      WatchSession.shared.onTick = { [weak self] id in
        self?.sendEvent("onTick", ["id": id])
      }
      // The wrist or the system asking for a server-fresh list while this app is suspended (see WatchSession.wantFresh
      // and BackgroundRefresh): JS runs its ordinary sync, whose push answers the watch and reloads the widgets, then
      // releases `hold`. A cold launch for the same reason needs no event: the store's boot sync does exactly that.
      WatchSession.shared.onWantFresh = { [weak self] hold, why in
        self?.sendEvent("onWantFresh", ["hold": hold, "why": why])
      }
      PushToken.onChange = { [weak self] in
        self?.sendEvent("onPushToken", [:])
      }
    }

    /// This install's APNs token and the environment its provisioning profile names, for push_register (JS store.tsx);
    /// nil until iOS has handed one over (registration starts at launch: WatchBridgeAppDelegate).
    Function("pushToken") { () -> [String: String]? in
      guard let token = PushToken.current else { return nil }
      return ["token": token, "env": PushToken.environment]
    }

    /// `complication`: the feed's complication slice changed (core watchpush.ts), so the watch face is worth one of the
    /// day's complication transfers, which wake the watch to redraw it; otherwise the context waits for the watch app.
    Function("push") { (json: String, complication: Bool) in
      WatchSession.shared.push(json: json, complication: complication)
    }

    /// Keep this app running for up to `seconds` after it leaves the screen (an edit's push still in flight, a wrist
    /// waiting on a sync). Returns the hold to release; it also ends on its own when the time is up.
    Function("holdAwake") { (name: String, seconds: Double) -> Int in
      Awake.hold(name, seconds: seconds)
    }

    Function("release") { (hold: Int) in
      Awake.release(hold)
    }

    /// The session the home-screen widget pulls its own records with (WidgetSession.swift); clear on sign-out.
    Function("shareWidgetSession") { (serverUrl: String, token: String, user: String) -> Bool in
      WidgetSession.share(serverUrl: serverUrl, token: token, user: user)
    }

    Function("clearWidgetSession") { () in
      WidgetSession.clear()
    }

    /// The edits not yet on the server, {user, recs} ("" for none), for the widget to lay over its own pull.
    Function("setWidgetOwed") { (json: String) in
      WidgetOwed.set(json)
    }

    /// The widget's queued check-offs, handed to JS to apply through the
    /// same toggle as everything else. Returns and clears in one step.
    Function("drainWidgetTicks") { () -> [String] in
      WatchSession.drainWidgetTicks()
    }

    /// The watch's check-offs, queued durably as they arrive (see
    /// WatchSession.enqueueTick) and handed over once JS has a loaded store.
    Function("drainWatchTicks") { () -> [String] in
      WatchSession.drainWatchTicks()
    }

    /// Which calendars the widgets are set to — the UNION of every
    /// instance's selection (the owner's word, 2026-08-19), each written into the
    /// App Group as its widget renders, because a WidgetKit configuration is
    /// private to its own instance and there is no API that hands it to the
    /// containing app. Before the union, two differently-configured widgets
    /// overwrote one shared key and the watch mirrored whichever rendered
    /// last — an extra widget could silently HIDE a calendar from the wrist.
    /// A union can only add. Empty when no widget has ever rendered — which
    /// reads as "all calendars", the same as an empty selection.
    Function("widgetCalendars") { () -> [String] in
      let store = UserDefaults(suiteName: "group.com.seancheren.calmind")
      let sets = (store?.dictionary(forKey: "widgetCalSets") as? [String: [String: Any]]) ?? [:]
      return unionWidgetSelections(sets, legacy: store?.stringArray(forKey: "widgetCalendars"),
                                   now: Date().timeIntervalSince1970)
    }
  }
}

/// The union rule, pure so tools/check-widget-feed.sh can run it against the
/// writer in HomeWidget.swift — the same seam-checker arrangement every other
/// cross-process rule here lives under.
///
///  - Entries older than 48 hours are a DELETED widget's ghost, not a voice:
///    live instances re-render at least daily (the midnight timeline), so a
///    stale stamp means nobody holds that configuration any more. The ghost's
///    only possible sin while it lasts is showing EXTRA calendars — the union
///    can never hide one, which is the property the owner asked for.
///  - Any fresh EMPTY selection means that widget shows every calendar, so
///    the union is every calendar — said as [], the rule the watch and the
///    widget already share.
///  - Sorted, because the phone's moved-detector compares stringified lists
///    and a dictionary's iteration order is noise, not a configuration
///    change.
///  - No fresh entries at all falls back to the legacy single-selection key,
///    so the first launch after this update mirrors yesterday's selection
///    rather than nothing while the widgets wake up and write theirs.
func unionWidgetSelections(_ sets: [String: [String: Any]], legacy: [String]?, now: Double) -> [String] {
  let fresh = sets.values.filter { ((($0["at"] as? Double)) ?? 0) > now - 48 * 3600 }
  if fresh.isEmpty { return legacy ?? [] }
  var out = Set<String>()
  for entry in fresh {
    let cals = (entry["cals"] as? [String]) ?? []
    if cals.isEmpty { return [] }
    out.formUnion(cals)
  }
  return out.sorted()
}

/// Owns the WCSession: activates once, remembers the latest list, and re-sends on
/// (re)activation so a push made while the session was cold still arrives.
final class WatchSession: NSObject, WCSessionDelegate {
  static let shared = WatchSession()
  /// `pending` and `pendingComplication` are touched only on this queue. push() is called from the Expo module's JS
  /// queue and from WCSession's delegate queue (reachability, activation); unserialized, one thread could clear the
  /// other's newer list or reset the complication flag while the other was deciding a transfer.
  private let queue = DispatchQueue(label: "com.seancheren.calmind.watchsession")
  private var pending: String?
  private var pendingComplication = false
  private var activated = false
  var onTick: ((String) -> Void)?
  /// (hold, why): JS should sync now and release the hold when done. Nil until JS has loaded the module.
  var onWantFresh: ((Int, String) -> Void)?

  /// Idempotent: called at launch by WatchBridgeAppDelegate (so a watch message that woke this app finds a delegate
  /// before JS loads) and again when JS loads the module.
  func activate() {
    guard WCSession.isSupported(), !activated else { return }
    activated = true
    WCSession.default.delegate = self
    WCSession.default.activate()
  }

  /// Ask JS for a sync now, holding the app awake for it. A process woken in the background (a watch message, a
  /// background refresh) runs only while something holds it; 25 s is inside the system's budget for both.
  func wantFresh(_ why: String, done: ((Bool) -> Void)? = nil) {
    DispatchQueue.main.async {
      let hold = Awake.hold("CalMind \(why)", seconds: 25, ended: done)
      if let send = self.onWantFresh {
        send(hold, why)
      }
      // No JS yet: this is a cold launch, and the store's boot sync is the sync. The hold keeps it alive meanwhile.
    }
  }

  /// From any thread: queued in order onto `queue`, so pushes land in the order JS made them.
  func push(json: String, complication: Bool = false) {
    queue.async { self.pushOnQueue(json: json, complication: complication) }
  }

  /// The list being held for a retry, if any, re-pushed: from the delegate's callbacks.
  private func retryPending() {
    queue.async { if let json = self.pending { self.pushOnQueue(json: json, complication: false) } }
  }

  private func pushOnQueue(json: String, complication: Bool) {
    dispatchPrecondition(condition: .onQueue(queue))
    pending = json
    if complication { pendingComplication = true }
    // The PHONE's home-screen widget reads this, and until now nothing wrote
    // it. HomeWidget.swift reads "watchlist.json" out of the App Group, and
    // the only writer of that key was WatchStore.swift — which runs on the
    // WATCH, writing the watch's own container on a different device. So the
    // complication had data and the phone widget never could: it showed its
    // waiting state forever, however many times the app was opened.
    //
    // The target's own config comment said "written by WatchBridge on every
    // store change". It was not. A comment describing a thing nobody
    // implemented reads exactly like a thing that works.
    //
    // Written FIRST and unconditionally: the widget's data must not depend on
    // whether a watch is paired, activated or reachable — every guard below
    // this point is about WCSession, and a phone with no watch at all should
    // still fill its widget.
    Self.cacheForWidget(json)

    guard WCSession.isSupported() else {
      NSLog("[WatchBridge] WCSession not supported on this device")
      return
    }
    let s = WCSession.default
    guard s.activationState == .activated else {
      NSLog("[WatchBridge] not activated yet (state=%d) — holding %d bytes", s.activationState.rawValue, json.count)
      return
    }
    // The three preconditions WCSession enforces before it will carry
    // anything. A sideloaded watch app (devicectl straight to the wrist,
    // which is how this one got there) is the case where isWatchAppInstalled
    // comes back false while everything LOOKS right — pairing fine, both
    // apps open, and no delivery. Say which one is false.
    NSLog("[WatchBridge] paired=%@ watchAppInstalled=%@ reachable=%@ bytes=%d",
          s.isPaired ? "yes" : "NO",
          s.isWatchAppInstalled ? "yes" : "NO",
          s.isReachable ? "yes" : "no",
          json.count)
    // Whether the feed carries events at all, without putting the owner's data in
    // a log: an empty array is a distinct substring. 'No events on the watch'
    // is either the phone sending none or the watch not drawing them, and
    // those have opposite fixes.
    NSLog("[WatchBridge] events empty=%@", json.contains("\"events\":[]") ? "YES" : "no")
    // updateApplicationContext is OPPORTUNISTIC: the system delivers it when
    // it likes, which on a real wrist is often minutes — the "watch is slow
    // to update" the owner saw. When the watch app is open (reachable) the list
    // also goes as a live message, which lands at once; the context still
    // follows for every launch after this one.
    if s.isReachable {
      s.sendMessage(["list": json], replyHandler: nil) { error in
        NSLog("[WatchBridge] live send failed (context still queued): %@", String(describing: error))
      }
    }
    // The watch FACE: a complication transfer is the one WatchConnectivity delivery that wakes the watch app in the
    // background (its .backgroundTask(.watchConnectivity) takes it and reloads the complication), and there are about
    // 50 a day. Spent only when what the face draws changed (core watchpush.ts decides that) and only while a CalMind
    // complication is on the face; otherwise the context below reaches it when the watch app next runs.
    if pendingComplication && shouldTransferComplication(enabled: s.isComplicationEnabled,
                                                         remaining: s.remainingComplicationUserInfoTransfers,
                                                         reachable: s.isReachable) {
      s.transferCurrentComplicationUserInfo(["list": json])
      NSLog("[WatchBridge] complication transfer queued (%d left today)", s.remainingComplicationUserInfoTransfers)
    }
    pendingComplication = false
    do {
      try s.updateApplicationContext(["list": json])
      pending = nil
      NSLog("[WatchBridge] context delivered")
    } catch {
      // Failure was a silent `try?` here while the owner spent a day on 'my watch
      // is not syncing' — the .catch(() => {}) pattern in Swift form. The
      // list stays in `pending`; reachability and re-activation both retry
      // it, and the log finally says what happened.
      NSLog("[WatchBridge] updateApplicationContext failed: %@", String(describing: error))
    }
  }

  /// The watch coming into range is the moment a failed push becomes
  /// possible again — retry the one we are holding.
  func sessionReachabilityDidChange(_ session: WCSession) {
    retryPending()
  }

  func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
    if let error { NSLog("[WatchBridge] activation failed: %@", String(describing: error)) }
    retryPending()
  }

  /// The watch's queued ticks arrive here — including a batch at once if the
  /// phone was away a while. Main queue: the handler reaches React state.
  func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
    receiveTick(userInfo)
  }

  /// The live path for a tick, used when the phone is reachable — and the
  /// watch asking for the newest list when it opens.
  func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
    receiveTick(message)
  }

  func session(_ session: WCSession, didReceiveMessage message: [String: Any],
               replyHandler: @escaping ([String: Any]) -> Void) {
    if message["want"] as? String == "list" {
      // Answered from the App Group cache, so the watch gets the newest list
      // even when the JS side has not pushed since this process started.
      let d = UserDefaults(suiteName: "group.com.seancheren.calmind")
      if let data = d?.data(forKey: "watchlist.json"), let json = String(data: data, encoding: .utf8) {
        replyHandler(["list": json])
      } else {
        replyHandler([:])
      }
      // …and then made SERVER-fresh: the cache is only as new as this phone's last sync, which with the app suspended
      // can be hours old while the change was made in MindSuite a minute ago. This message woke the app; sync now, and
      // the push that follows reaches the open watch app live (it is reachable: it just asked) and reloads the widgets.
      wantFresh("watch")
      return
    }
    receiveTick(message)
    replyHandler([:])
  }

  /// Queue first, THEN nudge JS. The tick used to exist only as the event —
  /// delivered once by the OS, and dropped by JS if the store had not loaded
  /// yet (a cold launch), which is the widget's bug in the watch's clothes.
  private func receiveTick(_ payload: [String: Any]) {
    guard let id = payload["tick"] as? String else { return }
    guard Self.enqueueTick(id, token: payload["tok"] as? String) else { return }
    DispatchQueue.main.async { self.onTick?(id) }
  }

  func sessionDidBecomeInactive(_ session: WCSession) {}

  func sessionDidDeactivate(_ session: WCSession) {
    session.activate()
  }
}

/**
 The home-screen widget's check-offs.

 The widget is its own process and cannot reach the store, so a tap queues
 the id in the shared App Group and the app drains it here on foreground.
 Same destination as a watch tick: reminderToggle, so repeats roll and sync
 runs exactly as a tap in the app would.

 Drained ATOMICALLY — read and clear together — so a tick cannot be applied
 twice if the app is foregrounded twice in quick succession, and cannot be
 lost between the read and the clear.
 */
extension WatchSession {
  private static let tickLock = NSLock()
  private static let watchTicksKey = "pendingWatchTicks"
  private static let seenTokensKey = "seenWatchTickTokens"

  /// Append one watch tick to the durable queue. The watch sends a tick live
  /// when the phone is reachable and falls back to transferUserInfo when that
  /// fails, so the same tick can in rare cases arrive twice — and a repeat
  /// ticked twice rolls twice. The token makes the second one a no-op.
  /// Returns false for a duplicate.
  static func enqueueTick(_ id: String, token: String?) -> Bool {
    tickLock.lock(); defer { tickLock.unlock() }
    let d = UserDefaults(suiteName: "group.com.seancheren.calmind")
    if let token {
      var seen = d?.stringArray(forKey: seenTokensKey) ?? []
      if seen.contains(token) { return false }
      seen.append(token)
      d?.set(Array(seen.suffix(200)), forKey: seenTokensKey)
    }
    var q = d?.stringArray(forKey: watchTicksKey) ?? []
    q.append(id)
    d?.set(q, forKey: watchTicksKey)
    return true
  }

  static func drainWatchTicks() -> [String] {
    tickLock.lock(); defer { tickLock.unlock() }
    let d = UserDefaults(suiteName: "group.com.seancheren.calmind")
    let q = d?.stringArray(forKey: watchTicksKey) ?? []
    if !q.isEmpty { d?.removeObject(forKey: watchTicksKey) }
    return q
  }

  static func drainWidgetTicks() -> [String] {
    let d = UserDefaults(suiteName: "group.com.seancheren.calmind")
    let ticks = d?.stringArray(forKey: "pendingTicks") ?? []
    if !ticks.isEmpty {
      d?.removeObject(forKey: "pendingTicks")
      // Their tick times too: left behind, an id ticked again later (a repeat
      // that rolled back onto the list) inherited an old time and vanished
      // from the widget instantly instead of after the grace.
      d?.removeObject(forKey: "pendingTickTimes")
      // The queued ticks are gone, so the widget's own "already ticked" list
      // is stale — the app owns those rows now. Ask for a redraw so the
      // widget does not keep showing a tick it has already handed over.
      WidgetCenter.shared.reloadAllTimelines()
    }
    return ticks
  }

  /// The phone-side write of the cache the home-screen widget reads, plus the
  /// nudge that makes it redraw. Both halves are needed: WidgetKit will not
  /// re-read the group on its own schedule quickly enough to feel connected
  /// to the app, and a widget that updates an hour later reads as broken.
  static func cacheForWidget(_ json: String) {
    guard let d = UserDefaults(suiteName: "group.com.seancheren.calmind") else {
      NSLog("[WatchBridge] no App Group — the widget cannot be fed")
      return
    }
    d.set(Data(json.utf8), forKey: "watchlist.json")
    WidgetCenter.shared.reloadAllTimelines()
  }
}

/// The complication budget rule, pure so tools/check-widget-feed.sh can run it: spend a transfer only while a CalMind
/// complication is on the face and the day's budget is not spent. When the watch app is open (reachable) the live
/// message has already delivered the list and its take() reloaded the face, so a transfer would waste one of the 50.
func shouldTransferComplication(enabled: Bool, remaining: Int, reachable: Bool) -> Bool {
  enabled && remaining > 0 && !reachable
}

/**
 Background holds: UIApplication background tasks with an id JS can name. A hold ends when released, when its time is
 up, or when the system expires it, whichever is first, and `ended` (if any) hears whether it was released in time.
 begin/end run on the main queue; hold() itself returns at once from any thread (never main.sync from the JS thread).
 */
enum Awake {
  private static let lock = NSLock()
  nonisolated(unsafe) private static var next = 0
  nonisolated(unsafe) private static var tasks: [Int: UIBackgroundTaskIdentifier] = [:]
  nonisolated(unsafe) private static var done: [Int: (Bool) -> Void] = [:]
  nonisolated(unsafe) private static var gone = Set<Int>()

  @discardableResult
  static func hold(_ name: String, seconds: Double, ended: ((Bool) -> Void)? = nil) -> Int {
    lock.lock(); next += 1; let id = next; if let ended { done[id] = ended }; lock.unlock()
    DispatchQueue.main.async {
      lock.lock(); let already = gone.contains(id); lock.unlock()
      if already { return }
      let task = UIApplication.shared.beginBackgroundTask(withName: name) { finish(id, ok: false) }
      lock.lock(); tasks[id] = task; lock.unlock()
      DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { finish(id, ok: true) }
    }
    return id
  }

  static func release(_ id: Int) { finish(id, ok: true) }

  private static func finish(_ id: Int, ok: Bool) {
    DispatchQueue.main.async {
      lock.lock()
      if gone.contains(id) { lock.unlock(); return }
      gone.insert(id)
      let task = tasks.removeValue(forKey: id)
      let cb = done.removeValue(forKey: id)
      lock.unlock()
      cb?(ok)
      if let task, task != .invalid { UIApplication.shared.endBackgroundTask(task) }
    }
  }
}

/**
 The floor for a phone that is never opened: a BGAppRefreshTask (identifier in Info.plist BGTaskSchedulerPermittedIdentifiers,
 UIBackgroundModes fetch) asked for every 15 minutes, at the system's discretion. It runs the same sync JS runs in the
 foreground, so a change made in MindSuite reaches the home-screen widget and the watch's cache without the app opened.
 */
enum BackgroundRefresh {
  static let id = "com.seancheren.calmind.refresh"

  static func register() {
    BGTaskScheduler.shared.register(forTaskWithIdentifier: id, using: nil) { task in
      guard let task = task as? BGAppRefreshTask else { task.setTaskCompleted(success: false); return }
      schedule()
      var completed = false
      let complete = { (ok: Bool) in
        DispatchQueue.main.async {
          if completed { return }
          completed = true
          task.setTaskCompleted(success: ok)
        }
      }
      task.expirationHandler = { complete(false) }
      WatchSession.shared.wantFresh("refresh", done: complete)
    }
  }

  static func schedule() {
    let req = BGAppRefreshTaskRequest(identifier: id)
    req.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
    do { try BGTaskScheduler.shared.submit(req) }
    catch { NSLog("[WatchBridge] background refresh not scheduled: %@", String(describing: error)) }
  }
}

/**
 The APNs device token for the server's wake-up push (server/lib/push.php). A background push (content-available, no
 alert) needs no permission prompt, only the aps-environment entitlement and the remote-notification background mode
 (app.json). Kept in memory and in UserDefaults, so JS can read it whenever it loads.
 */
enum PushToken {
  private static let key = "apnsDeviceToken"
  private static let lock = NSLock()
  nonisolated(unsafe) static var onChange: (() -> Void)?

  static var current: String? {
    UserDefaults.standard.string(forKey: key)
  }

  static func store(_ data: Data) {
    let hex = data.map { String(format: "%02x", $0) }.joined()
    lock.lock(); let changed = UserDefaults.standard.string(forKey: key) != hex; lock.unlock()
    UserDefaults.standard.set(hex, forKey: key)
    NSLog("[WatchBridge] APNs token %@ (%@)", changed ? "new" : "unchanged", environment)
    if changed { DispatchQueue.main.async { onChange?() } }
  }

  /// Which APNs the server must use for this token: what the embedded provisioning profile's aps-environment names
  /// (development = sandbox). No profile (the simulator) is sandbox; an unreadable one is production, the App Store's.
  static let environment: String = {
    guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision") else { return "sandbox" }
    return apsEnvironment(profile: (try? Data(contentsOf: url)) ?? Data()) == "development" ? "sandbox" : "production"
  }()
}

/// The aps-environment entitlement out of a provisioning profile: a CMS envelope around a plain XML plist, so the plist
/// is cut out by its markers rather than by verifying the signature (iOS already did that to install the app).
func apsEnvironment(profile: Data) -> String? {
  guard let start = profile.range(of: Data("<?xml".utf8)),
        let end = profile.range(of: Data("</plist>".utf8), in: start.lowerBound..<profile.endIndex) else { return nil }
  let plist = profile.subdata(in: start.lowerBound..<end.upperBound)
  guard let dict = try? PropertyListSerialization.propertyList(from: plist, format: nil) as? [String: Any],
        let ents = dict["Entitlements"] as? [String: Any] else { return nil }
  return ents["aps-environment"] as? String
}

/// Launch-time wiring: WatchConnectivity before JS (a watch's message can be what launched this process), the
/// background refresh, whose registration must happen before launch finishes, and APNs registration for the server's
/// wake-up push.
public class WatchBridgeAppDelegate: ExpoAppDelegateSubscriber {
  public func application(_ application: UIApplication,
                          didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    WatchSession.shared.activate()
    BackgroundRefresh.register()
    application.registerForRemoteNotifications()
    return true
  }

  public func applicationDidEnterBackground(_ application: UIApplication) {
    BackgroundRefresh.schedule()
  }

  public func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
    PushToken.store(deviceToken)
  }

  public func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
    NSLog("[WatchBridge] APNs registration failed: %@", String(describing: error))
  }

  /// A background fetch launch: the legacy UIBackgroundModes `fetch` entry point. iOS calls BGAppRefreshTask instead
  /// once that is registered (BackgroundRefresh), but the simulator delivers `simctl push` of a background push this
  /// way, so it takes the same path as the push itself and the simulator run exercises it.
  public func application(_ application: UIApplication,
                          performFetchWithCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void) {
    NSLog("[WatchBridge] background fetch launch (state=%d)", application.applicationState.rawValue)
    WatchSession.shared.wantFresh("fetch") { ok in
      NSLog("[WatchBridge] background fetch answered: %@", ok ? "synced" : "timed out")
      completionHandler(ok ? .newData : .failed)
    }
  }

  /// The server's wake-up push: another device changed the store. Sync (JS, the same syncNow as the foreground) so the
  /// push that follows feeds the widget and the watch, then tell iOS how it went, inside its ~30 s budget.
  public func application(_ application: UIApplication, didReceiveRemoteNotification userInfo: [AnyHashable: Any],
                          fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void) {
    NSLog("[WatchBridge] wake-up push received (state=%d)", application.applicationState.rawValue)
    WatchSession.shared.wantFresh("push") { ok in
      NSLog("[WatchBridge] wake-up push answered: %@", ok ? "synced" : "timed out")
      completionHandler(ok ? .newData : .failed)
    }
  }
}
