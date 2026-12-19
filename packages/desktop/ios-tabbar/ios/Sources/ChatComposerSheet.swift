import AVFoundation
import PhotosUI
import SwiftUI
import UIKit
import UniformTypeIdentifiers

struct ComposerOption: Decodable, Identifiable {
  let id: String
  let label: String
  let shortLabel: String
}

struct ComposerSlashOption: Decodable, Identifiable {
  let id: String
  let command: String
  let label: String
}

struct ChatComposerArgs: Decodable {
  let placeholder: String
  let text: String?
  let allowImages: Bool
  let theme: String
  let tintHex: String?
  let busy: Bool?
  let models: [ComposerOption]?
  let selectedModel: String?
  let efforts: [ComposerOption]?
  let selectedEffort: String?
  let slashCommands: [ComposerSlashOption]?
  let usageLabel: String?
  /// Context window used, 0–100 (newer web bundles); drawn as a ring around send.
  let usagePercent: Double?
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
  let selectedModel: String?
  let selectedEffort: String?
  let slashCommand: String?
}

private let maxComposerAttachments = 5
private let maxImageLongSide: CGFloat = 2048
private let maxAttachmentBytes = 25 * 1024 * 1024

@available(iOS 16.0, *)
final class ChatComposerSheet: NSObject, UISheetPresentationControllerDelegate {
  private let args: ChatComposerArgs
  private let accentColor: Color
  private let onFinish: (ChatComposerResult) -> Void
  private var finished = false
  private var height: CGFloat = 180
  private var latestText: String
  private var latestModel: String?
  private var latestEffort: String?
  private weak var controller: UIViewController?

  init(
    args: ChatComposerArgs,
    accentColor: UIColor,
    onFinish: @escaping (ChatComposerResult) -> Void
  ) {
    self.args = args
    self.accentColor = Color(uiColor: accentColor)
    self.latestText = args.text ?? ""
    self.latestModel = args.selectedModel
    self.latestEffort = args.selectedEffort
    self.onFinish = onFinish
  }

  func present(from root: UIViewController) {
    let view = ChatComposerView(
      placeholder: args.placeholder,
      initialText: args.text ?? "",
      allowImages: args.allowImages,
      accentColor: accentColor,
      busy: args.busy == true,
      models: args.models ?? [],
      initialModel: args.selectedModel,
      efforts: args.efforts ?? [],
      initialEffort: args.selectedEffort,
      slashCommands: args.slashCommands ?? [],
      usageLabel: args.usageLabel,
      usagePercent: args.usagePercent ?? parseUsagePercent(args.usageLabel),
      onTextChanged: { [weak self] next in
        self?.latestText = next
      },
      onModelChanged: { [weak self] next in
        self?.latestModel = next
      },
      onEffortChanged: { [weak self] next in
        self?.latestEffort = next
      },
      onHeightChanged: { [weak self] nextHeight in
        self?.resize(to: nextHeight)
      },
      onSubmit: { [weak self] text, images, slashCommand in
        self?.submit(text: text, images: images, slashCommand: slashCommand)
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

  private func submit(text: String, images: [ChatComposerImage], slashCommand: String?) {
    let generator = UIImpactFeedbackGenerator(style: .light)
    generator.impactOccurred()
    let result = ChatComposerResult(
      cancelled: false,
      text: text,
      images: images,
      selectedModel: latestModel,
      selectedEffort: latestEffort,
      slashCommand: slashCommand
    )
    guard let controller else {
      finish(result)
      return
    }
    controller.dismiss(animated: true) { [weak self] in
      self?.finish(result)
    }
  }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    finish(
      ChatComposerResult(
        cancelled: true,
        text: latestText,
        images: [],
        selectedModel: latestModel,
        selectedEffort: latestEffort,
        slashCommand: nil
      )
    )
  }

  private func finish(_ result: ChatComposerResult) {
    guard !finished else { return }
    finished = true
    onFinish(result)
  }
}

@available(iOS 16.0, *)
private struct PickedComposerAttachment: Identifiable {
  let id = UUID()
  let thumbnail: UIImage?
  let isVideo: Bool
  let payload: ChatComposerImage
}

private struct ComposerHeightKey: PreferenceKey {
  static var defaultValue: CGFloat = 180
  static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) {
    value = nextValue()
  }
}

@available(iOS 16.0, *)
private struct MediaPickerSheet: UIViewControllerRepresentable {
  let selectionLimit: Int
  let onPick: ([PHPickerResult]) -> Void

