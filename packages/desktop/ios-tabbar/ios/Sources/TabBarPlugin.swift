import Tauri
import UIKit
import WebKit

/// What is left of the native iOS chrome: the web dock and composer replaced
/// the UITabBar and the composer sheet, so this plugin keeps only
/// - the in-app Safari sheet for MCP sign-in (`openAuthSession`, AuthSession.swift), and
/// - the keyboard show/hide event the terminal listens for (`offdesk:keyboard-visibility`).
final class OffdeskTabBarPlugin: Plugin {
  private weak var webView: WKWebView?
  private let authSession = AuthSessionPresenter()

  override func load(webview: WKWebView) {
    self.webView = webview
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(handleKeyboardWillShow),
      name: UIResponder.keyboardWillShowNotification,
      object: nil
    )
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(handleKeyboardWillHide),
      name: UIResponder.keyboardWillHideNotification,
      object: nil
    )
  }

  deinit {
    NotificationCenter.default.removeObserver(self)
  }

  @objc private func handleKeyboardWillShow() {
    notifyKeyboard(visible: true)
  }

  @objc private func handleKeyboardWillHide() {
    notifyKeyboard(visible: false)
  }

  private func notifyKeyboard(visible: Bool) {
    DispatchQueue.main.async { [weak self] in
      let script =
        "window.dispatchEvent(new CustomEvent('offdesk:keyboard-visibility',{detail:\(visible ? "true" : "false")}));"
      self?.webView?.evaluateJavaScript(script, completionHandler: nil)
    }
  }

  @objc public func openAuthSession(_ invoke: Invoke) {
    guard let args = try? invoke.parseArgs(OpenAuthSessionArgs.self),
          let url = URL(string: args.url),
          url.scheme == "https"
    else {
      invoke.reject("Invalid openAuthSession arguments")
      return
    }
    DispatchQueue.main.async { [weak self] in
      guard let self = self else {
        invoke.resolve(OpenAuthSessionResult(callbackUrl: nil, cancelled: true))
        return
      }
      self.authSession.start(url: url, callbackScheme: args.callbackScheme, anchor: self.webView?.window) { result in
        invoke.resolve(result)
      }
    }
  }
}

@_cdecl("init_plugin_offdesk_ios_tabbar")
func initPlugin() -> Plugin {
  return OffdeskTabBarPlugin()
}
