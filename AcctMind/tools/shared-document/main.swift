// SharedDocument.swift on a real disk: what is read, and that a write lands only over the text it names.
// Conflict versions are iCloud's to make, so only their absence is checked here.
import Foundation

let folder = FileManager.default.temporaryDirectory.appendingPathComponent("acct-document-\(UUID().uuidString)", isDirectory: true)
try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
let url = folder.appendingPathComponent("store.json")
var failed = 0
func check(_ what: String, _ ok: Bool) {
  print(ok ? "  ok   \(what)" : "  FAIL \(what)")
  if !ok { failed += 1 }
}
func onDisk() -> Data? { try? Data(contentsOf: url) }
func put(_ data: Data) { try! data.write(to: url) }
func refuses() -> Bool { do { _ = try SharedDocument.read(url); return false } catch { return true } }

check("no file reads as none", try SharedDocument.read(url) == nil)
check("a write over a file that is not there is refused", SharedDocument.write(url, "mine", over: "theirs") == .moved && onDisk() == nil)
check("the first file is written over none", SharedDocument.write(url, "one", over: nil) == .ok)
check("and reads back", try SharedDocument.read(url) == "one")
check("a file that came since is not written over", SharedDocument.write(url, "two", over: nil) == .moved && onDisk() == Data("one".utf8))
check("the text it was planned from is", SharedDocument.write(url, "two", over: "one") == .ok && onDisk() == Data("two".utf8))
put(Data("caf\u{E9}".utf8))
check("another spelling of the same letters is another text", SharedDocument.write(url, "x", over: "cafe\u{301}") == .moved)
put(Data([0xFF, 0xC3]))
check("bytes that are not text read as damaged", try SharedDocument.read(url) == SharedDocument.notText)
check("and are replaced only by a write that names them", SharedDocument.write(url, "x", over: "caf\u{E9}") == .moved && SharedDocument.write(url, "x", over: SharedDocument.notText) == .ok)
try FileManager.default.removeItem(at: url)
FileManager.default.createFile(atPath: folder.appendingPathComponent(".store.json.icloud").path, contents: Data())
check("one that is not downloaded is an error, and not written over", refuses() && SharedDocument.write(url, "x", over: nil) == .failed && onDisk() == nil)
check("a file nobody else wrote has no copies", SharedDocument.conflicts(url).isEmpty)
SharedDocument.settle(url, [])

try? FileManager.default.removeItem(at: folder)
exit(failed == 0 ? 0 : 1)
