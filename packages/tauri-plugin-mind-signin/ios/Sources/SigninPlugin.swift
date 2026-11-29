// The iOS half of the shells' sign-in. It opens the browser, posts and opens links; every check is in the Rust protocol.
// Nothing here logs an address, a code or a reply.

import AuthenticationServices
import SwiftRs
import Tauri
import UIKit
import WebKit

struct AuthenticateArgs: Decodable {
  let url: String
  let callbackScheme: String
}

struct RedeemArgs: Decodable {
  let url: String
  let body: String
}

struct UrlArgs: Decodable {
  let url: String
}

class SigninPlugin: Plugin, ASWebAuthenticationPresentationContextProviding {
  // Kept alive while it is on screen; ASWebAuthenticationSession is dropped (and dismissed) without a strong reference.
  private var session: ASWebAuthenticationSession?

  @objc public func authenticate(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(AuthenticateArgs.self)
    guard let url = URL(string: args.url) else { invoke.reject("bad address"); return }
    DispatchQueue.main.async {
      self.session?.cancel()
      let session = ASWebAuthenticationSession(url: url, callbackURLScheme: args.callbackScheme) { callback, error in
        self.session = nil
        if let callback = callback {
          invoke.resolve(["url": callback.absoluteString] as JsonObject)
        } else if let error = error as? ASWebAuthenticationSessionError, error.code == .canceledLogin {
          invoke.resolve(["cancelled": true] as JsonObject)
        } else {
          invoke.reject("sign-in did not finish")
        }
      }
      // Share Safari's session, so a person already signed in to the account page only confirms.
      session.prefersEphemeralWebBrowserSession = false
      session.presentationContextProvider = self
      self.session = session
      if !session.start() {
        self.session = nil
        invoke.reject("sign-in could not start")
      }
    }
  }

  func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
    return manager.viewController?.view.window ?? ASPresentationAnchor()
  }

  @objc public func redeem(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(RedeemArgs.self)
    guard let url = URL(string: args.url), url.scheme == "https" || url.host == "127.0.0.1" else {
      invoke.reject("bad address"); return
    }
    // Ephemeral: no cookie store, no cache, no credentials; the body is the JSON the Rust half built.
    let config = URLSessionConfiguration.ephemeral
    config.httpCookieAcceptPolicy = .never
    config.httpShouldSetCookies = false
    config.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
    let client = URLSession(configuration: config, delegate: NoRedirects(), delegateQueue: nil)
    var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData, timeoutInterval: 30)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = args.body.data(using: .utf8)
    client.dataTask(with: request) { data, response, error in
      defer { client.finishTasksAndInvalidate() }
      guard error == nil, let http = response as? HTTPURLResponse else { invoke.reject("network"); return }
      let text = data.flatMap { String(data: $0, encoding: .utf8) } ?? ""
      invoke.resolve(["status": http.statusCode, "body": text] as JsonObject)
    }.resume()
  }

  @objc public func openExternal(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(UrlArgs.self)
    guard let url = URL(string: args.url), url.scheme == "https" || url.scheme == "http" else {
      invoke.reject("bad address"); return
    }
    DispatchQueue.main.async {
      UIApplication.shared.open(url, options: [:]) { _ in invoke.resolve([:] as JsonObject) }
    }
  }

  // iOS writes cookies through wry (WKHTTPCookieStore); these exist so the command set matches Android's.
  @objc public func setCookie(_ invoke: Invoke) { invoke.reject("not used on iOS") }
  @objc public func clearCookie(_ invoke: Invoke) { invoke.reject("not used on iOS") }
}

/// session.php never redirects; a redirect is refused rather than followed with the body.
final class NoRedirects: NSObject, URLSessionTaskDelegate {
  func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                  newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
    completionHandler(nil)
  }
}

@_cdecl("init_plugin_mind_signin")
func initPlugin() -> Plugin {
  return SigninPlugin()
}
