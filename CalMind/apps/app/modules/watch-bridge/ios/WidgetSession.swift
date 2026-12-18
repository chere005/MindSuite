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
/// stored records go with it, so no account's data outlives its session on this phone.
enum WidgetSession {
  static let group = "group.com.seancheren.calmind"
  static let service = "com.seancheren.calmind.widget-session"

  private static var base: [String: Any] {
    [kSecClass as String: kSecClassGenericPassword,
     kSecAttrService as String: service,
     kSecAttrAccessGroup as String: group]
  }

  /// True when the item now holds exactly this session. Unchanged sessions write nothing.
  @discardableResult
  static func share(serverUrl: String, token: String, user: String) -> Bool {
    guard let data = try? JSONSerialization.data(withJSONObject: ["serverUrl": serverUrl, "token": token, "user": user],
                                                options: [.sortedKeys]) else { return false }
    var read = base
    read[kSecReturnData as String] = true
    read[kSecMatchLimit as String] = kSecMatchLimitOne
    var out: CFTypeRef?
    if SecItemCopyMatching(read as CFDictionary, &out) == errSecSuccess, (out as? Data) == data { return true }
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
      for name in ["widget-srv.json", "widget-srv-meta.json"] {
        if (try? FileManager.default.removeItem(at: dir.appendingPathComponent(name))) != nil { removed = true }
      }
    }
    let d = UserDefaults(suiteName: group)
    for key in ["widgetFetchAt", "widgetFetchBackoff", "widgetFetchRejected"] { d?.removeObject(forKey: key) }
    // Signed out with nothing to forget (every launch while signed out) costs no widget reload.
    if removed { WidgetCenter.shared.reloadAllTimelines() }
  }
}
