import Foundation
import Security
import WidgetKit

/// The signed-in session, handed to the home-screen widget so it can pull its own records (the widget's
/// WidgetFetch.swift reads it). A keychain item in the App Group's access group: iOS counts an app's App Groups among
/// its keychain access groups, so the app and its widget share it with no new entitlement. AfterFirstUnlock: the widget
/// renders while the phone is locked. ThisDeviceOnly: never in a backup or iCloud Keychain.
///
/// Written on every session change (src/watch.ts shareSessionWithWidget, from one effect in store.tsx): sign-in, a
/// restored session, a refreshed token. Cleared on sign-out, a 401, account deletion and local mode — and the widget's
/// stored records and the app's owed edits go with it, so no account's data outlives its session on this phone.
///
/// The item carries this install's nonce, kept in the App Group too: the App Group is deleted with the app and the
/// keychain item is not, so after a reinstall the widget finds no matching nonce and uses no session until the app has
/// run and shared one again (WidgetFetch.swift SharedSession.read).
enum WidgetSession {
  static let group = "group.com.seancheren.calmind"
  static let service = "com.seancheren.calmind.widget-session"
  static let installKey = "widgetSessionInstall"
  /// The widget's pull state (WidgetFetch.swift): when it last asked, its back-off, a refused token's hash.
  static let fetchAt = "widgetFetchAt"
  static let fetchBackoff = "widgetFetchBackoff"
  static let fetchRejected = "widgetFetchRejected"
  static var fetchKeys: [String] { [fetchAt, fetchBackoff, fetchRejected] }
  /// What the widget stored with a session, and the app's owed edits for it.
  static let pulledFiles = ["widget-srv.json", "widget-srv-meta.json"]
  static let owedKey = "widgetOwed"

  private static var base: [String: Any] {
    [kSecClass as String: kSecClassGenericPassword,
     kSecAttrService as String: service,
     kSecAttrAccessGroup as String: group]
  }

  /// True when the item now holds exactly this session. Unchanged sessions write nothing to the keychain, but every
  /// call lifts the widget's back-off and refusal: the app running with this session is proof it works, and a server
  /// that has since gained widget_pull, or a challenge that has passed, should not wait out a back-off.
  @discardableResult
  static func share(serverUrl: String, token: String, user: String) -> Bool {
    let d = UserDefaults(suiteName: group)
    let lifted = d?.object(forKey: fetchBackoff) != nil || d?.object(forKey: fetchRejected) != nil
    d?.removeObject(forKey: fetchBackoff)
    d?.removeObject(forKey: fetchRejected)
    var nonce = d?.string(forKey: installKey)
    if nonce == nil {
      nonce = UUID().uuidString
      d?.set(nonce, forKey: installKey)
    }
    guard let nonce, let data = try? JSONSerialization.data(
      withJSONObject: ["serverUrl": serverUrl, "token": token, "user": user, "install": nonce], options: [.sortedKeys])
    else { return false }
    var read = base
    read[kSecReturnData as String] = true
    read[kSecMatchLimit as String] = kSecMatchLimitOne
    var out: CFTypeRef?
    if SecItemCopyMatching(read as CFDictionary, &out) == errSecSuccess, (out as? Data) == data {
      if lifted { WidgetCenter.shared.reloadAllTimelines() }
      return true
    }
    let attrs: [String: Any] = [kSecValueData as String: data,
                                kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
    var status = SecItemUpdate(base as CFDictionary, attrs as CFDictionary)
    if status == errSecItemNotFound {
      var add = base
      add.merge(attrs) { $1 }
      status = SecItemAdd(add as CFDictionary, nil)
    }
    if status != errSecSuccess { NSLog("[WidgetSession] share: OSStatus %d", status); return false }
    WidgetCenter.shared.reloadAllTimelines()
    return true
  }

  /// Forget the session and every record the widget pulled with it, then redraw from the app's own cache.
  static func clear() {
    let status = SecItemDelete(base as CFDictionary)
    if status != errSecSuccess && status != errSecItemNotFound { NSLog("[WidgetSession] clear: OSStatus %d", status) }
    var removed = status == errSecSuccess
    if let dir = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) {
      for name in pulledFiles {
        if (try? FileManager.default.removeItem(at: dir.appendingPathComponent(name))) != nil { removed = true }
      }
    }
    let d = UserDefaults(suiteName: group)
    for key in fetchKeys { d?.removeObject(forKey: key) }
    if d?.object(forKey: owedKey) != nil { d?.removeObject(forKey: owedKey); removed = true }
    // Signed out with nothing to forget (every launch while signed out) costs no widget reload.
    if removed { WidgetCenter.shared.reloadAllTimelines() }
  }
}

/// The app's edits the server has not had yet, for the widget to lay over its own pull (core watch.ts withOwed): {user,
/// recs}, written by src/watch.ts whenever the set changes, before the push that reloads the widget. Empty recs remove it.
enum WidgetOwed {
  static func set(_ json: String) {
    let d = UserDefaults(suiteName: WidgetSession.group)
    if json.isEmpty { d?.removeObject(forKey: WidgetSession.owedKey) } else { d?.set(Data(json.utf8), forKey: WidgetSession.owedKey) }
  }
}
