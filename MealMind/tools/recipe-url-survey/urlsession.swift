// Recipe-link survey, device half: the corpus fetched with URLSession's default configuration, which is the
// client a native iOS app's fetch() runs on (React Native's networking is NSURLSession; CFNetwork is the same
// stack on macOS). It sends the app's ordinary User-Agent and an Accept header, nothing else: this measures
// what the reader's own device is served, not a disguise. No cookies kept or sent, like the app's deviceReader
// (credentials: 'omit').
//
//   swiftc -O urlsession.swift -o /tmp/urlsession && /tmp/urlsession <corpus.json> <outdir> [id ...]
//
// Writes <outdir>/ns/<id>.body and <id>.hdr, and one JSON line per URL on stdout, the shape fetch.php prints.
import Foundation

let args = CommandLine.arguments
guard args.count >= 3 else { FileHandle.standardError.write("usage: urlsession <corpus.json> <outdir> [id ...]\n".data(using: .utf8)!); exit(2) }
let corpus = try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: args[1]))) as! [[String: Any]]
let dir = URL(fileURLWithPath: args[2]).appendingPathComponent("ns")
try! FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
let only = Set(args.dropFirst(3))
let sem = DispatchSemaphore(value: 0)
let config = URLSessionConfiguration.ephemeral
config.httpShouldSetCookies = false
config.httpCookieAcceptPolicy = .never
let session = URLSession(configuration: config)
for row in corpus {
  let id = row["id"] as! String, u = row["url"] as! String
  if !only.isEmpty && !only.contains(id) { continue }
  var req = URLRequest(url: URL(string: u)!, timeoutInterval: 20)
  req.setValue("text/html,application/xhtml+xml;q=0.9,*/*;q=0.8", forHTTPHeaderField: "Accept")
  let t0 = Date()
  session.dataTask(with: req) { d, r, e in
    let h = r as? HTTPURLResponse
    let status = h?.statusCode ?? 0
    try? (d ?? Data()).write(to: dir.appendingPathComponent("\(id).body"))
    let hdr = (h?.allHeaderFields ?? [:]).map { "\($0.key): \($0.value)" }.joined(separator: "\r\n")
    try? hdr.data(using: .utf8)!.write(to: dir.appendingPathComponent("\(id).hdr"))
    let out: [String: Any] = ["id": id, "variant": "ns", "url": u, "status": status, "ok": (200..<300).contains(status),
      "bytes": d?.count ?? 0, "ms": Int(Date().timeIntervalSince(t0) * 1000), "final": h?.url?.absoluteString ?? u,
      "hops": 0, "retried": false, "error": e?.localizedDescription ?? ""]
    print(String(data: try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys, .withoutEscapingSlashes]), encoding: .utf8)!)
    sem.signal()
  }.resume()
  sem.wait()
}
