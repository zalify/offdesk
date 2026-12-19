import AuthenticationServices
import UIKit

struct OpenAuthSessionArgs: Decodable {
  let url: String
  let callbackScheme: String
}

struct OpenAuthSessionResult: Encodable {
  let callbackUrl: String?
  let cancelled: Bool
}

/// An authorization page in an in-app Safari sheet (ASWebAuthenticationSession), so
/// the app stays in the foreground while the person signs in: an MCP sign-in for
/// another machine comes back to the app's own localhost listener (mcp_relay.rs), which
/// then sends the sheet to `callbackScheme://…`, and the sheet closes. Uses Safari's
/// cookies, so a site the person is signed in to in Safari doesn't ask again.
final class AuthSessionPresenter: NSObject, ASWebAuthenticationPresentationContextProviding {
  private var session: ASWebAuthenticationSession?
  private weak var anchor: UIWindow?

  func start(url: URL, callbackScheme: String, anchor: UIWindow?, done: @escaping (OpenAuthSessionResult) -> Void) {
    self.anchor = anchor
    let session = ASWebAuthenticationSession(url: url, callbackURLScheme: callbackScheme) { [weak self] callback, error in
      self?.session = nil
      if let callback = callback {
        done(OpenAuthSessionResult(callbackUrl: callback.absoluteString, cancelled: false))
      } else {
        _ = error
        done(OpenAuthSessionResult(callbackUrl: nil, cancelled: true))
      }
    }
    session.presentationContextProvider = self
    session.prefersEphemeralWebBrowserSession = false
    self.session = session
    if !session.start() {
      self.session = nil
      done(OpenAuthSessionResult(callbackUrl: nil, cancelled: true))
    }
  }

  func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
    if let anchor = anchor {
      return anchor
    }
    return UIApplication.shared.connectedScenes
      .compactMap { ($0 as? UIWindowScene)?.windows.first { $0.isKeyWindow } }
      .first ?? ASPresentationAnchor()
  }
}
