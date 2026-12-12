import PhotosUI
import SwiftUI
import UIKit

struct ChatComposerArgs: Decodable {
  let placeholder: String
  let text: String?
  let allowImages: Bool
  let theme: String
  let tintHex: String?
  let busy: Bool?
}

struct ChatComposerImage: Encodable {
  let name: String
  let mime: String
  let data: String
}

struct ChatComposerResult: Encodable {
  let cancelled: Bool
  let text: String
  let images: [ChatComposerImage]
}

private let maxComposerImages = 5
private let maxImageLongSide: CGFloat = 2048

@available(iOS 16.0, *)
final class ChatComposerSheet: NSObject, UISheetPresentationControllerDelegate {
  private let args: ChatComposerArgs
  private let accentColor: Color
  private let onFinish: (ChatComposerResult) -> Void
  private var finished = false
  private var height: CGFloat = 180
  private var latestText: String
  private weak var controller: UIViewController?

  init(
    args: ChatComposerArgs,
    accentColor: UIColor,
    onFinish: @escaping (ChatComposerResult) -> Void
  ) {
    self.args = args
    self.accentColor = Color(uiColor: accentColor)
    self.latestText = args.text ?? ""
    self.onFinish = onFinish
  }

  func present(from root: UIViewController) {
    let view = ChatComposerView(
      placeholder: args.placeholder,
      initialText: args.text ?? "",
      allowImages: args.allowImages,
      accentColor: accentColor,
      busy: args.busy == true,
      onTextChanged: { [weak self] next in
        self?.latestText = next
      },
      onHeightChanged: { [weak self] nextHeight in
        self?.resize(to: nextHeight)
      },
      onSubmit: { [weak self] text, images in
        self?.submit(text: text, images: images)
      }
    )

    let hosting = UIHostingController(rootView: view)
    hosting.overrideUserInterfaceStyle = args.theme == "dark" ? .dark : .light
    hosting.view.backgroundColor = .clear
    hosting.sizingOptions = []

    if let sheet = hosting.sheetPresentationController {
      sheet.detents = [
        .custom(identifier: .init("fit")) { [weak self] context in
          min(context.maximumDetentValue, self?.height ?? 180)
        }
      ]
      sheet.prefersGrabberVisible = true
      sheet.prefersScrollingExpandsWhenScrolledToEdge = false
      sheet.delegate = self
    }

    controller = hosting
    var top = root
    while let presented = top.presentedViewController {
      top = presented
    }
    top.present(hosting, animated: true)
  }

  private func resize(to contentHeight: CGFloat) {
    let next = max(140, ceil(contentHeight))
    guard abs(next - height) > 1.0, let sheet = controller?.sheetPresentationController else {
      return
    }
    height = next
    sheet.animateChanges {
      sheet.invalidateDetents()
    }
  }

  private func submit(text: String, images: [ChatComposerImage]) {
    let generator = UIImpactFeedbackGenerator(style: .light)
    generator.impactOccurred()
    let result = ChatComposerResult(cancelled: false, text: text, images: images)
    guard let controller else {
      finish(result)
      return
    }
    controller.dismiss(animated: true) { [weak self] in
      self?.finish(result)
    }
  }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    finish(ChatComposerResult(cancelled: true, text: latestText, images: []))
  }

  private func finish(_ result: ChatComposerResult) {
    guard !finished else { return }
    finished = true
    onFinish(result)
  }
}

@available(iOS 16.0, *)
private struct PickedComposerImage: Identifiable {
  let id = UUID()
  let thumbnail: UIImage
  let payload: ChatComposerImage
}

private struct ComposerHeightKey: PreferenceKey {
  static var defaultValue: CGFloat = 180
  static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) {
    value = nextValue()
  }
}

@available(iOS 16.0, *)
private struct ChatComposerView: View {
  let placeholder: String
  let allowImages: Bool
  let accentColor: Color
  let busy: Bool
  let onTextChanged: (String) -> Void
  let onHeightChanged: (CGFloat) -> Void
  let onSubmit: (String, [ChatComposerImage]) -> Void

  @State private var text: String
  @State private var selection: [PhotosPickerItem] = []
  @State private var picked: [PickedComposerImage] = []
  @State private var loadingImages = false
  @FocusState private var focused: Bool
  @ScaledMetric(relativeTo: .body) private var minInputHeight: CGFloat = 44

  init(
    placeholder: String,
    initialText: String,
    allowImages: Bool,
    accentColor: Color,
    busy: Bool,
    onTextChanged: @escaping (String) -> Void,
    onHeightChanged: @escaping (CGFloat) -> Void,
    onSubmit: @escaping (String, [ChatComposerImage]) -> Void
  ) {
    self.placeholder = placeholder
    self.allowImages = allowImages
    self.accentColor = accentColor
    self.busy = busy
    self.onTextChanged = onTextChanged
    self.onHeightChanged = onHeightChanged
    self.onSubmit = onSubmit
    self._text = State(initialValue: initialText)
  }

