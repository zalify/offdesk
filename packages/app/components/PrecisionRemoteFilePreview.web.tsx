import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  AtSign,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  FileArchive,
  FileAudio,
  FileCode2,
  Loader2,
  Pencil,
  RotateCcw,
  RotateCw,
  Save,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  RemoteFileError,
  readFile as apiReadFile,
  readRange as apiReadRange,
  writeFile as apiWriteFile,
} from "@/lib/api";
import { pathBasename } from "@/lib/assistantAttach";
import { describeFetchError } from "@/lib/fetchRemoteFile";
import { blobToBase64, downloadRemote } from "@/lib/fileManager";
import {
  inferMimeFromFilename,
  saveDownloadedFile,
  type SavedDownload,
} from "@/lib/saveDownload";
import { useI18n } from "@/lib/i18n";
import { useSecureConnectionStatus } from "@/lib/secureTransport";
import {
  encodeTextForRemoteWrite,
  fetchPrecisionRemotePreview,
  type RemoteFilePreview,
} from "@/lib/usePrecisionRemoteFiles";
import { renderSafeMarkdownHtml } from "@/lib/precisionChatMarkdown";
import { isAndroidTauri } from "@/lib/artifactStage";
import {
  classifyRemoteFileKind,
  parseDelimitedTable,
  type RemoteFileViewerKind,
} from "@/lib/unifiedContentTabs";
import {
  Button,
  CodeEditorTextarea,
  DetailBar,
  DetailBarAction,
  DetailBarButton,
  DetailStep,
  DetailTitle,
  HtmlContent,
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/odk-ui";
import { PdfCanvasViewer } from "./PdfCanvasViewer.web";
import { DocxViewer } from "./DocxViewer.web";
import { XlsxViewer } from "./XlsxViewer.web";
import { HtmlPreviewFrame } from "./DraftArtifactStage.web";
import { clampZoom as clampPdfZoom, stepZoom as stepPdfZoom } from "@/lib/pdfPreview";
import "./PrecisionChatPane.css";

const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const INLINE_MEDIA_KINDS = new Set<RemoteFileViewerKind>([
  "image",
  "video",
  "audio",
  "pdf",
  "docx",
  "xlsx",
]);

const EXTRA_MEDIA_MIME_MAP: Record<string, string> = {
  ico: "image/x-icon",
  bmp: "image/bmp",
  avif: "image/avif",
  m4v: "video/mp4",
  ogv: "video/ogg",
  ogg: "audio/ogg",
  flac: "audio/flac",
  aac: "audio/aac",
  opus: "audio/opus",
  xlsx: XLSX_MIME,
};

export function resolveInlineMediaMime(filename: string): string {
  const dot = filename.lastIndexOf(".");
  if (dot > 0 && dot < filename.length - 1) {
    const ext = filename.slice(dot + 1).toLowerCase();
    if (EXTRA_MEDIA_MIME_MAP[ext]) return EXTRA_MEDIA_MIME_MAP[ext];
  }
  return inferMimeFromFilename(filename);
}

export const MIN_IMAGE_ZOOM = 0.25;
export const MAX_IMAGE_ZOOM = 5;
export const IMAGE_ZOOM_STEP = 0.25;

export function clampImageZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(
    MAX_IMAGE_ZOOM,
    Math.max(MIN_IMAGE_ZOOM, Math.round(zoom * 100) / 100),
  );
}

export function stepImageZoom(current: number, direction: 1 | -1): number {
  return clampImageZoom(current + direction * IMAGE_ZOOM_STEP);
}

export function nextImageRotation(current: number): 0 | 90 | 180 | 270 {
  const normalized = (((Math.round(current / 90) * 90) % 360) + 360) % 360;
  return ((normalized + 90) % 360) as 0 | 90 | 180 | 270;
}

export interface GalleryNavState {
  hasGallery: boolean;
  index: number;
  total: number;
  prevPath: string | null;
  nextPath: string | null;
}

/**
 * Decide whether an inline-media load failure (PDF, image, video, audio, Office)
 * should surface an explicit error banner instead of silently falling back to the
 * binary-installer download screen. Only `too_large` (or unknown non-RemoteFileError
 * codec/parse failures) should degrade to the download button.
 */
export function resolveInlineMediaLoadError(
  err: unknown,
  path: string,
): string | null {
  if (err instanceof RemoteFileError) {
    if (err.code === "too_large") return null;
    return describeFetchError(err, path);
  }
  return null;
}

/**
 * Whether `fs/read_range` failure should fall back to single-shot `fs/read`.
 * Definitive access/missing errors (`permission_denied`, `not_found`, etc.)
 * must propagate immediately instead of retrying the same denied path.
 */
export function shouldFallbackInlineReadToFullFile(err: unknown): boolean {
  if (err instanceof RemoteFileError) {
    return (
      err.code !== "permission_denied" &&
      err.code !== "not_found" &&
      err.code !== "machine_not_found" &&
      err.code !== "machine_disconnected" &&
      err.code !== "bad_request"
    );
  }
  return true;
}

export function resolveGalleryNav(
  galleryPaths: readonly string[] | undefined,
  currentPath: string,
): GalleryNavState {
  if (!galleryPaths || galleryPaths.length <= 1) {
    return {
      hasGallery: false,
      index: -1,
      total: galleryPaths?.length ?? 0,
      prevPath: null,
      nextPath: null,
    };
  }
  const index = galleryPaths.indexOf(currentPath);
  if (index < 0) {
    return {
      hasGallery: false,
      index: -1,
      total: galleryPaths.length,
      prevPath: null,
      nextPath: null,
    };
  }
  return {
    hasGallery: true,
    index,
    total: galleryPaths.length,
    prevPath: index > 0 ? galleryPaths[index - 1]! : null,
    nextPath: index < galleryPaths.length - 1 ? galleryPaths[index + 1]! : null,
  };
}

const CHECKERBOARD_CANVAS_STYLE: React.CSSProperties = {
  backgroundImage:
    "linear-gradient(45deg, rgba(128,128,128,0.12) 25%, transparent 25%), " +
    "linear-gradient(-45deg, rgba(128,128,128,0.12) 25%, transparent 25%), " +
    "linear-gradient(45deg, transparent 75%, rgba(128,128,128,0.12) 75%), " +
    "linear-gradient(-45deg, transparent 75%, rgba(128,128,128,0.12) 75%)",
  backgroundSize: "16px 16px",
  backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0",
};

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

