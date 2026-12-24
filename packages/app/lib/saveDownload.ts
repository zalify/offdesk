import { isTauri } from "./platform";

export interface SaveDownloadInput {
  filename: string;
  mime: string;
  dataBase64: string;
  /**
   * The app made this file and shows it itself (`showExportedFile`), so iOS doesn't put
   * its share sheet over the app until the user asks for it.
   */
  exported?: boolean;
}

export interface SavedDownload {
  /** Human-readable place the file ended up. */
  location: string;
  /** Present when the platform can show or open the saved file. */
  open?: () => Promise<void>;
  /** Optional in-memory blob URL for inline preview (e.g. PDF / images on iOS). */
  blobUrl?: string;
  /** Resolved MIME type for preview / external-app handoff. */
  mime?: string;
  /** An exported file that isn't anywhere the user can find yet: show it, with `open` to share it. */
  toShow?: { filename: string };
}

interface NativeSaved {
  path: string;
  uri?: string | null;
}

/** Browser-safe file name: no separators or control characters, never empty. */
export function sanitizeFilename(raw: string): string {
  // eslint-disable-next-line no-control-regex
  const cleaned = raw.replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, "_").trim();
  const name = cleaned.replace(/[. ]+$/, "").replace(/^\s+/, "");
  if (!name || /^\.+$/.test(name)) return "download";
  return name.length > 200 ? name.slice(0, 200) : name;
}

const EXT_MIME_MAP: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  heic: "image/heic",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  json: "application/json",
  html: "text/html",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  zip: "application/zip",
  apk: "application/vnd.android.package-archive",
};

export function inferMimeFromFilename(filename: string, mime?: string): string {
  const normalized = (mime || "").trim().toLowerCase();
  if (normalized && normalized !== "application/octet-stream") {
    return normalized;
  }
  const dot = filename.lastIndexOf(".");
  if (dot >= 0 && dot < filename.length - 1) {
    const ext = filename.slice(dot + 1).toLowerCase();
    if (EXT_MIME_MAP[ext]) return EXT_MIME_MAP[ext];
  }
  return normalized || "application/octet-stream";
}

function isIosDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  if (/iPhone|iPad|iPod/i.test(navigator.userAgent)) return true;
  return navigator.platform === "MacIntel" && (navigator.maxTouchPoints ?? 0) > 1;
}

/** Native saving exists on desktop and Android; iOS uses Web Share / Files handoff. */
function hasNativeSave(): boolean {
  if (!isTauri()) return false;
  if (isIosDevice()) return false;
  return true;
}

function decodeBase64(dataBase64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(dataBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function saveViaIosShare({
  filename,
  mime,
  dataBase64,
  exported,
}: SaveDownloadInput): Promise<SavedDownload> {
  const safeName = sanitizeFilename(filename);
  const resolvedMime = inferMimeFromFilename(safeName, mime);
  const bytes = decodeBase64(dataBase64);
  const file = new File([bytes], safeName, { type: resolvedMime });
  const blobUrl = URL.createObjectURL(file);

  const openInSystemSheet = async (): Promise<void> => {
    const nav = typeof navigator !== "undefined" ? navigator : null;
    if (
      nav &&
      typeof nav.share === "function" &&
      (typeof nav.canShare !== "function" || nav.canShare({ files: [file] }))
    ) {
      try {
        await nav.share({ files: [file], title: safeName });
        return;
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          return;
        }
        // Fall through to opening the blob URL when gesture expired or unsupported
      }
    }
    if (typeof window !== "undefined") {
      window.open(blobUrl, "_blank", "noopener,noreferrer");
    }
  };

  if (exported) {
    return {
      location: "已导出，点「分享」可存储到「文件」",
      open: openInSystemSheet,
      blobUrl,
      mime: resolvedMime,
      toShow: { filename: safeName },
    };
  }

  // Try opening the native iOS Share Sheet immediately (works when the download
  // finished within iOS's user-gesture window). If the gesture expired during a
  // slow relay download, the user can tap the "打开 / 分享" button directly.
  let shared = false;
  const nav = typeof navigator !== "undefined" ? navigator : null;
  if (
    nav &&
    typeof nav.share === "function" &&
    (typeof nav.canShare !== "function" || nav.canShare({ files: [file] }))
  ) {
    try {
      await nav.share({ files: [file], title: safeName });
      shared = true;
    } catch {
      // Gesture expired or user dismissed — keep file ready for one-tap open
    }
  }

  return {
    location: shared
      ? "已打开系统分享（可存储到「文件」或用其他 App 打开）"
      : "已下载到本机缓存（点「用其他 App 打开」可预览或存到「文件」）",
    open: openInSystemSheet,
    blobUrl,
    mime: resolvedMime,
  };
}

function saveViaBrowser({ filename, mime, dataBase64 }: SaveDownloadInput): SavedDownload {
  const safeName = sanitizeFilename(filename);
  const resolvedMime = inferMimeFromFilename(safeName, mime);
  const blob = new Blob([decodeBase64(dataBase64)], { type: resolvedMime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = safeName;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Keep the URL alive long enough for download / preview.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return { location: "your browser's downloads", blobUrl: url, mime: resolvedMime };
}

async function saveViaTauri({ filename, mime, dataBase64 }: SaveDownloadInput): Promise<SavedDownload> {
  const resolvedMime = inferMimeFromFilename(filename, mime);
  const { invoke } = await import("@tauri-apps/api/core");
  let saved: NativeSaved;
  try {
    saved = await invoke<NativeSaved>("save_download", {
      filename,
      mime: resolvedMime,
      dataBase64,
    });
  } catch (error) {
    // APKs built before the command existed reject with Tauri's
    // "Command save_download not found".
    const text = error instanceof Error ? error.message : String(error);
    if (/save_download/.test(text) && /not found|not allowed|unknown/i.test(text)) {
      throw new Error("Update the Offdesk app to save files");
    }
    throw error;
  }
  return {
    location: saved.path,
    mime: resolvedMime,
    open: () =>
      invoke<void>("open_download", {
        path: saved.path,
        uri: saved.uri ?? null,
        mime: resolvedMime,
      }),
  };
}

export async function saveDownloadedFile(input: SaveDownloadInput): Promise<SavedDownload> {
  if (hasNativeSave()) return saveViaTauri(input);
  if (isIosDevice()) return saveViaIosShare(input);
  return saveViaBrowser(input);
}
