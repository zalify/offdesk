import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileAudio,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  Paperclip,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { CloudAttachmentItem } from "@/lib/cloudClient";
import { blobToBase64 } from "@/lib/fileManager";
import { clampZoom, stepZoom } from "@/lib/pdfPreview";
import { inferMimeFromFilename, saveDownloadedFile } from "@/lib/saveDownload";
import {
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/odk-ui";
import { DocxViewer } from "./DocxViewer.web";
import { MediaLightbox, type MediaLightboxItem } from "./MediaLightbox.web";
import { PdfCanvasViewer } from "./PdfCanvasViewer.web";
import { XlsxViewer } from "./XlsxViewer.web";

export type AttachmentMediaKind =
  | "image"
  | "video"
  | "audio"
  | "pdf"
  | "text"
  | "file";

const TEXT_MIME_PREFIXES = ["text/"];
const TEXT_MIMES = new Set([
  "application/json",
  "application/xml",
  "application/javascript",
  "application/x-yaml",
  "application/yaml",
  "application/toml",
]);
const TEXT_EXTS = new Set([
  "txt",
  "md",
  "markdown",
  "json",
  "csv",
  "tsv",
  "log",
  "xml",
  "yaml",
  "yml",
  "toml",
  "ini",
  "env",
  "sql",
  "html",
  "css",
  "js",
  "ts",
  "tsx",
  "jsx",
  "py",
  "rs",
  "go",
  "sh",
]);

export function resolveAttachmentMime(att: Pick<CloudAttachmentItem, "contentType" | "name">): string {
  const raw = (att.contentType || "").split(";")[0].trim().toLowerCase();
  if (raw && raw !== "application/octet-stream") return raw;
  const inferred = att.name ? inferMimeFromFilename(att.name) : null;
  return (inferred || raw || "application/octet-stream").toLowerCase();
}

export function classifyAttachmentKind(
  att: Pick<CloudAttachmentItem, "contentType" | "name">,
): AttachmentMediaKind {
  const mime = resolveAttachmentMime(att);
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (mime === "application/pdf") return "pdf";
  if (
    TEXT_MIME_PREFIXES.some((p) => mime.startsWith(p)) ||
    TEXT_MIMES.has(mime)
  ) {
    return "text";
  }
  const ext = (att.name || "").split(".").pop()?.toLowerCase() ?? "";
  if (ext === "pdf") return "pdf";
  if (TEXT_EXTS.has(ext)) return "text";
  return "file";
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.max(1, Math.round(kb))} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

// ── Main Task Attachment Preview Dialog ──────────────────────────────────────

export interface TaskAttachmentPreviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  attachments: CloudAttachmentItem[];
  activeIndex: number;
  onSelectIndex: (index: number) => void;
  resolveBlobUrl: (att: CloudAttachmentItem) => Promise<string>;
  /** An image's thumbnail, usually on screen already: shown while the full image loads. */
  resolveThumbUrl?: (att: CloudAttachmentItem) => Promise<string>;
  isZh: boolean;
}

