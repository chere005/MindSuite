import ExpoModulesCore
import WebKit

public final class TaskBoardModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TaskBoard")

    View(TaskBoardView.self) {
      Events("onBoardState")
      Prop("board") { (view: TaskBoardView, session: BoardSession) in
        view.open(session)
      }
    }
  }
}

struct BoardSession: Record {
  @Field var url: String = ""
  @Field var cookieName: String = ""
  @Field var token: String = ""
}

struct BoardLocation {
  let url: URL
  let host: String
  let port: Int
  let path: String

  init?(_ value: String) {
    guard let url = URL(string: value), let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
      parts.scheme == "https", let host = parts.host, parts.user == nil, parts.password == nil,
      parts.query == nil, parts.fragment == nil,
      ["/taskmind/", "/test/taskmind/", "/dev/taskmind/"].contains(parts.percentEncodedPath) else { return nil }
    self.url = url
    self.host = host
    self.port = parts.port ?? 443
    self.path = parts.percentEncodedPath
  }

  func route(_ url: URL) -> URLComponents? {
    guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
      parts.scheme == "https", parts.host == host, (parts.port ?? 443) == port,
      parts.user == nil, parts.password == nil else { return nil }
    return parts
  }

  var accountPath: String { String(path.dropLast("taskmind/".count)) + "account/" }

  func cookie(_ session: BoardSession) -> HTTPCookie? {
    guard session.cookieName.range(of: #"\A[A-Za-z0-9_]+_APP_taskmind\z"#, options: .regularExpression) != nil,
      session.token.range(of: #"\A[a-f0-9]{64}\z"#, options: .regularExpression) != nil else { return nil }
    // Parse a host-only Set-Cookie without a Domain attribute. The board gets the cookie through WebKit's store.
    let header = "\(session.cookieName)=\(session.token); Path=\(path); Secure; HttpOnly; SameSite=Lax"
    let cookie = HTTPCookie.cookies(withResponseHeaderFields: ["Set-Cookie": header], for: url).first
    guard let cookie, cookie.isHTTPOnly, cookie.isSecure, cookie.domain == host, cookie.path == path else { return nil }
    return cookie
  }
}

final class TaskBoardView: ExpoView, WKNavigationDelegate {
  let onBoardState = EventDispatcher()
  private var webView: WKWebView?
  private var board: BoardLocation?
  private var stopped = false

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    webView?.frame = bounds
  }

  func open(_ session: BoardSession) {
    guard webView == nil, !stopped else { return }
    guard let board = BoardLocation(session.url), let cookie = board.cookie(session) else {
      DispatchQueue.main.async { [weak self] in self?.stop("error") }
      return
    }
    self.board = board
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    configuration.preferences.javaScriptCanOpenWindowsAutomatically = false

    let view = WKWebView(frame: bounds, configuration: configuration)
    view.navigationDelegate = self
    view.allowsLinkPreview = false
    addSubview(view)
    webView = view

    let store = configuration.websiteDataStore.httpCookieStore
    store.setCookie(cookie) { [weak self, weak view] in
      store.getAllCookies { cookies in
        guard let self, let view, !self.stopped else { return }
        guard cookies.contains(where: {
          $0.name == cookie.name && $0.value == cookie.value && $0.path == board.path && $0.domain == board.host && $0.isHTTPOnly && $0.isSecure
        }) else { self.stop("error"); return }
        view.load(URLRequest(url: board.url, cachePolicy: .reloadIgnoringLocalCacheData))
      }
    }
  }

  private func stop(_ kind: String) {
    guard !stopped else { return }
    stopped = true
    webView?.stopLoading()
    webView?.removeFromSuperview()
    webView = nil // Drops the private data store when the view goes away.
    onBoardState(["kind": kind])
  }

  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
               decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    guard action.targetFrame?.isMainFrame == true else { decisionHandler(.cancel); return }
    guard let board, let url = action.request.url, let parts = board.route(url) else {
      decisionHandler(.cancel)
      if action.navigationType == .other { stop("error") }
      return
    }
    if parts.percentEncodedPath == board.path {
      decisionHandler(.allow)
      return
    }
    decisionHandler(.cancel)
    guard parts.percentEncodedPath == board.accountPath else {
      if action.navigationType == .other { stop("error") }
      return
    }
    if parts.queryItems?.contains(where: { $0.name == "next" || ($0.name == "native_signed_out" && $0.value == "taskmind") }) == true {
      stop("signedOut")
    } else if parts.query == nil && action.navigationType == .linkActivated {
      onBoardState(["kind": "account"])
    } else if action.navigationType == .other {
      stop("error")
    }
  }

  func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
               decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
    guard let board, let url = response.response.url, board.route(url)?.percentEncodedPath == board.path,
          response.isForMainFrame else { decisionHandler(.cancel); return }
    if (response.response as? HTTPURLResponse)?.statusCode == 401 {
      decisionHandler(.cancel)
      stop("signedOut")
    } else {
      decisionHandler(.allow)
    }
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    if (error as NSError).code != NSURLErrorCancelled { stop("error") }
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    if (error as NSError).code != NSURLErrorCancelled { stop("error") }
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { stop("error") }
}
