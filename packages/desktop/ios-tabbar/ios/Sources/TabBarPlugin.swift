import Tauri
import UIKit
import WebKit

private struct TabBarItemArgs: Decodable {
  let id: String
  let title: String
  let icon: String
}

private struct SetStateArgs: Decodable {
  let visible: Bool
  let activeId: String
  let items: [TabBarItemArgs]
  let theme: String
  let tintHex: String?
}

private struct TabBarMetricsResult: Encodable {
  let height: Double
  let visible: Bool
}

private struct IosCapabilitiesResult: Encodable {
  let tabBar: Bool
  let composer: Bool
}

final class OffdeskTabBarPlugin: Plugin, UITabBarDelegate {
  private weak var webView: WKWebView?
  private var tabBar: UITabBar?
  private var tabIds: [String] = []
  private var desiredVisible: Bool = false
  private var keyboardVisible: Bool = false
  private var lastSignature: String = ""
  private var activeComposer: AnyObject?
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
    DispatchQueue.main.async { [weak self] in
      guard let self = self else { return }
      self.keyboardVisible = true
      self.applyVisibility(animated: true)
      self.notifyKeyboardAndMetrics(keyboardVisible: true)
    }
  }

  @objc private func handleKeyboardWillHide() {
    DispatchQueue.main.async { [weak self] in
      guard let self = self else { return }
      self.keyboardVisible = false
      self.applyVisibility(animated: true)
      self.notifyKeyboardAndMetrics(keyboardVisible: false)
    }
  }

  private func notifyKeyboardAndMetrics(keyboardVisible: Bool) {
    let metrics = self.currentMetrics()
    let kbBool = keyboardVisible ? "true" : "false"
    let visibleBool = metrics.visible ? "true" : "false"
    let script =
      "window.dispatchEvent(new CustomEvent('offdesk:keyboard-visibility',{detail:\(kbBool)}));"
      + "window.dispatchEvent(new CustomEvent('offdesk:ios-tab-metrics',{detail:{height:\(metrics.height),visible:\(visibleBool)}}));"
    self.webView?.evaluateJavaScript(script, completionHandler: nil)
  }

  @objc public func setState(_ invoke: Invoke) {
    guard let args = try? invoke.parseArgs(SetStateArgs.self) else {
      invoke.reject("Invalid setState arguments")
      return
    }
    DispatchQueue.main.async { [weak self] in
      guard let self = self else {
        invoke.resolve(TabBarMetricsResult(height: 0.0, visible: false))
        return
      }
      let bar = self.ensureTabBar()
      self.desiredVisible = args.visible

      let signature = args.items.map { "\($0.id):\($0.title):\($0.icon)" }.joined(separator: "|")
      if signature != self.lastSignature {
        self.lastSignature = signature
        self.tabIds = args.items.map { $0.id }
        bar.items = args.items.enumerated().map { index, item in
          let images = self.makeImages(for: item.icon)
          let barItem = UITabBarItem(
            title: item.title,
            image: images.normal,
            selectedImage: images.selected
          )
          barItem.tag = index
          return barItem
        }
      }

      if let activeIdx = self.tabIds.firstIndex(of: args.activeId),
         let items = bar.items,
         activeIdx < items.count
      {
        bar.selectedItem = items[activeIdx]
      }

      bar.overrideUserInterfaceStyle = args.theme == "dark" ? .dark : .light
      if let hex = args.tintHex, let color = Self.parseHexColor(hex) {
        bar.tintColor = color
      } else {
        bar.tintColor = args.theme == "dark" ? .white : .label
      }

      self.applyVisibility(animated: false)
      bar.superview?.layoutIfNeeded()
      let metrics = self.currentMetrics()
      invoke.resolve(metrics)
    }
  }

  @objc public func getMetrics(_ invoke: Invoke) {
    DispatchQueue.main.async { [weak self] in
      guard let self = self else {
        invoke.resolve(TabBarMetricsResult(height: 0.0, visible: false))
        return
      }
      invoke.resolve(self.currentMetrics())
    }
  }

  @objc public func getCapabilities(_ invoke: Invoke) {
    let supportsComposer: Bool
    if #available(iOS 16.0, *) {
      supportsComposer = true
    } else {
      supportsComposer = false
    }
    invoke.resolve(IosCapabilitiesResult(tabBar: true, composer: supportsComposer))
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

  @objc public func openComposer(_ invoke: Invoke) {
    guard let args = try? invoke.parseArgs(ChatComposerArgs.self) else {
      invoke.reject("Invalid openComposer arguments")
      return
    }
    DispatchQueue.main.async { [weak self] in
      guard let self = self else {
        invoke.resolve(
          ChatComposerResult(
            cancelled: true,
            text: args.text ?? "",
            images: [],
            selectedModel: args.selectedModel,
            selectedEffort: args.selectedEffort,
            slashCommand: nil
          )
        )
        return
      }
      guard #available(iOS 16.0, *),
            let root = self.webView?.window?.rootViewController
      else {
        invoke.reject("Native composer requires iOS 16+")
        return
      }
      let accentColor: UIColor
      if let hex = args.tintHex, let parsed = Self.parseHexColor(hex) {
        accentColor = parsed
      } else {
        accentColor = args.theme == "dark" ? .white : .label
      }
      let sheet = ChatComposerSheet(args: args, accentColor: accentColor) { [weak self] result in
        self?.activeComposer = nil
        invoke.resolve(result)
      }
      self.activeComposer = sheet
      sheet.present(from: root)
    }
  }

  private func ensureTabBar() -> UITabBar {
    if let existing = self.tabBar {
      return existing
    }
    let bar = UITabBar(frame: .zero)
    bar.translatesAutoresizingMaskIntoConstraints = false
    bar.delegate = self
    bar.isTranslucent = true
    bar.isHidden = true

    if let host = self.webView?.superview {
      host.addSubview(bar)
      NSLayoutConstraint.activate([
        bar.leadingAnchor.constraint(equalTo: host.leadingAnchor),
        bar.trailingAnchor.constraint(equalTo: host.trailingAnchor),
        bar.bottomAnchor.constraint(equalTo: host.bottomAnchor),
      ])
    }
    self.tabBar = bar
    return bar
  }

  private func applyVisibility(animated: Bool) {
    guard let bar = self.tabBar else { return }
    let shouldShow = self.desiredVisible && !self.keyboardVisible
    if shouldShow {
      bar.superview?.bringSubviewToFront(bar)
    }
    if animated {
      if shouldShow && bar.isHidden {
        bar.alpha = 0
        bar.isHidden = false
      }
      UIView.animate(
        withDuration: 0.18,
        animations: {
          bar.alpha = shouldShow ? 1 : 0
        },
        completion: { _ in
          if !shouldShow {
            bar.isHidden = true
          }
        }
      )
    } else {
      bar.alpha = shouldShow ? 1 : 0
      bar.isHidden = !shouldShow
    }
  }

  private func currentMetrics() -> TabBarMetricsResult {
    guard let bar = self.tabBar else {
      return TabBarMetricsResult(height: 0.0, visible: false)
    }
    let visible = self.desiredVisible && !self.keyboardVisible
    let height = visible ? Double(max(bar.bounds.height, bar.sizeThatFits(.zero).height)) : 0.0
    return TabBarMetricsResult(height: height, visible: visible)
  }

  func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) {
    let idx = item.tag
    guard idx >= 0 && idx < self.tabIds.count else { return }
    let id = self.tabIds[idx]
    let generator = UIImpactFeedbackGenerator(style: .light)
    generator.impactOccurred()
    if let data = try? JSONSerialization.data(withJSONObject: id, options: .fragmentsAllowed),
       let jsonId = String(data: data, encoding: .utf8)
    {
      let script = "window.dispatchEvent(new CustomEvent('offdesk:ios-tab-selected',{detail:\(jsonId)}));"
      self.webView?.evaluateJavaScript(script, completionHandler: nil)
    }
  }

  private func makeImages(for icon: String) -> (normal: UIImage?, selected: UIImage?) {
    let config = UIImage.SymbolConfiguration(pointSize: 18, weight: .regular)
    let selectedConfig = UIImage.SymbolConfiguration(pointSize: 18, weight: .medium)
    switch icon {
    case "chat":
      return (
        UIImage(systemName: "bubble.left", withConfiguration: config),
        UIImage(systemName: "bubble.left.fill", withConfiguration: selectedConfig)
      )
    case "bots":
      return (
        UIImage(systemName: "sparkles", withConfiguration: config),
        UIImage(systemName: "sparkles", withConfiguration: selectedConfig)
      )
    case "tasks":
      return (
        UIImage(systemName: "checkmark.square", withConfiguration: config),
        UIImage(systemName: "checkmark.square.fill", withConfiguration: selectedConfig)
      )
    case "shapes":
      return (
        UIImage(systemName: "sparkles.rectangle.stack", withConfiguration: config)
          ?? UIImage(systemName: "square.stack.3d.up", withConfiguration: config),
        UIImage(systemName: "sparkles.rectangle.stack.fill", withConfiguration: selectedConfig)
          ?? UIImage(systemName: "square.stack.3d.up.fill", withConfiguration: selectedConfig)
      )
    case "files":
      // The "files" tab is the 电脑 (Computer) page.
      return (
        UIImage(systemName: "desktopcomputer", withConfiguration: config),
        UIImage(systemName: "desktopcomputer", withConfiguration: selectedConfig)
      )
    default:
      return (
        UIImage(systemName: "circle", withConfiguration: config),
        UIImage(systemName: "circle.fill", withConfiguration: selectedConfig)
      )
    }
  }

  /// Renders the Lucide `Shapes` icon (triangle + rounded square + circle) as a
  /// crisp `.alwaysTemplate` UIImage so iOS native UITabBar matches Web/Desktop 1:1.
  private static func renderShapesIcon(filled: Bool) -> UIImage {
    let size = CGSize(width: 22, height: 22)
    let scale = size.width / 24.0
    let renderer = UIGraphicsImageRenderer(size: size)
    let image = renderer.image { ctx in
      let cg = ctx.cgContext
      cg.scaleBy(x: scale, y: scale)
      cg.setLineCap(.round)
      cg.setLineJoin(.round)
      cg.setLineWidth(filled ? 1.85 : 1.75)
      UIColor.black.setStroke()
      UIColor.black.setFill()

      // Top triangle: M8.3 10a.7.7 0 0 1-.626-1.079L11.4 3a.7.7 0 0 1 1.198-.043L16.3 8.9a.7.7 0 0 1-.572 1.1Z
      let triangle = UIBezierPath()
      triangle.move(to: CGPoint(x: 12.0, y: 3.1))
      triangle.addLine(to: CGPoint(x: 16.0, y: 9.8))
      triangle.addLine(to: CGPoint(x: 8.0, y: 9.8))
      triangle.close()

      // Bottom-left rounded square: rect x=3 y=14 w=7 h=7 rx=1.4
      let square = UIBezierPath(
        roundedRect: CGRect(x: 3.0, y: 14.0, width: 7.0, height: 7.0),
        cornerRadius: 1.4
      )

      // Bottom-right circle: cx=17.5 cy=17.5 r=3.5
      let circle = UIBezierPath(
        ovalIn: CGRect(x: 14.0, y: 14.0, width: 7.0, height: 7.0)
      )

      if filled {
        triangle.fill()
        square.fill()
        circle.fill()
      }
      triangle.stroke()
      square.stroke()
      circle.stroke()
    }
    return image.withRenderingMode(.alwaysTemplate)
  }

  private static func parseHexColor(_ raw: String) -> UIColor? {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
      .replacingOccurrences(of: "#", with: "")
    guard trimmed.count == 6, let value = UInt64(trimmed, radix: 16) else {
      return nil
    }
    let r = CGFloat((value >> 16) & 0xFF) / 255.0
    let g = CGFloat((value >> 8) & 0xFF) / 255.0
    let b = CGFloat(value & 0xFF) / 255.0
    return UIColor(red: r, green: g, blue: b, alpha: 1.0)
  }
}

@_cdecl("init_plugin_offdesk_ios_tabbar")
func initPlugin() -> Plugin {
  return OffdeskTabBarPlugin()
}