  func makeCoordinator() -> Coordinator {
    Coordinator(onPick: onPick)
  }

  func makeUIViewController(context: Context) -> PHPickerViewController {
    var config = PHPickerConfiguration(photoLibrary: .shared())
    config.selectionLimit = max(1, selectionLimit)
    config.filter = .any(of: [.images, .videos])
    config.preferredAssetRepresentationMode = .current
    let picker = PHPickerViewController(configuration: config)
    picker.delegate = context.coordinator
    return picker
  }

  func updateUIViewController(_ uiViewController: PHPickerViewController, context: Context) {}

  final class Coordinator: NSObject, PHPickerViewControllerDelegate {
    let onPick: ([PHPickerResult]) -> Void

    init(onPick: @escaping ([PHPickerResult]) -> Void) {
      self.onPick = onPick
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
      picker.dismiss(animated: true)
      onPick(results)
    }
  }
}

@available(iOS 16.0, *)
private struct ChatComposerView: View {
  let placeholder: String
  let allowImages: Bool
  let accentColor: Color
  let busy: Bool
  let models: [ComposerOption]
  let efforts: [ComposerOption]
  let slashCommands: [ComposerSlashOption]
  let usageLabel: String?
  let usagePercent: Double?
  let onTextChanged: (String) -> Void
  let onModelChanged: (String) -> Void
  let onEffortChanged: (String) -> Void
  let onHeightChanged: (CGFloat) -> Void
  let onSubmit: (String, [ChatComposerImage], String?) -> Void

  @State private var text: String
  @State private var selectedModel: String
  @State private var selectedEffort: String
  @State private var picked: [PickedComposerAttachment] = []
  @State private var loadingAttachments = false
  @State private var showMediaPicker = false
  @State private var showFileImporter = false
  @State private var attachNotice: String?
  @FocusState private var focused: Bool
  @ScaledMetric(relativeTo: .body) private var minInputHeight: CGFloat = 44

  init(
    placeholder: String,
    initialText: String,
    allowImages: Bool,
    accentColor: Color,
    busy: Bool,
    models: [ComposerOption],
    initialModel: String?,
    efforts: [ComposerOption],
    initialEffort: String?,
    slashCommands: [ComposerSlashOption],
    usageLabel: String?,
    usagePercent: Double?,
    onTextChanged: @escaping (String) -> Void,
    onModelChanged: @escaping (String) -> Void,
    onEffortChanged: @escaping (String) -> Void,
    onHeightChanged: @escaping (CGFloat) -> Void,
    onSubmit: @escaping (String, [ChatComposerImage], String?) -> Void
  ) {
    self.placeholder = placeholder
    self.allowImages = allowImages
    self.accentColor = accentColor
    self.busy = busy
    self.models = models
    self.efforts = efforts
    self.slashCommands = slashCommands
    self.usageLabel = usageLabel
    self.usagePercent = usagePercent
    self.onTextChanged = onTextChanged
    self.onModelChanged = onModelChanged
    self.onEffortChanged = onEffortChanged
    self.onHeightChanged = onHeightChanged
    self.onSubmit = onSubmit
    self._text = State(initialValue: initialText)
    self._selectedModel = State(initialValue: initialModel ?? "")
    self._selectedEffort = State(initialValue: initialEffort ?? "")
  }

  private var trimmed: String {
    text.trimmingCharacters(in: .whitespacesAndNewlines)
  }

  private var canSend: Bool {
    !loadingAttachments && (!trimmed.isEmpty || !picked.isEmpty)
  }

  private var currentModelLabel: String? {
    models.first(where: { $0.id == selectedModel })?.shortLabel
  }