  private var trimmed: String {
    text.trimmingCharacters(in: .whitespacesAndNewlines)
  }

  private var canSend: Bool {
    !loadingImages && (!trimmed.isEmpty || !picked.isEmpty)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      TextField(placeholder, text: $text, axis: .vertical)
        .font(.body)
        .lineLimit(2...8)
        .focused($focused)
        .submitLabel(.return)
        .frame(minHeight: minInputHeight, alignment: .topLeading)
        .onChange(of: text) { next in
          onTextChanged(next)
        }

      if !picked.isEmpty {
        ScrollView(.horizontal, showsIndicators: false) {
          HStack(spacing: 10) {
            ForEach(picked) { item in
              Image(uiImage: item.thumbnail)
                .resizable()
                .scaledToFill()
                .frame(width: 60, height: 60)
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                .overlay(alignment: .topTrailing) {
                  Button {
                    picked.removeAll { $0.id == item.id }
                  } label: {
                    Image(systemName: "xmark")
                      .font(.caption2.weight(.bold))
                      .foregroundStyle(.white)
                      .frame(width: 20, height: 20)
                      .background(Color.black.opacity(0.65), in: Circle())
                  }
                  .offset(x: 5, y: -5)
                  .accessibilityLabel("Remove image")
                }
            }
          }
          .padding(.top, 6)
          .padding(.trailing, 6)
        }
      }

      HStack(spacing: 10) {
        if allowImages {
          PhotosPicker(
            selection: $selection,
            maxSelectionCount: max(1, maxComposerImages - picked.count),
            matching: .images
          ) {
            HStack(spacing: 5) {
              if loadingImages {
                ProgressView()
                  .controlSize(.small)
              } else {
                Image(systemName: "paperclip")
                  .font(.subheadline.weight(.medium))
              }
              Text("\(picked.count > 0 ? "\(picked.count)/\(maxComposerImages)" : "")")
                .font(.caption)
            }
            .foregroundStyle(.secondary)
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background(Color(uiColor: .secondarySystemFill), in: Capsule())
          }
          .disabled(picked.count >= maxComposerImages || loadingImages)
        }

        if busy {
          Text("排队发送")
            .font(.caption)
            .foregroundStyle(.secondary)
        }

        Spacer()

        Button {
          guard canSend else { return }
          onSubmit(trimmed, picked.map(\.payload))
        } label: {
          Image(systemName: "arrow.up")
            .font(.headline.weight(.semibold))
            .foregroundStyle(Color(uiColor: .systemBackground))
            .frame(width: 34, height: 34)
            .background(canSend ? accentColor : Color(uiColor: .quaternaryLabel), in: Circle())
        }
        .disabled(!canSend)
        .accessibilityLabel("Send")
      }
    }
    .padding(.horizontal, 18)
    .padding(.top, 22)
    .padding(.bottom, 16)
    .background(
      GeometryReader { proxy in
        Color.clear.preference(key: ComposerHeightKey.self, value: proxy.size.height)
      }
    )
    .onPreferenceChange(ComposerHeightKey.self) { next in
      onHeightChanged(next)
    }
    .onAppear {
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
        focused = true
      }
    }
    .onChange(of: selection) { items in
      guard !items.isEmpty else { return }
      loadingImages = true
      Task {
        var added: [PickedComposerImage] = []
        for (idx, item) in items.enumerated() {
          if let data = try? await item.loadTransferable(type: Data.self),
             let uiImage = UIImage(data: data),
             let encoded = encodeComposerJpeg(uiImage, index: picked.count + idx + 1)
          {
            added.append(PickedComposerImage(thumbnail: uiImage, payload: encoded))
          }
        }
        await MainActor.run {
          picked.append(contentsOf: added.prefix(max(0, maxComposerImages - picked.count)))
          selection = []
          loadingImages = false
        }
      }
    }
  }
}

private func encodeComposerJpeg(_ image: UIImage, index: Int) -> ChatComposerImage? {
  let size = image.size
  let longSide = max(size.width, size.height)
  let targetImage: UIImage
  if longSide > maxImageLongSide && longSide > 0 {
    let scale = maxImageLongSide / longSide
    let targetSize = CGSize(width: size.width * scale, height: size.height * scale)
    let renderer = UIGraphicsImageRenderer(size: targetSize)
    targetImage = renderer.image { _ in
      image.draw(in: CGRect(origin: .zero, size: targetSize))
    }
  } else {
    targetImage = image
  }
  guard let jpeg = targetImage.jpegData(compressionQuality: 0.85) else {
    return nil
  }
  return ChatComposerImage(
    name: "photo-\(index).jpg",
    mime: "image/jpeg",
    data: jpeg.base64EncodedString()
  )
}
