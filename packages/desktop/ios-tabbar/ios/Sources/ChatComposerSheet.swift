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

      HStack(spacing: 10) {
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
            HStack(spacing: 5) {
              if loadingAttachments {
                ProgressView()
                  .controlSize(.small)
              } else {
                Image(systemName: "paperclip")
                  .font(.subheadline.weight(.medium))
              }
              Text("\(picked.count > 0 ? "\(picked.count)/\(maxComposerAttachments)" : "")")
                .font(.caption)
            }
            .foregroundStyle(.secondary)
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background(Color(uiColor: .secondarySystemFill), in: Capsule())
          }
          .disabled(picked.count >= maxComposerAttachments || loadingAttachments)
        }

        if !models.isEmpty {
          Menu {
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
          } label: {
            HStack(spacing: 3) {
              Image(systemName: "sparkles")
                .font(.caption.weight(.medium))
              Text(models.first(where: { $0.id == selectedModel })?.shortLabel ?? "Model")
                .font(.caption.weight(.medium))
                .lineLimit(1)
            }
            .foregroundStyle(.secondary)
            .padding(.horizontal, 9)
            .padding(.vertical, 6)
            .background(Color(uiColor: .secondarySystemFill), in: Capsule())
          }
        }

        if !efforts.isEmpty {
          Menu {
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
          } label: {
            HStack(spacing: 3) {
              Image(systemName: "bolt")
                .font(.caption.weight(.medium))
              Text(efforts.first(where: { $0.id == selectedEffort })?.shortLabel ?? "Effort")
                .font(.caption.weight(.medium))
                .lineLimit(1)
            }
            .foregroundStyle(.secondary)
            .padding(.horizontal, 9)
            .padding(.vertical, 6)
            .background(Color(uiColor: .secondarySystemFill), in: Capsule())
          }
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
            Text("/")
              .font(.caption.weight(.bold).monospaced())
              .foregroundStyle(.secondary)
              .padding(.horizontal, 9)
              .padding(.vertical, 6)
              .background(Color(uiColor: .secondarySystemFill), in: Capsule())
          }
        }

        Spacer(minLength: 4)

        if let usageLabel, !usageLabel.isEmpty {
          Text(usageLabel)
            .font(.caption2.monospaced())
            .foregroundStyle(.secondary)
        } else if busy {
          Text("排队")
            .font(.caption2)
            .foregroundStyle(.secondary)
        }

        Button {
          guard canSend else { return }
          onSubmit(trimmed, picked.map(\.payload), nil)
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