export interface PrecisionRemoteFilePreviewProps {
  machineId: string;
  path: string;
  cwd?: string;
  onBackToTree?: () => void;
  onReferenceInChat?: (path: string) => void;
  galleryPaths?: readonly string[];
  onSelectGalleryPath?: (nextPath: string) => void;
  embeddedInTabs?: boolean;
  /** It has the whole detail: its name and buttons are in the detail's bar. */
  asPage?: boolean;
}

export function PrecisionRemoteFilePreview({
  machineId,
  path,
  cwd,
  onBackToTree,
  onReferenceInChat,
  galleryPaths,
  onSelectGalleryPath,
  embeddedInTabs = false,
  asPage = false,
}: PrecisionRemoteFilePreviewProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const secureStatus = useSecureConnectionStatus();
  const activeRouteKind = secureStatus?.routes?.find(
    (r) => r.hub_url === secureStatus.endpoint.hub_url,
  )?.kind;
  const fileName = pathBasename(path);
  const fileKind = classifyRemoteFileKind(fileName);
  const isTsv = fileName.toLowerCase().endsWith(".tsv");

  const [loading, setLoading] = useState(true);
  const [downloadPhase, setDownloadPhase] = useState<
    "idle" | "fetching" | "saving"
  >("idle");
  const [downloadProgress, setDownloadProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const downloading = downloadPhase !== "idle";
  const formatMb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  const [downloadResult, setDownloadResult] = useState<{
    saved?: SavedDownload;
    error?: string;
  } | null>(null);
  const [preview, setPreview] = useState<RemoteFilePreview | null>(null);
  const [inlineMedia, setInlineMedia] = useState<{
    blobUrl: string;
    mime: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Inline text file editor state
  const [isEditing, setIsEditing] = useState(false);
  const [editDraft, setEditDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveConflict, setSaveConflict] = useState(false);
  const [conflictSha256, setConflictSha256] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  // Rich view toggles
  const [markdownView, setMarkdownView] = useState<"preview" | "source">(
    "preview",
  );
  const [csvView, setCsvView] = useState<"table" | "source">("table");
  const [pdfZoom, setPdfZoom] = useState(1);
  const [pdfPageCount, setPdfPageCount] = useState<number | null>(null);

  // Interactive image viewer state
  const [imageZoom, setImageZoom] = useState(1);
  const [imageRotation, setImageRotation] = useState<0 | 90 | 180 | 270>(0);
  const [imagePan, setImagePan] = useState<{ x: number; y: number }>({
    x: 0,
    y: 0,
  });
  const [isPanning, setIsPanning] = useState(false);
  const panDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const imageCanvasRef = useRef<HTMLDivElement | null>(null);

  const loadSeqRef = useRef(0);
  const savedNoticeTimerRef = useRef<number | null>(null);

  const isApplePlatform =
    typeof navigator !== "undefined" &&
    /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent || "");
  const saveShortcutLabel = isApplePlatform ? "⌘S" : "Ctrl+S";

  const galleryNav = useMemo(
    () => resolveGalleryNav(galleryPaths, path),
    [galleryPaths, path],
  );

  const clearSavedNoticeTimer = useCallback(() => {
    if (savedNoticeTimerRef.current !== null) {
      window.clearTimeout(savedNoticeTimerRef.current);
      savedNoticeTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearSavedNoticeTimer();
    };
  }, [clearSavedNoticeTimer]);

  // Reset per-file view & image transform state when path changes
  useEffect(() => {
    setImageZoom(1);
    setImageRotation(0);
    setImagePan({ x: 0, y: 0 });
    setIsPanning(false);
    panDragRef.current = null;
    setMarkdownView("preview");
    setCsvView("table");
    setPdfZoom(1);
    setPdfPageCount(null);
  }, [path]);

  // Reset pan when zooming back to fit or smaller
  useEffect(() => {
    if (imageZoom <= 1) {
      setImagePan({ x: 0, y: 0 });
    }
  }, [imageZoom]);

  // Keyboard gallery navigation (ArrowLeft / ArrowRight when not editing)
  useEffect(() => {
    if (isEditing || !galleryNav.hasGallery || !onSelectGalleryPath) return;
    if (typeof window === "undefined") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === "ArrowLeft" && galleryNav.prevPath) {
        e.preventDefault();
        onSelectGalleryPath(galleryNav.prevPath);
      } else if (e.key === "ArrowRight" && galleryNav.nextPath) {
        e.preventDefault();
        onSelectGalleryPath(galleryNav.nextPath);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isEditing, galleryNav, onSelectGalleryPath]);

  useEffect(() => {
    let cancelled = false;
    let createdBlobUrl: string | null = null;
    loadSeqRef.current += 1;
    clearSavedNoticeTimer();
    setLoading(true);
    setError(null);
    setPreview(null);
    setInlineMedia(null);
    setDownloadResult(null);
    setIsEditing(false);
    setEditDraft("");
    setSaving(false);
    setSaveError(null);
    setSaveConflict(false);
    setConflictSha256(null);
    setSavedNotice(false);

    if (INLINE_MEDIA_KINDS.has(fileKind)) {
      const resolvedMime = resolveInlineMediaMime(fileName);
      const loadInline = async (): Promise<Blob> => {
        try {
          return await downloadRemote({
            machineId,
            path,
            size: 0,
            api: { readRange: apiReadRange },
          });
        } catch (rangeErr) {
          if (!shouldFallbackInlineReadToFullFile(rangeErr)) {
            throw rangeErr;
          }
          const file = await apiReadFile(machineId, path, cwd);
          const binary = atob(file.data_base64);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i += 1) {
            bytes[i] = binary.charCodeAt(i);
          }
          return new Blob([bytes], { type: resolvedMime });
        }
      };

      void loadInline()
        .then((rawBlob) => {
          if (cancelled) return;
          const typedBlob =
            rawBlob.type === resolvedMime
              ? rawBlob
              : new Blob([rawBlob], { type: resolvedMime });
          createdBlobUrl = URL.createObjectURL(typedBlob);
          setInlineMedia({ blobUrl: createdBlobUrl, mime: resolvedMime });
          setPreview({
            path,
            name: fileName,
            mime: resolvedMime,
            content: "",
            isBinary: true,
            size: typedBlob.size,
          });
          setLoading(false);
        })
        .catch((err) => {
          if (cancelled) return;
          const explicitError = resolveInlineMediaLoadError(err, path);
          if (explicitError) {
            setError(explicitError);
            setLoading(false);
            return;
          }
          setPreview({
            path,
            name: fileName,
            mime: resolvedMime,
            content: "",
            isBinary: true,
            size: 0,
          });
          setLoading(false);
        });

      return () => {
        cancelled = true;
        if (createdBlobUrl) {
          URL.revokeObjectURL(createdBlobUrl);
          createdBlobUrl = null;
        }
      };
    }

    if (fileKind === "binary") {
      setPreview({
        path,
        name: fileName,
        mime: inferMimeFromFilename(fileName),
        content: "",
        isBinary: true,
        size: 0,
      });
      setLoading(false);
      return;
    }

    void fetchPrecisionRemotePreview({ machineId, filePath: path, cwd })
      .then((res) => {
        if (cancelled) return;
        if (res.error) {
          setError(res.error);
        } else {
          setPreview(res.preview);
        }
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(
          err instanceof Error
            ? err.message
            : isZh
              ? "无法读取文件内容"
              : "Failed to load file preview",
        );
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    clearSavedNoticeTimer,
    cwd,
    fileKind,
    fileName,
    isZh,
    machineId,
    path,
    reloadNonce,
  ]);

  // Smooth Ctrl/Meta + wheel zoom on image canvas (non-passive so page does not zoom/scroll)
  const imageBlobUrl =
    (inlineMedia?.mime.startsWith("image/") && inlineMedia.blobUrl
      ? inlineMedia.blobUrl
      : null) ||
    (preview?.isBinary &&
    downloadResult?.saved?.blobUrl &&
    downloadResult.saved.mime?.startsWith("image/")
      ? downloadResult.saved.blobUrl
      : null);

  useEffect(() => {
    const el = imageCanvasRef.current;
    if (!el || !imageBlobUrl) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.004);
      setImageZoom((prev) => clampImageZoom(prev * factor));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [imageBlobUrl]);

  const handleImageReset = useCallback(() => {
    setImageZoom(1);
    setImageRotation(0);
    setImagePan({ x: 0, y: 0 });
  }, []);

  const handleImageDoubleClick = useCallback(() => {
    setImageZoom((prev) => {
      if (prev > 1.05) {
        setImagePan({ x: 0, y: 0 });
        return 1;
      }
      return 2;
    });
  }, []);

  const handleImagePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (imageZoom <= 1 || e.button !== 0) return;
      e.preventDefault();
      panDragRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        originX: imagePan.x,
        originY: imagePan.y,
      };
      setIsPanning(true);
      e.currentTarget.setPointerCapture?.(e.pointerId);
    },
    [imagePan.x, imagePan.y, imageZoom],
  );

  const handleImagePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = panDragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      setImagePan({
        x: drag.originX + (e.clientX - drag.startX),
        y: drag.originY + (e.clientY - drag.startY),
      });
    },
    [],
  );

  const handleImagePointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = panDragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      panDragRef.current = null;
      setIsPanning(false);
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    },
    [],
  );

  const canEdit = Boolean(
    preview &&
      !preview.isBinary &&
      !preview.isLossyUtf8 &&
      typeof preview.sha256 === "string" &&
      !loading &&
      !error &&
      !inlineMedia,
  );
  const isDirty = isEditing && preview !== null && editDraft !== preview.content;

  const handleStartEdit = useCallback(() => {
    if (!preview || preview.isBinary || preview.isLossyUtf8) return;
    setEditDraft(preview.content);
    setSaveError(null);
    setSaveConflict(false);
    setConflictSha256(null);
    setSavedNotice(false);
    setIsEditing(true);
  }, [preview]);

  const handleCancelEdit = useCallback(() => {
    setIsEditing(false);
    setEditDraft(preview?.content ?? "");
    setSaveError(null);
    setSaveConflict(false);
    setConflictSha256(null);
  }, [preview]);

  const handleBackToTreeClick = useCallback(() => {
    if (!onBackToTree) return;
    if (isDirty) {
      const ok =
        typeof window === "undefined"
          ? true
          : window.confirm(
              isZh
                ? "当前文件有未保存的修改，确定放弃并返回吗？"
                : "You have unsaved changes. Discard them and go back?",
            );
      if (!ok) return;
    }
    onBackToTree();
  }, [isDirty, isZh, onBackToTree]);

  const handleSaveEdit = useCallback(
    async (opts?: { exitAfterSave?: boolean; overrideSha256?: string }) => {
      if (!preview || preview.isBinary || preview.isLossyUtf8 || saving) return;
      const saveSeq = loadSeqRef.current;
      const draftSnapshot = editDraft;
      setSaving(true);
      setSaveError(null);
      setSaveConflict(false);
      setConflictSha256(null);
      setSavedNotice(false);
      clearSavedNoticeTimer();
      try {
        const targetPath = preview.path || path;
        const dataBase64 = encodeTextForRemoteWrite(draftSnapshot, {
          hasBom: preview.hasBom,
          lineEnding: preview.lineEnding,
        });
        const baseSha = opts?.overrideSha256 ?? preview.sha256 ?? "";
        const res = await apiWriteFile(
          machineId,
          targetPath,
          dataBase64,
          baseSha,
        );
        if (loadSeqRef.current !== saveSeq) return;
        setPreview((prev) =>
          prev
            ? {
                ...prev,
                path: res.path || prev.path,
                content: draftSnapshot,
                size: res.size,
                sha256: res.sha256,
              }
            : prev,
        );
        setSavedNotice(true);
        if (opts?.exitAfterSave) {
          setIsEditing(false);
        }
        savedNoticeTimerRef.current = window.setTimeout(() => {
          savedNoticeTimerRef.current = null;
          setSavedNotice(false);
        }, 2500);
      } catch (err) {
        if (loadSeqRef.current !== saveSeq) return;
        if (err instanceof RemoteFileError && err.code === "conflict") {
          setSaveConflict(true);
          setConflictSha256(err.sha256 ?? null);
          setSaveError(
            isZh
              ? "文件已被外部修改，可重新加载或强制覆盖。"
              : "File changed on disk. Reload or overwrite.",
          );
        } else if (
          err instanceof RemoteFileError &&
          (err.code === "machine_outdated" || err.code === "hub_outdated")
        ) {
          setSaveError(
            isZh
              ? "当前远端节点版本暂不支持在线保存，请先升级 Node/Hub。"
              : "Remote node/hub version does not support file writes yet.",
          );
        } else {
          setSaveError(
            err instanceof Error
              ? err.message
              : isZh
                ? "保存文件失败"
                : "Failed to save file",
          );
        }
      } finally {
        if (loadSeqRef.current === saveSeq) {
          setSaving(false);
        }
      }
    },
    [clearSavedNoticeTimer, editDraft, isZh, machineId, path, preview, saving],
  );

  const handleDownload = () => {
    if (downloading) return;
    setDownloadPhase("fetching");
    setDownloadProgress(null);
    setDownloadResult(null);

    const runDownload = async (): Promise<SavedDownload> => {
      // Prefer chunked range download (`fs/read_range`): streams in small chunks
      // with real byte progress, no 20 MB single-frame limit, and resilient over Relay.
      try {
        const blob = await downloadRemote({
          machineId,
          path,
          size: 0,
          api: { readRange: apiReadRange },
          onProgress: (done, total) => {
            setDownloadProgress({ done, total });
          },
        });
        setDownloadPhase("saving");
        const dataBase64 = await blobToBase64(blob);
        return await saveDownloadedFile({
          filename: fileName,
          mime: resolveInlineMediaMime(fileName),
          dataBase64,
        });
      } catch (rangeErr) {
        const msg =
          rangeErr instanceof Error ? rangeErr.message : String(rangeErr);
        const canFallback = /404|501|outdated|not supported|unknown/i.test(msg);
        if (!canFallback) throw rangeErr;

        const file = await apiReadFile(machineId, path, cwd);
        setDownloadPhase("saving");
        return await saveDownloadedFile({
          filename: file.name || fileName,
          mime: file.mime || "application/octet-stream",
          dataBase64: file.data_base64,
        });
      }
    };

    void runDownload()
      .then((saved) => {
        setDownloadResult({ saved });
      })
      .catch((err) => {
        setDownloadResult({ error: describeFetchError(err, path) });
      })
      .finally(() => {
        setDownloadPhase("idle");
        setDownloadProgress(null);
      });
  };

  const lines =
    preview && !preview.isBinary && typeof preview.content === "string"
      ? preview.content.split("\n")
      : null;

  // Markdown & HTML open rendered; 源码 shows the numbered source.
  const isMarkdown = fileKind === "markdown";
  const isHtmlFile = fileKind === "html";
  const isCsvFile = fileKind === "csv";

  const markdownContent =
    isMarkdown && preview && !preview.isBinary && typeof preview.content === "string"
      ? preview.content
      : null;
  const htmlFileContent =
    isHtmlFile &&
    !isAndroidTauri() &&
    preview &&
    !preview.isBinary &&
    typeof preview.content === "string"
      ? preview.content
      : null;
  const csvContent =
    isCsvFile && preview && !preview.isBinary && typeof preview.content === "string"
      ? preview.content
      : null;

  const markdownHtml = useMemo(
    () =>
      markdownContent
        ? renderSafeMarkdownHtml(markdownContent, { simplifyLinks: true })
        : "",
    [markdownContent],
  );
  const parsedCsv = useMemo(
    () =>
      csvContent !== null
        ? parseDelimitedTable(csvContent, isTsv ? "\t" : ",")
        : null,
    [csvContent, isTsv],
  );
  const csvColumnCount = useMemo(() => {
    if (!parsedCsv) return 0;
    let maxCols = parsedCsv.headers.length;
    for (const row of parsedCsv.rows) {
      if (row.length > maxCols) maxCols = row.length;
    }
    return maxCols;
  }, [parsedCsv]);

  const showMarkdownPreview = markdownView === "preview" && markdownHtml !== "";
  const showHtmlFilePreview =
    markdownView === "preview" && htmlFileContent !== null;
  const showCsvTablePreview = csvView === "table" && parsedCsv !== null;
  const canToggleRenderedPreview =
    markdownContent !== null || htmlFileContent !== null;
  const canToggleCsvPreview = csvContent !== null;

  const pdfBlobUrl =
    (inlineMedia?.mime === "application/pdf" ? inlineMedia.blobUrl : null) ||
    (preview?.isBinary && downloadResult?.saved?.mime === "application/pdf"
      ? downloadResult.saved.blobUrl
      : null) ||
    null;

  const docxBlobUrl =
    (inlineMedia?.mime === DOCX_MIME ? inlineMedia.blobUrl : null) ||
    (preview?.isBinary && downloadResult?.saved?.mime === DOCX_MIME
      ? downloadResult.saved.blobUrl
      : null) ||
    null;

  const xlsxBlobUrl =
    (inlineMedia?.mime === XLSX_MIME ? inlineMedia.blobUrl : null) ||
    (preview?.isBinary && downloadResult?.saved?.mime === XLSX_MIME
      ? downloadResult.saved.blobUrl
      : null) ||
    null;

  const videoBlobUrl =
    (inlineMedia?.mime.startsWith("video/") && inlineMedia.blobUrl
      ? inlineMedia.blobUrl
      : null) ||
    (preview?.isBinary &&
    downloadResult?.saved?.blobUrl &&
    downloadResult.saved.mime?.startsWith("video/")
      ? downloadResult.saved.blobUrl
      : null);

  const audioBlobUrl =
    (inlineMedia?.mime.startsWith("audio/") && inlineMedia.blobUrl
      ? inlineMedia.blobUrl
      : null) ||
    (preview?.isBinary &&
    downloadResult?.saved?.blobUrl &&
    downloadResult.saved.mime?.startsWith("audio/")
      ? downloadResult.saved.blobUrl
      : null);

  const renderModeToggle = () => {
    if (isEditing) return null;
    if (canToggleCsvPreview) {
      return (
        <SegmentedControl size="sm" className="shrink-0 font-sans">
          {(["table", "source"] as const).map((view) => (
            <SegmentedControlItem
              key={view}
              aria-pressed={csvView === view}
              onClick={() => setCsvView(view)}
              data-testid={`precision-file-csv-${view}-btn`}
            >
              {view === "table"
                ? isZh
                  ? "表格"
                  : "Table"
                : isZh
                  ? "源码"
                  : "Source"}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
      );
    }
    if (canToggleRenderedPreview) {
      return (
        <SegmentedControl size="sm" className="shrink-0 font-sans">
          {(["preview", "source"] as const).map((view) => (
            <SegmentedControlItem
              key={view}
              aria-pressed={markdownView === view}
              onClick={() => setMarkdownView(view)}
              data-testid={`precision-file-md-${view}`}
            >
              {view === "preview"
                ? isZh
                  ? "预览"
                  : "Preview"
                : isZh
                  ? "源码"
                  : "Source"}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
      );
    }
    return null;
  };

  const renderStatusIndicator = () => {
    if (isDirty) {
      return (
        <span className="shrink-0 font-sans text-[11px] font-medium text-amber-600 dark:text-amber-400">
          {isZh
            ? `未保存 · ${saveShortcutLabel} 保存`
            : `Unsaved · ${saveShortcutLabel} to save`}
        </span>
      );
    }
    if (savedNotice) {
      return (
        <span className="inline-flex shrink-0 items-center gap-1 font-sans text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
          <Check size={11} strokeWidth={2.2} />
          <span>{isZh ? "已保存" : "Saved"}</span>
        </span>
      );
    }
    return null;
  };

  const renderActionButtons = () => (
    <div className="inline-flex shrink-0 items-center gap-1.5">
      {isEditing ? (
        <>
          <Button
            variant="ghost"
            size="xs"
            disabled={saving}
            onClick={handleCancelEdit}
            data-testid="precision-file-cancel-edit-btn"
          >
            <X size={12} strokeWidth={2} />
            <span>{isZh ? "取消" : "Cancel"}</span>
          </Button>
          <Button
            variant="default"
            size="xs"
            disabled={saving || !isDirty}
            onClick={() => void handleSaveEdit({ exitAfterSave: true })}
            data-testid="precision-file-save-btn"
          >
            {saving ? (
              <Loader2 size={12} className="animate-spin" />
            ) : (
              <Save size={12} strokeWidth={2} />
            )}
            <span>
              {saving
                ? isZh
                  ? "保存中…"
                  : "Saving…"
                : isZh
                  ? "保存"
                  : "Save"}
            </span>
          </Button>
        </>
      ) : (
        <>
          {canEdit ? (
            <Button
              variant="outline"
              size="xs"
              onClick={handleStartEdit}
              title={isZh ? "编辑此文件" : "Edit file"}
              data-testid="precision-file-edit-btn"
            >
              <Pencil size={12} strokeWidth={1.8} />
              <span>{isZh ? "编辑" : "Edit"}</span>
            </Button>
          ) : null}
          {onReferenceInChat ? (
            <Button
              variant="outline"
              size="xs"
              onClick={() => onReferenceInChat(path)}
              title={isZh ? "在对话中 @ 引用此文件" : "Reference in chat"}
            >
              <AtSign size={12} strokeWidth={1.8} />
              <span>{isZh ? "引用" : "Cite"}</span>
            </Button>
          ) : null}
          <Button
            variant="default"
            size="xs"
            disabled={downloading}
            onClick={handleDownload}
            data-testid="precision-file-download-btn"
          >
            {downloading ? (
              <Loader2 size={12} className="animate-spin" />
            ) : (
              <Download size={12} strokeWidth={2} />
            )}
            <span>
              {downloading
                ? isZh
                  ? "下载中…"
                  : "Downloading…"
                : isZh
                  ? "下载"
                  : "Download"}
            </span>
          </Button>
        </>
      )}
    </div>
  );

  const renderGalleryControls = () => {
    if (!galleryNav.hasGallery) return null;
    return (
      <div className="inline-flex items-center gap-1">
        <Button
          variant="outline"
          size="xs"
          disabled={!galleryNav.prevPath || !onSelectGalleryPath}
          onClick={() => {
            if (galleryNav.prevPath && onSelectGalleryPath) {
              onSelectGalleryPath(galleryNav.prevPath);
            }
          }}
          title={isZh ? "上一个 (←)" : "Previous (←)"}
          data-testid="precision-file-gallery-prev"
        >
          <ChevronLeft size={13} strokeWidth={2} />
          <span>{isZh ? "上一个" : "Prev"}</span>
        </Button>
        <span
          className="px-1.5 font-mono text-[11px] tabular-nums text-foreground-muted"
          data-testid="precision-file-gallery-counter"
        >
          {galleryNav.index + 1} / {galleryNav.total}
        </span>
        <Button
          variant="outline"
          size="xs"
          disabled={!galleryNav.nextPath || !onSelectGalleryPath}
          onClick={() => {
            if (galleryNav.nextPath && onSelectGalleryPath) {
              onSelectGalleryPath(galleryNav.nextPath);
            }
          }}
          title={isZh ? "下一个 (→)" : "Next (→)"}
          data-testid="precision-file-gallery-next"
        >
          <span>{isZh ? "下一个" : "Next"}</span>
          <ChevronRight size={13} strokeWidth={2} />
        </Button>
      </div>
    );
  };

  const pathStrip = (
    <div
      className="flex shrink-0 items-center justify-between gap-2 border-b border-border-outline bg-background px-3.5 py-1 font-mono text-[11px] text-foreground-muted"
      title={path}
    >
      <span className="min-w-0 truncate">{path}</span>
      <div className="inline-flex shrink-0 items-center gap-2">
        {renderModeToggle()}
        {renderStatusIndicator()}
      </div>
    </div>
  );

  return (
    <div
      data-testid="precision-remote-file-preview"
      className="flex h-full min-h-0 flex-col bg-surface text-foreground"
    >
      {asPage ? (
        <>
          <DetailStep onBack={handleBackToTreeClick}>
            <DetailBar
              actions={
                isEditing ? (
                  <>
                    <DetailBarButton
                      disabled={saving}
                      onClick={handleCancelEdit}
                      data-testid="precision-file-cancel-edit-btn"
                    >
                      {isZh ? "取消" : "Cancel"}
                    </DetailBarButton>
                    <DetailBarButton
                      primary
                      busy={saving}
                      disabled={saving || !isDirty}
                      onClick={() => void handleSaveEdit({ exitAfterSave: true })}
                      data-testid="precision-file-save-btn"
                    >
                      {isZh ? "保存" : "Save"}
                    </DetailBarButton>
                  </>
                ) : (
                  <>
                    {canEdit ? (
                      <DetailBarAction
                        label={isZh ? "编辑" : "Edit"}
                        onClick={handleStartEdit}
                        data-testid="precision-file-edit-btn"
                      >
                        <Pencil />
                      </DetailBarAction>
                    ) : null}
                    <DetailBarAction
                      label={isZh ? "下载" : "Download"}
                      disabled={downloading}
                      onClick={handleDownload}
                      data-testid="precision-file-download-btn"
                    >
                      {downloading ? <Loader2 className="animate-spin" /> : <Download />}
                    </DetailBarAction>
                    {onReferenceInChat ? (
                      <DetailBarAction
                        label={isZh ? "在对话里引用" : "Cite in chat"}
                        onClick={() => onReferenceInChat(path)}
                      >
                        <AtSign />
                      </DetailBarAction>
                    ) : null}
                  </>
                )
              }
            >
              <DetailTitle value={fileName} />
            </DetailBar>
          </DetailStep>
          {pathStrip}
        </>
      ) : embeddedInTabs ? (
        /* Slim single-row sub-toolbar when embedded inside unified tabs */
        <div
          data-testid="precision-file-embedded-toolbar"
          className="box-border flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-outline bg-background px-3 py-1"
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
            {onBackToTree ? (
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={handleBackToTreeClick}
                title={isZh ? "返回文件目录" : "Back to files"}
                className="h-6 w-6 shrink-0"
              >
                <ArrowLeft size={13} strokeWidth={1.8} />
              </Button>
            ) : null}
            <span
              className="min-w-0 truncate font-mono text-[11px] text-foreground-muted"
              title={path}
            >
              {path}
            </span>
            {renderStatusIndicator()}
          </div>
          <div className="inline-flex shrink-0 items-center gap-1.5">
            {renderModeToggle()}
            {renderActionButtons()}
          </div>
        </div>
      ) : (
        <>
          {/* 40px flush header matching Chat sub-header */}
          <div className="box-border flex h-10 shrink-0 items-center justify-between gap-2.5 border-b border-border-outline bg-surface px-3">
            <div className="flex min-w-0 items-center gap-2 overflow-hidden">
              {onBackToTree ? (
                <Button
                  variant="ghost"
                  size="icon-xs"
                  onClick={handleBackToTreeClick}
                  title={isZh ? "返回文件目录" : "Back to files"}
                  className="h-6 w-6"
                >
                  <ArrowLeft size={14} strokeWidth={1.8} />
                </Button>
              ) : null}
              <FileCode2
                size={14}
                strokeWidth={1.75}
                className="shrink-0 text-foreground-muted"
              />
              <span
                className="truncate text-[13px] font-semibold text-foreground"
                title={path}
              >
                {fileName}
              </span>
            </div>

            {renderActionButtons()}
          </div>

          {pathStrip}
        </>
      )}

      {/* Save error / conflict banner */}
      {saveError ? (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-danger/25 bg-danger/10 px-3.5 py-1.5 text-xs text-danger">
          <span className="odk-selectable min-w-0 flex-1 break-words">
            {saveError}
          </span>
          {saveConflict ? (
            <div className="inline-flex shrink-0 items-center gap-1.5">
              {conflictSha256 ? (
                <Button
                  variant="destructive"
                  size="xs"
                  disabled={saving}
                  onClick={() =>
                    void handleSaveEdit({
                      exitAfterSave: true,
                      overrideSha256: conflictSha256,
                    })
                  }
                  data-testid="precision-file-force-save-btn"
                >
                  <span>{isZh ? "强制覆盖" : "Overwrite"}</span>
                </Button>
              ) : null}
              <Button
                variant="outline"
                size="xs"
                disabled={saving}
                onClick={() => {
                  if (isDirty) {
                    const ok =
                      typeof window === "undefined"
                        ? true
                        : window.confirm(
                            isZh
                              ? "重新加载将放弃当前未保存的修改，确定继续吗？"
                              : "Reloading will discard your unsaved edits. Continue?",
                          );
                    if (!ok) return;
                  }
                  setReloadNonce((n) => n + 1);
                }}
              >
                <RotateCcw size={11} strokeWidth={2} />
                <span>{isZh ? "重新加载" : "Reload"}</span>
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Inline download progress / result banner (visible for all file types) */}
      {downloading || downloadResult ? (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-outline bg-background px-3.5 py-2 text-xs">
          {downloading ? (
            <div className="flex w-full flex-col gap-1.5">
              <span className="inline-flex items-center gap-2 text-foreground-secondary">
                <Loader2 size={13} className="shrink-0 animate-spin" />
                <span>
                  {downloadPhase === "saving"
                    ? isZh
                      ? "拉取完成，正在保存到本机…"
                      : "Saving to device…"
                    : (() => {
                        const pct =
                          downloadProgress && downloadProgress.total > 0
                            ? Math.min(
                                100,
                                Math.round(
                                  (downloadProgress.done /
                                    downloadProgress.total) *
                                    100,
                                ),
                              )
                            : null;
                        const detail =
                          pct !== null && downloadProgress
                            ? ` ${pct}% (${formatMb(downloadProgress.done)} / ${formatMb(downloadProgress.total)})`
                            : "";
                        if (activeRouteKind === "local") {
                          return isZh
                            ? `正在通过局域网拉取文件${detail}…`
                            : `Fetching over LAN${detail}…`;
                        }
                        if (activeRouteKind === "remote") {
                          return isZh
                            ? `正在通过中继拉取文件${detail}…`
                            : `Fetching via relay${detail}…`;
                        }
                        return isZh
                          ? `正在拉取文件${detail}…`
                          : `Fetching file${detail}…`;
                      })()}
                </span>
              </span>
              {downloadProgress && downloadProgress.total > 0 ? (
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-border-outline">
                  <div
                    className="h-full rounded-full bg-brand transition-[width] duration-150 ease-out"
                    style={{
                      width: `${Math.min(100, Math.round((downloadProgress.done / downloadProgress.total) * 100))}%`,
                    }}
                  />
                </div>
              ) : null}
            </div>
          ) : downloadResult?.saved ? (
            <>
              <span className="odk-selectable min-w-0 flex-1 break-all text-foreground-secondary">
                {isZh
                  ? `已保存到 ${downloadResult.saved.location}`
                  : `Saved to ${downloadResult.saved.location}`}
              </span>
              {downloadResult.saved.open ? (
                <Button
                  variant="default"
                  size="xs"
                  onClick={() => void downloadResult.saved?.open?.()}
                >
                  {isZh ? "用其他 App 打开" : "Open / Share"}
                </Button>
              ) : null}
            </>
          ) : downloadResult?.error ? (
            <span className="odk-selectable min-w-0 flex-1 break-all text-danger">
              {downloadResult.error}
            </span>
          ) : null}
        </div>
      ) : null}

      {/* Preview body */}
      <div className="min-h-0 flex-1 overflow-auto bg-surface">
        {loading ? (
          <div className="flex h-full items-center justify-center gap-2 text-[13px] text-foreground-muted">
            <Loader2 size={15} className="animate-spin" />
            <span>{isZh ? "正在读取文件…" : "Loading file…"}</span>
          </div>
        ) : error ? (
          <div className="flex h-full flex-col items-center justify-center gap-2.5 p-6 text-center">
            <div className="text-[13.5px] font-medium text-foreground">
              {isZh ? "无法直接预览此文件" : "Cannot preview this file"}
            </div>
            <div className="max-w-[360px] text-[12.5px] text-foreground-muted">
              {error}
            </div>
            <Button
              variant="default"
              size="sm"
              disabled={downloading}
              onClick={handleDownload}
            >
              <Download size={14} strokeWidth={2} />
              <span>{isZh ? "下载到本地" : "Download file"}</span>
            </Button>
          </div>
        ) : pdfBlobUrl ? (
          // pdf.js canvas pages, not an iframe on the blob: Android WebView has
          // no built-in PDF viewer and shows an iframe'd PDF as a blank pane.
          <div
            data-testid="precision-file-pdf-viewer"
            className="flex h-full min-h-0 flex-col"
          >
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-outline bg-background/80 px-3 py-1.5">
              <span className="font-mono text-[11px] tabular-nums text-foreground-muted">
                {pdfPageCount
                  ? isZh
                    ? `共 ${pdfPageCount} 页`
                    : `${pdfPageCount} pages`
                  : "PDF"}
              </span>
              <div className="inline-flex items-center gap-1">
                <Button
                  variant="outline"
                  size="icon-xs"
                  onClick={() => setPdfZoom((z) => stepPdfZoom(z, -1))}
                  title={isZh ? "缩小" : "Zoom out"}
                  data-testid="precision-file-pdf-zoom-out"
                >
                  <ZoomOut size={13} strokeWidth={1.9} />
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => setPdfZoom(1)}
                  title={isZh ? "重置缩放 (100%)" : "Reset zoom (100%)"}
                  className="min-w-[54px] font-mono text-[11px] tabular-nums"
                  data-testid="precision-file-pdf-zoom-reset"
                >
                  {Math.round(clampPdfZoom(pdfZoom) * 100)}%
                </Button>
                <Button
                  variant="outline"
                  size="icon-xs"
                  onClick={() => setPdfZoom((z) => stepPdfZoom(z, 1))}
                  title={isZh ? "放大" : "Zoom in"}
                  data-testid="precision-file-pdf-zoom-in"
                >
                  <ZoomIn size={13} strokeWidth={1.9} />
                </Button>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-auto">
              <PdfCanvasViewer
                blobUrl={pdfBlobUrl}
                zoom={pdfZoom}
                isZh={isZh}
                onPageCount={setPdfPageCount}
                className="flex min-h-full w-full flex-col gap-3 bg-surface-muted/40 p-3"
              />
            </div>
          </div>
        ) : docxBlobUrl ? (
          <DocxViewer blobUrl={docxBlobUrl} isZh={isZh} />
        ) : xlsxBlobUrl ? (
          <XlsxViewer blobUrl={xlsxBlobUrl} isZh={isZh} />
        ) : imageBlobUrl ? (
          <div
            data-testid="precision-file-image-viewer"
            className="flex h-full min-h-0 flex-col"
          >
            {/* Interactive image toolbar */}
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-outline bg-background/80 px-3 py-1.5">
              <div className="inline-flex items-center gap-1">
                <Button
                  variant="outline"
                  size="icon-xs"
                  disabled={imageZoom <= MIN_IMAGE_ZOOM}
                  onClick={() => setImageZoom((z) => stepImageZoom(z, -1))}
                  title={isZh ? "缩小" : "Zoom out"}
                  data-testid="precision-file-image-zoom-out"
                >
                  <ZoomOut size={13} strokeWidth={1.9} />
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={handleImageReset}
                  title={isZh ? "重置为适应视图 (100%)" : "Reset to fit (100%)"}
                  className="min-w-[68px] font-mono text-[11px] tabular-nums"
                  data-testid="precision-file-image-zoom-reset"
                >
                  {imageZoom === 1 && imageRotation === 0
                    ? isZh
                      ? "100% 适应"
                      : "100% Fit"
                    : `${Math.round(imageZoom * 100)}%`}
                </Button>
                <Button
                  variant="outline"
                  size="icon-xs"
                  disabled={imageZoom >= MAX_IMAGE_ZOOM}
                  onClick={() => setImageZoom((z) => stepImageZoom(z, 1))}
                  title={isZh ? "放大" : "Zoom in"}
                  data-testid="precision-file-image-zoom-in"
                >
                  <ZoomIn size={13} strokeWidth={1.9} />
                </Button>
                <Button
                  variant="outline"
                  size="icon-xs"
                  onClick={() =>
                    setImageRotation((deg) => nextImageRotation(deg))
                  }
                  title={isZh ? "顺时针旋转 90°" : "Rotate 90°"}
                  data-testid="precision-file-image-rotate"
                >
                  <RotateCw size={13} strokeWidth={1.9} />
                </Button>
              </div>
              {renderGalleryControls()}
            </div>

            {/* Checkerboard zoom/pan canvas */}
            <div
              ref={imageCanvasRef}
              style={CHECKERBOARD_CANVAS_STYLE}
              onDoubleClick={handleImageDoubleClick}
              onPointerDown={handleImagePointerDown}
              onPointerMove={handleImagePointerMove}
              onPointerUp={handleImagePointerUp}
              onPointerCancel={handleImagePointerUp}
              className={[
                "relative flex min-h-0 flex-1 select-none items-center justify-center overflow-hidden p-4",
                imageZoom > 1
                  ? isPanning
                    ? "cursor-grabbing"
                    : "cursor-grab"
                  : "cursor-zoom-in",
              ].join(" ")}
            >
              <img
                src={imageBlobUrl}
                alt={fileName}
                draggable={false}
                style={{
                  transform: `translate3d(${imagePan.x}px, ${imagePan.y}px, 0) scale(${imageZoom}) rotate(${imageRotation}deg)`,
                  transition: isPanning ? "none" : "transform 140ms ease-out",
                }}
                className="max-h-full max-w-full rounded-md object-contain shadow-xs"
              />
            </div>
          </div>
        ) : videoBlobUrl ? (
          <div
            data-testid="precision-file-video-viewer"
            className="flex h-full min-h-0 flex-col"
          >
            {galleryNav.hasGallery ? (
              <div className="flex shrink-0 items-center justify-end border-b border-border-outline bg-background/80 px-3 py-1.5">
                {renderGalleryControls()}
              </div>
            ) : null}
            <div className="flex min-h-0 flex-1 items-center justify-center p-4">
              <video
                key={videoBlobUrl}
                src={videoBlobUrl}
                controls
                playsInline
                className="max-h-full max-w-full rounded-lg bg-black"
              />
            </div>
          </div>
        ) : audioBlobUrl ? (
          <div
            data-testid="precision-file-audio-viewer"
            className="flex h-full min-h-0 flex-col"
          >
            {galleryNav.hasGallery ? (
              <div className="flex shrink-0 items-center justify-end border-b border-border-outline bg-background/80 px-3 py-1.5">
                {renderGalleryControls()}
              </div>
            ) : null}
            <div className="flex min-h-0 flex-1 items-center justify-center p-6">
              <div className="flex w-full max-w-md flex-col items-center gap-3.5 rounded-xl border border-border-outline bg-background px-5 py-6 text-center shadow-xs">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-border-outline bg-surface text-foreground-secondary">
                  <FileAudio size={22} strokeWidth={1.6} />
                </div>
                <div className="flex max-w-full flex-col gap-0.5">
                  <div className="truncate text-sm font-semibold text-foreground">
                    {fileName}
                  </div>
                  {preview?.size ? (
                    <div className="text-[11.5px] text-foreground-muted">
                      {formatFileSize(preview.size)}
                    </div>
                  ) : null}
                </div>
                <audio
                  key={audioBlobUrl}
                  src={audioBlobUrl}
                  controls
                  className="w-full max-w-md"
                />
              </div>
            </div>
          </div>
        ) : preview?.isBinary ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-border-outline bg-background text-foreground-secondary">
              <FileArchive size={22} strokeWidth={1.6} />
            </div>
            <div className="flex max-w-[380px] flex-col gap-1">
              <div className="text-sm font-semibold text-foreground">
                {fileName}
              </div>
              <div className="text-[12.5px] leading-normal text-foreground-muted">
                {isZh
                  ? "该文件为安装包或二进制文件，点击下方按钮可从远端机器下载到本机。"
                  : "This is a binary or installer package. Click below to download it from the remote machine."}
              </div>
            </div>
            <Button
              variant="default"
              size="default"
              disabled={downloading}
              onClick={handleDownload}
              className="max-w-full"
            >
              {downloading ? (
                <Loader2 size={15} className="shrink-0 animate-spin" />
              ) : (
                <Download size={15} strokeWidth={2} className="shrink-0" />
              )}
              <span className="truncate">
                {downloading
                  ? isZh
                    ? "正在下载…"
                    : "Downloading…"
                  : isZh
                    ? `下载 ${fileName}`
                    : `Download ${fileName}`}
              </span>
            </Button>
            {downloadResult?.saved ? (
              <div className="flex max-w-[360px] flex-col items-center gap-2 rounded-xl border border-border-outline bg-background px-3.5 py-2.5 text-xs text-foreground">
                <span className="break-all text-foreground-secondary">
                  {isZh
                    ? `已保存到 ${downloadResult.saved.location}`
                    : `Saved to ${downloadResult.saved.location}`}
                </span>
                {downloadResult.saved.open ? (
                  <Button
                    variant="default"
                    size="sm"
                    onClick={() => void downloadResult.saved?.open?.()}
                  >
                    {isZh ? "用其他 App 打开 / 存到文件" : "Open / Save to Files"}
                  </Button>
                ) : null}
              </div>
            ) : downloadResult?.error ? (
              <div className="max-w-[360px] rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
                {downloadResult.error}
              </div>
            ) : null}
          </div>
        ) : isEditing ? (
          <div className="flex h-full min-h-0 flex-col p-3">
            <CodeEditorTextarea
              aria-label={
                isZh ? `编辑文件 ${fileName}` : `Edit file ${fileName}`
              }
              value={editDraft}
              onChange={(e) => setEditDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
                  e.preventDefault();
                  if (isDirty && !saving) {
                    void handleSaveEdit({ exitAfterSave: false });
                  }
                } else if (e.key === "Escape" && !isDirty && !saving) {
                  e.preventDefault();
                  handleCancelEdit();
                }
              }}
              autoFocus
              placeholder={
                isZh
                  ? `输入文件内容，按 ${saveShortcutLabel} 或点击「保存」写入远端文件…`
                  : `Enter file content, press ${saveShortcutLabel} or Save to write…`
              }
              data-testid="precision-file-editor-textarea"
            />
          </div>
        ) : showHtmlFilePreview ? (
          <HtmlPreviewFrame
            key={`${path}:${preview?.sha256 ?? ""}`}
            title={fileName}
            srcDoc={htmlFileContent ?? ""}
            testId="precision-file-html-rendered"
          />
        ) : showMarkdownPreview ? (
          <HtmlContent
            className="coss-chat-prose px-4 py-3"
            data-testid="precision-file-md-rendered"
            html={markdownHtml}
          />
        ) : showCsvTablePreview && parsedCsv ? (
          <div
            data-testid="precision-file-csv-table"
            className="flex h-full min-h-0 flex-col"
          >
            {parsedCsv.truncated ? (
              <div className="shrink-0 border-b border-border-outline bg-background px-3.5 py-1.5 text-[11.5px] text-foreground-muted">
                {isZh
                  ? `表格预览已截断至前 ${parsedCsv.rows.length} 行，切换「源码」或下载可查看完整数据。`
                  : `Table preview truncated to the first ${parsedCsv.rows.length} rows. Switch to Source or download for the full file.`}
              </div>
            ) : null}
            {csvColumnCount === 0 ? (
              <div className="flex flex-1 items-center justify-center p-6 text-xs text-foreground-muted">
                {isZh ? "该表格文件为空" : "This table file is empty"}
              </div>
            ) : (
              <div className="min-h-0 flex-1 overflow-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="sticky top-0 z-10 bg-background shadow-[0_1px_0_0_var(--border-outline)]">
                    <tr>
                      <th className="w-10 select-none border-b border-r border-border-outline px-2 py-1.5 text-right font-mono text-[10.5px] font-medium text-foreground-muted">
                        #
                      </th>
                      {Array.from({ length: csvColumnCount }, (_, colIdx) => (
                        <th
                          key={colIdx}
                          className="whitespace-nowrap border-b border-r border-border-outline px-2.5 py-1.5 font-semibold text-foreground last:border-r-0"
                        >
                          {parsedCsv.headers[colIdx] ?? ""}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {parsedCsv.rows.map((row, rowIdx) => (
                      <tr
                        key={rowIdx}
                        className="odd:bg-surface even:bg-background/40 hover:bg-surface-muted/40"
                      >
                        <td className="select-none border-b border-r border-border-outline/70 px-2 py-1.5 text-right font-mono text-[10.5px] text-foreground-muted/80">
                          {rowIdx + 1}
                        </td>
                        {Array.from({ length: csvColumnCount }, (_, colIdx) => (
                          <td
                            key={colIdx}
                            className="max-w-[360px] whitespace-pre-wrap break-words border-b border-r border-border-outline/70 px-2.5 py-1.5 align-top font-mono text-[11.5px] text-foreground last:border-r-0"
                          >
                            {row[colIdx] ?? ""}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : lines ? (
          <pre className="m-0 py-3 font-mono text-xs leading-[19px] text-foreground [tab-size:2]">
            {lines.map((line: string, i: number) => (
              <div key={i} className="flex pr-3.5">
                <span className="w-11 shrink-0 select-none pr-3 text-right text-foreground-muted/70">
                  {i + 1}
                </span>
                <span className="min-w-0 whitespace-pre">{line || " "}</span>
              </div>
            ))}
          </pre>
        ) : null}
      </div>
    </div>
  );
}