  private var currentEffortLabel: String? {
    efforts.first(where: { $0.id == selectedEffort })?.shortLabel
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
              ZStack {
                if let thumb = item.thumbnail {
                  Image(uiImage: thumb)
                    .resizable()
                    .scaledToFill()
                    .frame(width: 60, height: 60)
                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .overlay {
                      if item.isVideo {
                        Image(systemName: "play.fill")
                          .font(.caption.weight(.bold))
                          .foregroundStyle(.white)
                          .padding(6)
                          .background(Color.black.opacity(0.55), in: Circle())
                      }
                    }
                } else {
                  VStack(spacing: 4) {
                    Image(systemName: item.isVideo ? "film" : "doc.fill")
                      .font(.body)
                      .foregroundStyle(.secondary)
                    Text(item.payload.name)
                      .font(.caption2)
                      .foregroundStyle(.secondary)
                      .lineLimit(1)
                      .truncationMode(.middle)
                      .padding(.horizontal, 4)
                  }
                  .frame(width: 68, height: 60)
                  .background(
                    Color(uiColor: .secondarySystemFill),
                    in: RoundedRectangle(cornerRadius: 10, style: .continuous)
                  )
                }
              }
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
                .accessibilityLabel("Remove attachment")
              }
            }
          }
          .padding(.top, 6)
          .padding(.trailing, 6)
        }
      }

      if let attachNotice {
        Text(attachNotice)
          .font(.caption)
          .foregroundStyle(.red)
      }

      HStack(spacing: 2) {
        if allowImages {
          Menu {
            Button {
              attachNotice = nil
              showMediaPicker = true
            } label: {
              Label("照片与视频", systemImage: "photo.on.rectangle.angled")
            }

            Button {
              attachNotice = nil
              showFileImporter = true
            } label: {
              Label("选择文件", systemImage: "doc")
            }
          } label: {
            ComposerToolbarIcon {
              if loadingAttachments {
                ProgressView()
                  .controlSize(.small)
              } else {
                Image(systemName: "paperclip")
              }
            }
            .overlay(alignment: .topTrailing) {
              if !picked.isEmpty {
                Text("\(picked.count)")
                  .font(.caption2.weight(.semibold).monospacedDigit())
                  .foregroundStyle(Color(uiColor: .systemBackground))
                  .frame(minWidth: 15, minHeight: 15)
                  .background(Color.primary.opacity(0.8), in: Capsule())
                  .offset(x: -2, y: 4)
              }
            }
          }
          .menuStyle(.button)
          .buttonStyle(.plain)
          .disabled(picked.count >= maxComposerAttachments || loadingAttachments)
          .accessibilityLabel("Attach")
        }

        if !models.isEmpty || !efforts.isEmpty {
          Menu {
            if !models.isEmpty {
              Section(currentModelLabel.map { "模型 · \($0)" } ?? "模型") {
                ForEach(models) { item in
                  Button {
                    selectedModel = item.id
                    onModelChanged(item.id)
                  } label: {
                    if selectedModel == item.id {
                      Label(item.label, systemImage: "checkmark")
                    } else {
                      Text(item.label)
                    }
                  }
                }
              }
            }
            if !efforts.isEmpty {
              Section(currentEffortLabel.map { "思考强度 · \($0)" } ?? "思考强度") {
                ForEach(efforts) { item in
                  Button {
                    selectedEffort = item.id
                    onEffortChanged(item.id)
                  } label: {
                    if selectedEffort == item.id {
                      Label(item.label, systemImage: "checkmark")
                    } else {
                      Text(item.label)
                    }
                  }
                }
              }
            }
          } label: {
            ComposerToolbarIcon {
              Image(systemName: "slider.horizontal.3")
            }
          }
          .menuStyle(.button)
          .buttonStyle(.plain)
          .accessibilityLabel(
            [currentModelLabel, currentEffortLabel].compactMap { $0 }.joined(separator: " · ")
          )
        }

        if !slashCommands.isEmpty {
          Menu {
            ForEach(slashCommands) { cmd in
              Button {
                onSubmit(cmd.command, [], cmd.command)
              } label: {
                Text("\(cmd.command) · \(cmd.label)")
              }
            }
          } label: {
            ComposerToolbarIcon {
              Text("/")
                .font(.body.weight(.semibold).monospaced())
            }
          }
          .menuStyle(.button)
          .buttonStyle(.plain)
          .accessibilityLabel("Slash commands")
        }

        Spacer(minLength: 4)

        if busy {
          Text("排队")
            .font(.caption2)
            .foregroundStyle(.secondary)
            .padding(.trailing, 6)
        }

        Button {
          guard canSend else { return }
          onSubmit(trimmed, picked.map(\.payload), nil)
        } label: {
          ZStack {
            if let usagePercent {
              let fraction = min(max(usagePercent / 100, 0), 1)
              Circle()
                .stroke(Color.primary.opacity(0.14), lineWidth: 2)
              Circle()
                .trim(from: 0, to: fraction)
                .stroke(
                  usagePercent >= 80 ? Color.orange : Color.primary.opacity(0.6),
                  style: StrokeStyle(lineWidth: 2, lineCap: .round)
                )
                .rotationEffect(.degrees(-90))
            }
            Image(systemName: "arrow.up")
              .font(.subheadline.weight(.bold))
              .foregroundStyle(Color(uiColor: .systemBackground))
              .frame(width: 30, height: 30)
              .background(canSend ? accentColor : Color(uiColor: .tertiaryLabel), in: Circle())
          }
          .frame(width: 38, height: 38)
          .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .disabled(!canSend)
        .accessibilityLabel("Send")
        .accessibilityValue(usagePercent.map { "Context \(Int($0.rounded()))% used" } ?? "")
      }
      .tint(.primary)
      .padding(.leading, -8)
    }
    .padding(.horizontal, 18)
    .padding(.top, 14)
    .padding(.bottom, 8)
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
    .sheet(isPresented: $showMediaPicker) {
      MediaPickerSheet(
        selectionLimit: max(1, maxComposerAttachments - picked.count)
      ) { results in
        handlePickedMedia(results)
      }
    }
    .fileImporter(
      isPresented: $showFileImporter,
      allowedContentTypes: [.item],
      allowsMultipleSelection: true
    ) { result in
      switch result {
      case .success(let urls):
        handlePickedFiles(urls)
      case .failure:
        break
      }
    }
  }

  private func handlePickedMedia(_ results: [PHPickerResult]) {
    guard !results.isEmpty else { return }
    let startIndex = picked.count
    let room = max(0, maxComposerAttachments - startIndex)
    guard room > 0 else { return }
    loadingAttachments = true
    attachNotice = nil
    Task {
      var added: [PickedComposerAttachment] = []
      var oversizedCount = 0
      for (idx, result) in results.prefix(room).enumerated() {
        let provider = result.itemProvider
        let seq = startIndex + idx + 1
        if provider.hasItemConformingToTypeIdentifier(UTType.movie.identifier) {
          switch await loadPickedVideo(provider: provider, index: seq) {
          case .loaded(let attachment):
            added.append(attachment)
          case .tooLarge:
            oversizedCount += 1
          case .failed:
            break
          }
        } else if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
          if let data = await loadProviderData(provider: provider, typeIdentifier: UTType.image.identifier),
             let uiImage = UIImage(data: data),
             let encoded = encodeComposerJpeg(uiImage, index: seq)
          {
            added.append(PickedComposerAttachment(thumbnail: uiImage, isVideo: false, payload: encoded))
          }
        }
      }
      await MainActor.run {
        picked.append(contentsOf: added.prefix(max(0, maxComposerAttachments - picked.count)))
        if oversizedCount > 0 {
          attachNotice = "部分附件超过 25 MB 上限，已跳过"
        }
        loadingAttachments = false
      }
    }
  }

  private func handlePickedFiles(_ urls: [URL]) {
    guard !urls.isEmpty else { return }
    let startIndex = picked.count
    let room = max(0, maxComposerAttachments - startIndex)
    guard room > 0 else { return }
    loadingAttachments = true
    attachNotice = nil
    Task {
      var added: [PickedComposerAttachment] = []
      var oversizedCount = 0
      for (idx, url) in urls.prefix(room).enumerated() {
        let scoped = url.startAccessingSecurityScopedResource()
        defer {
          if scoped {
            url.stopAccessingSecurityScopedResource()
          }
        }
        if let values = try? url.resourceValues(forKeys: [.fileSizeKey]),
           let size = values.fileSize,
           size > maxAttachmentBytes
        {
          oversizedCount += 1
          continue
        }
        guard let data = try? Data(contentsOf: url) else { continue }
        if data.count > maxAttachmentBytes {
          oversizedCount += 1
          continue
        }
        let filename = url.lastPathComponent.isEmpty ? "file-\(startIndex + idx + 1)" : url.lastPathComponent
        let ext = url.pathExtension
        let utType = UTType(filenameExtension: ext)
        let mime = utType?.preferredMIMEType ?? "application/octet-stream"
        let isVideo = utType?.conforms(to: .movie) == true || mime.hasPrefix("video/")
        if let uiImage = UIImage(data: data),
           (utType?.conforms(to: .image) == true || mime.hasPrefix("image/")),
           let encoded = encodeComposerJpeg(uiImage, index: startIndex + idx + 1)
        {
          added.append(PickedComposerAttachment(thumbnail: uiImage, isVideo: false, payload: encoded))
        } else {
          let thumb = isVideo ? generateVideoThumbnail(url: url) : nil
          let payload = ChatComposerImage(
            name: filename,
            mime: mime,
            data: data.base64EncodedString()
          )
          added.append(PickedComposerAttachment(thumbnail: thumb, isVideo: isVideo, payload: payload))
        }
      }
      await MainActor.run {
        picked.append(contentsOf: added.prefix(max(0, maxComposerAttachments - picked.count)))
        if oversizedCount > 0 {
          attachNotice = "部分附件超过 25 MB 上限，已跳过"
        }
        loadingAttachments = false
      }
    }
  }
}

