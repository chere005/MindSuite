//  The shared file on this device's disk: read it, write it only over what was
//  read, and hand over iCloud's conflict versions. Foundation only, so
//  `npm run test:document` can run it on a Mac against a folder of its own.

import Foundation

enum SharedDocument {
  /// The file is there, or may be, and could not be read. Thrown, never nil.
  struct Unread: LocalizedError {
    let why: String
    var errorDescription: String? { "The shared file could not be read: \(why)" }
  }

  enum Wrote: String { case ok, moved, failed }

  /// What bytes that are not text are read as: no ledger, so core calls the file damaged.
  static let notText = "\u{FFFD}"

  /// The file's text, or nil when there is neither a file nor its placeholder
  /// (`readListed` decides what that means).
  ///
  /// Everything else that goes wrong is thrown (not downloaded, no
  /// coordination, the disk): core writes this device's ledger only over a
  /// file it has read or one that does not exist.
  static func read(_ url: URL) throws -> String? {
    var result: Result<String?, Error>?
    var failure: NSError?
    NSFileCoordinator().coordinate(readingItemAt: url, options: [], error: &failure) { ready in
      result = Result { try held(ready, named: url) }
    }
    if let failure { throw Unread(why: failure.localizedDescription) }
    guard let result else { throw Unread(why: "no answer") }
    return try result.get()
  }

  /// Inside a coordination: the text at `path` now.
  private static func held(_ path: URL, named url: URL) throws -> String? {
    do {
      return String(data: try Data(contentsOf: path), encoding: .utf8) ?? notText
    } catch let error as CocoaError where error.code == .fileReadNoSuchFile || error.code == .fileNoSuchFile {
      let waiting = url.deletingLastPathComponent().appendingPathComponent(".\(url.lastPathComponent).icloud")
      if FileManager.default.fileExists(atPath: waiting.path) { throw Unread(why: "not downloaded") }
      return nil
    } catch {
      throw Unread(why: error.localizedDescription)
    }
  }

  /// Replace the file, if it still holds `base` (nil: if there is still none).
  ///
  /// The comparison and the replacement are one coordinated write, so iCloud
  /// cannot put another device's file there in between. `.forMerging`, not
  /// `.forReplacing`: what is written was made from what the file held, and
  /// Apple reserves the other for putting a different file in its place.
  static func write(_ url: URL, _ value: String, over base: String?) -> Wrote {
    var wrote = Wrote.failed
    var failure: NSError?
    NSFileCoordinator().coordinate(writingItemAt: url, options: .forMerging, error: &failure) { target in
      do {
        // Byte for byte: Swift calls two spellings of one accented letter equal.
        guard try held(target, named: url).map({ Data($0.utf8) }) == base.map({ Data($0.utf8) }) else { wrote = .moved; return }
        try value.write(to: target, atomically: true, encoding: .utf8)
        wrote = .ok
      } catch { /* not read or not written: failed */ }
    }
    return failure == nil ? wrote : .failed
  }

  /// What other devices wrote at the same moment and iCloud set aside. One that
  /// cannot be read now stays unresolved, so a later read offers it again.
  static func conflicts(_ url: URL) -> [(NSFileVersion, String)] {
    (NSFileVersion.unresolvedConflictVersionsOfItem(at: url) ?? []).compactMap { version in
      var text: String?
      NSFileCoordinator().coordinate(readingItemAt: version.url, options: [], error: nil) { ready in
        if let data = try? Data(contentsOf: ready) { text = String(data: data, encoding: .utf8) ?? notText }
      }
      return text.map { (version, $0) }
    }
  }

  /// These and no others: one that has come since has not been merged.
  static func settle(_ url: URL, _ versions: [NSFileVersion]) {
    guard !versions.isEmpty else { return }
    NSFileCoordinator().coordinate(writingItemAt: url, options: .forMerging, error: nil) { _ in
      for version in versions {
        version.isResolved = true
        try? version.remove()
      }
    }
  }
}