export function TaskAttachmentPreviewDialog({
  open,
  onOpenChange,
  attachments,
  activeIndex,
  onSelectIndex,
  resolveBlobUrl,
  resolveThumbUrl,
  isZh,
}: TaskAttachmentPreviewDialogProps): React.ReactElement {
  const activeAtt =
    open && activeIndex >= 0 && activeIndex < attachments.length
      ? attachments[activeIndex]
      : null;

  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [textPreview, setTextPreview] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pdfPageCount, setPdfPageCount] = useState<number | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadNote, setDownloadNote] = useState<string | null>(null);

  const kind: AttachmentMediaKind = activeAtt
    ? classifyAttachmentKind(activeAtt)
    : "file";
  const mime = activeAtt ? resolveAttachmentMime(activeAtt) : "";
  const activeExt = (activeAtt?.name || "").split(".").pop()?.toLowerCase() ?? "";
  const isDocx =
    kind === "file" &&
    (activeExt === "docx" ||
      mime ===
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  const isXlsx =
    kind === "file" &&
    (activeExt === "xlsx" ||
      mime ===
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  const useMediaLightbox =
    open && Boolean(activeAtt) && (kind === "image" || kind === "video");

  const mediaGalleryEntries = useMemo(() => {
    const entries: Array<{
      originalIndex: number;
      item: MediaLightboxItem;
    }> = [];
    for (let i = 0; i < attachments.length; i += 1) {
      const att = attachments[i]!;
      const attKind = classifyAttachmentKind(att);
      if (attKind !== "image" && attKind !== "video") continue;
      entries.push({
        originalIndex: i,
        item: {
          id: `${att.id || att.url || i}`,
          name: att.name || (isZh ? "附件预览" : "Attachment"),
          kind: attKind,
          mime: resolveAttachmentMime(att),
          resolveUrl: () => resolveBlobUrl(att),
        },
      });
    }
    return entries;
  }, [attachments, isZh, resolveBlobUrl]);

  const activeMediaGalleryIndex = useMemo(() => {
    const idx = mediaGalleryEntries.findIndex(
      (entry) => entry.originalIndex === activeIndex,
    );
    return idx >= 0 ? idx : 0;
  }, [activeIndex, mediaGalleryEntries]);

  const canPrev = activeIndex > 0;
  const canNext = activeIndex >= 0 && activeIndex < attachments.length - 1;

  // Reset per-attachment view state and load full-res blob URL (non-lightbox Dialog path)
  useEffect(() => {
    if (!open || !activeAtt || useMediaLightbox) {
      setBlobUrl(null);
      setThumbUrl(null);
      setTextPreview(null);
      setError(null);
      setLoading(false);
      setZoom(1);
      setPdfPageCount(null);
      setDownloadNote(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setBlobUrl(null);
    setThumbUrl(null);
    setTextPreview(null);
    setZoom(1);
    setPdfPageCount(null);
    setDownloadNote(null);

    // First, so an image that is its own thumbnail is downloaded once
    if (resolveThumbUrl && classifyAttachmentKind(activeAtt) === "image") {
      void resolveThumbUrl(activeAtt)
        .then((url) => {
          if (!cancelled) setThumbUrl(url);
        })
        .catch(() => {});
    }
    void resolveBlobUrl(activeAtt)
      .then(async (url) => {
        if (cancelled) return;
        setBlobUrl(url);
        if (classifyAttachmentKind(activeAtt) === "text") {
          try {
            const res = await fetch(url);
            const raw = await res.text();
            if (!cancelled) {
              setTextPreview(
                raw.length > 100_000
                  ? `${raw.slice(0, 100_000)}\n\n…(truncated)`
                  : raw,
              );
            }
          } catch {
            // Keep fallback
          }
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError(isZh ? "附件加载失败，请重试" : "Failed to load attachment");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, activeAtt, useMediaLightbox, resolveBlobUrl, resolveThumbUrl, isZh]);

  // Keyboard navigation (Left / Right) when dialog is open
  useEffect(() => {
    if (!open || useMediaLightbox || attachments.length <= 1) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft" && canPrev) {
        e.preventDefault();
        onSelectIndex(activeIndex - 1);
      } else if (e.key === "ArrowRight" && canNext) {
        e.preventDefault();
        onSelectIndex(activeIndex + 1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, attachments.length, activeIndex, canPrev, canNext, onSelectIndex]);

  const handleDownload = useCallback(async () => {
    if (!activeAtt || !blobUrl || downloading) return;
    setDownloading(true);
    setDownloadNote(null);
    try {
      const res = await fetch(blobUrl);
      const blob = await res.blob();
      const dataBase64 = await blobToBase64(blob);
      const saved = await saveDownloadedFile({
        filename: activeAtt.name || `attachment-${activeAtt.id}`,
        mime: mime || blob.type || "application/octet-stream",
        dataBase64,
      });
      setDownloadNote(
        isZh ? `已保存：${saved.location}` : `Saved: ${saved.location}`,
      );
    } catch {
      // Fallback: direct anchor download
      try {
        const a = document.createElement("a");
        a.href = blobUrl;
        a.download = activeAtt.name || `attachment-${activeAtt.id}`;
        document.body.appendChild(a);
        a.click();
        a.remove();
      } catch {
        setDownloadNote(isZh ? "下载失败" : "Download failed");
      }
    } finally {
      setDownloading(false);
    }
  }, [activeAtt, blobUrl, downloading, mime, isZh]);

  const handleOpenExternal = useCallback(() => {
    if (!blobUrl) return;
    window.open(blobUrl, "_blank", "noopener,noreferrer");
  }, [blobUrl]);

  const showZoomControls = (kind === "image" || kind === "pdf") && Boolean(blobUrl) && !loading && !error;

  if (useMediaLightbox && mediaGalleryEntries.length > 0) {
    return (
      <MediaLightbox
        open
        items={mediaGalleryEntries.map((entry) => entry.item)}
        activeIndex={activeMediaGalleryIndex}
        onSelectIndex={(galleryIdx) => {
          const entry = mediaGalleryEntries[galleryIdx];
          if (entry) onSelectIndex(entry.originalIndex);
        }}
        onClose={() => onOpenChange(false)}
        isZh={isZh}
        testId="task-attachment-preview-dialog"
      />
    );
  }

  return (
    <Dialog
      open={Boolean(activeAtt)}
      onOpenChange={onOpenChange}
      maxWidth="xl"
      className="w-[min(94vw,860px)]"
      data-testid="task-attachment-preview-dialog"
    >
      {activeAtt ? (
        <>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 break-all pr-6 text-sm">
              {kind === "image" ? (
                <ImageIcon size={14} className="shrink-0 text-foreground-muted" />
              ) : kind === "video" ? (
                <Film size={14} className="shrink-0 text-foreground-muted" />
              ) : kind === "audio" ? (
                <FileAudio size={14} className="shrink-0 text-foreground-muted" />
              ) : kind === "pdf" || kind === "text" ? (
                <FileText size={14} className="shrink-0 text-foreground-muted" />
              ) : (
                <Paperclip size={14} className="shrink-0 text-foreground-muted" />
              )}
              <span className="truncate">
                {activeAtt.name || (isZh ? "附件预览" : "Attachment")}
              </span>
              {attachments.length > 1 ? (
                <span className="shrink-0 font-mono text-xs font-normal text-foreground-muted">
                  ({activeIndex + 1}/{attachments.length})
                </span>
              ) : null}
            </DialogTitle>
          </DialogHeader>

          <DialogBody className="flex flex-col items-center gap-3">
            {loading && thumbUrl ? (
              <div
                className="relative flex max-h-[68vh] w-full items-center justify-center overflow-hidden rounded-xl border border-border-outline bg-surface-muted/30 p-2"
                data-testid="task-attachment-preview-thumb"
              >
                <img
                  src={thumbUrl}
                  alt={activeAtt.name || "attachment"}
                  width={activeAtt.width || undefined}
                  height={activeAtt.height || undefined}
                  className="max-h-[64vh] max-w-full rounded-lg object-contain"
                />
                <span
                  className="absolute right-3 bottom-3 flex rounded-full border border-border-outline bg-surface p-1.5 text-foreground-muted"
                  role="status"
                  aria-label={isZh ? "正在加载原图" : "Loading the full image"}
                >
                  <Loader2 size={14} className="animate-spin" />
                </span>
              </div>
            ) : loading ? (
              <div className="flex h-[50vh] w-full flex-col items-center justify-center gap-2 rounded-xl border border-border-outline bg-surface-muted/30 text-xs text-foreground-muted">
                <Loader2 size={22} className="animate-spin" />
                <span>{isZh ? "正在加载附件…" : "Loading attachment…"}</span>
              </div>
            ) : error ? (
              <div className="flex h-[40vh] w-full flex-col items-center justify-center gap-2 rounded-xl border border-border-outline bg-surface-muted/30 px-4 text-center text-xs text-foreground-muted">
                <Paperclip size={26} strokeWidth={1.5} />
                <span>{error}</span>
              </div>
            ) : blobUrl ? (
              kind === "image" ? (
                <div className="flex max-h-[68vh] w-full items-center justify-center overflow-auto rounded-xl border border-border-outline bg-surface-muted/30 p-2">
                  <img
                    src={blobUrl}
                    alt={activeAtt.name || "attachment"}
                    onClick={() => setZoom((z) => (z > 1 ? 1 : 2))}
                    style={
                      zoom !== 1
                        ? { width: `${Math.round(clampZoom(zoom) * 100)}%`, maxWidth: "none" }
                        : undefined
                    }
                    className={
                      zoom > 1
                        ? "h-auto cursor-zoom-out rounded-lg object-contain"
                        : "max-h-[64vh] max-w-full cursor-zoom-in rounded-lg object-contain"
                    }
                  />
                </div>
              ) : kind === "video" ? (
                <div className="flex w-full items-center justify-center overflow-hidden rounded-xl border border-border-outline bg-black">
                  <video
                    key={blobUrl}
                    src={blobUrl}
                    controls
                    playsInline
                    preload="metadata"
                    className="max-h-[68vh] w-full"
                  />
                </div>
              ) : kind === "audio" ? (
                <div className="flex w-full flex-col items-center justify-center gap-4 rounded-xl border border-border-outline bg-surface-muted/30 px-6 py-10">
                  <FileAudio size={36} strokeWidth={1.5} className="text-foreground-muted" />
                  <span className="break-all text-center text-sm font-medium text-foreground">
                    {activeAtt.name}
                  </span>
                  <audio key={blobUrl} src={blobUrl} controls className="w-full max-w-md" />
                </div>
              ) : kind === "pdf" ? (
                <PdfCanvasViewer
                  blobUrl={blobUrl}
                  zoom={zoom}
                  isZh={isZh}
                  onPageCount={setPdfPageCount}
                />
              ) : isDocx ? (
                <div className="h-[68vh] w-full overflow-auto rounded-xl border border-border-outline bg-surface">
                  <DocxViewer blobUrl={blobUrl} isZh={isZh} />
                </div>
              ) : isXlsx ? (
                <div className="h-[68vh] w-full overflow-hidden rounded-xl border border-border-outline bg-surface">
                  <XlsxViewer blobUrl={blobUrl} isZh={isZh} />
                </div>
              ) : kind === "text" && textPreview !== null ? (
                <pre className="max-h-[65vh] w-full overflow-auto whitespace-pre-wrap break-words rounded-xl border border-border-outline bg-surface-muted/30 p-4 font-mono text-xs leading-relaxed text-foreground">
                  {textPreview}
                </pre>
              ) : (
                <div className="flex w-full flex-col items-center justify-center gap-3 rounded-xl border border-border-outline bg-surface-muted/30 px-6 py-12 text-center">
                  <FileText size={36} strokeWidth={1.5} className="text-foreground-muted" />
                  <div className="flex flex-col gap-1">
                    <span className="break-all text-sm font-medium text-foreground">
                      {activeAtt.name || (isZh ? "未命名文件" : "Untitled file")}
                    </span>
                    <span className="font-mono text-xs text-foreground-muted">
                      {mime} · {formatBytes(activeAtt.size)}
                    </span>
                  </div>
                  <p className="max-w-xs text-xs text-foreground-muted">
                    {isZh
                      ? "该格式暂不支持应用内直接渲染，请点击下方按钮下载查看。"
                      : "Inline preview is not available for this file type. Download to view."}
                  </p>
                </div>
              )
            ) : null}

            {/* Metadata + Zoom bar: as tall without the zoom buttons, so nothing moves when they show */}
            <div className="flex min-h-7 w-full flex-wrap items-center justify-between gap-2 text-xs text-foreground-muted sm:min-h-6">
              <div className="flex items-center gap-2 font-mono">
                <span>{formatBytes(activeAtt.size)}</span>
                {pdfPageCount ? (
                  <span>
                    · {isZh ? `共 ${pdfPageCount} 页` : `${pdfPageCount} pages`}
                  </span>
                ) : null}
                {downloadNote ? (
                  <span className="font-sans text-accent">· {downloadNote}</span>
                ) : null}
              </div>
              {showZoomControls ? (
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-xs"
                    onClick={() => setZoom((z) => stepZoom(z, -1))}
                    aria-label={isZh ? "缩小" : "Zoom out"}
                  >
                    <ZoomOut size={12} />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => setZoom(1)}
                    className="min-w-[46px] font-mono text-[11px]"
                  >
                    {Math.round(clampZoom(zoom) * 100)}%
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-xs"
                    onClick={() => setZoom((z) => stepZoom(z, 1))}
                    aria-label={isZh ? "放大" : "Zoom in"}
                  >
                    <ZoomIn size={12} />
                  </Button>
                </div>
              ) : null}
            </div>
          </DialogBody>

          <DialogFooter className="flex-wrap justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {attachments.length > 1 ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!canPrev}
                    onClick={() => onSelectIndex(activeIndex - 1)}
                    aria-label={isZh ? "上一个附件" : "Previous attachment"}
                  >
                    <ChevronLeft size={14} />
                    <span className="max-sm:hidden">
                      {isZh ? "上一个" : "Prev"}
                    </span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!canNext}
                    onClick={() => onSelectIndex(activeIndex + 1)}
                    aria-label={isZh ? "下一个附件" : "Next attachment"}
                  >
                    <span className="max-sm:hidden">
                      {isZh ? "下一个" : "Next"}
                    </span>
                    <ChevronRight size={14} />
                  </Button>
                </>
              ) : null}
            </div>

            <div className="flex items-center gap-2">
              {blobUrl ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={downloading}
                    onClick={() => void handleDownload()}
                  >
                    {downloading ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <Download size={13} />
                    )}
                    <span>{isZh ? "下载" : "Download"}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={handleOpenExternal}
                    className="max-sm:hidden"
                  >
                    <ExternalLink size={13} />
                    <span>{isZh ? "新窗口" : "Open"}</span>
                  </Button>
                </>
              ) : null}
              <Button
                type="button"
                variant="default"
                size="sm"
                onClick={() => onOpenChange(false)}
              >
                {isZh ? "关闭" : "Close"}
              </Button>
            </div>
          </DialogFooter>
        </>
      ) : null}
    </Dialog>
  );
}