@available(iOS 16.0, *)
private enum LoadedAttachmentResult {
  case loaded(PickedComposerAttachment)
  case tooLarge
  case failed
}

private func loadProviderData(provider: NSItemProvider, typeIdentifier: String) async -> Data? {
  await withCheckedContinuation { continuation in
    provider.loadDataRepresentation(forTypeIdentifier: typeIdentifier) { data, _ in
      continuation.resume(returning: data)
    }
  }
}

@available(iOS 16.0, *)
private func loadPickedVideo(provider: NSItemProvider, index: Int) async -> LoadedAttachmentResult {
  await withCheckedContinuation { continuation in
    provider.loadFileRepresentation(forTypeIdentifier: UTType.movie.identifier) { url, _ in
      guard let url else {
        continuation.resume(returning: .failed)
        return
      }
      if let values = try? url.resourceValues(forKeys: [.fileSizeKey]),
         let size = values.fileSize,
         size > maxAttachmentBytes
      {
        continuation.resume(returning: .tooLarge)
        return
      }
      guard let data = try? Data(contentsOf: url) else {
        continuation.resume(returning: .failed)
        return
      }
      if data.count > maxAttachmentBytes {
        continuation.resume(returning: .tooLarge)
        return
      }
      let ext = url.pathExtension.isEmpty ? "mov" : url.pathExtension
      let mime = UTType(filenameExtension: ext)?.preferredMIMEType ?? "video/quicktime"
      let thumb = generateVideoThumbnail(url: url)
      let payload = ChatComposerImage(
        name: "video-\(index).\(ext)",
        mime: mime,
        data: data.base64EncodedString()
      )
      continuation.resume(returning: .loaded(PickedComposerAttachment(thumbnail: thumb, isVideo: true, payload: payload)))
    }
  }
}

private func generateVideoThumbnail(url: URL) -> UIImage? {
  let asset = AVURLAsset(url: url)
  let generator = AVAssetImageGenerator(asset: asset)
  generator.appliesPreferredTrackTransform = true
  generator.maximumSize = CGSize(width: 240, height: 240)
  guard let cgImage = try? generator.copyCGImage(at: .zero, actualTime: nil) else {
    return nil
  }
  return UIImage(cgImage: cgImage)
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

/// 36×36 neutral toolbar glyph: Menus would otherwise paint labels in the app tint (blue).
@available(iOS 16.0, *)
private struct ComposerToolbarIcon<Content: View>: View {
  @ViewBuilder let content: () -> Content

  var body: some View {
    content()
      .font(.body.weight(.regular))
      .foregroundStyle(Color.primary.opacity(0.72))
      .frame(width: 36, height: 36)
      .contentShape(Rectangle())
  }
}

/// Older web bundles only send "11%".
private func parseUsagePercent(_ label: String?) -> Double? {
  guard let label else { return nil }
  let digits = label.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "%", with: "")
  guard let value = Double(digits), value.isFinite else { return nil }
  return min(max(value, 0), 100)
}
