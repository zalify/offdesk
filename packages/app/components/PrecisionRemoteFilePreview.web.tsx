import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  AtSign,
  Check,
  Download,
  FileArchive,
  FileCode2,
  Loader2,
  Pencil,
  RotateCcw,
  Save,
  X,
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
  Button,
  CodeEditorTextarea,
  SegmentedControl,
  SegmentedControlItem,
  HtmlContent,
} from "@/components/odk-ui";
import { PdfCanvasViewer } from "./PdfCanvasViewer.web";
import { DocxViewer } from "./DocxViewer.web";
import { HtmlPreviewFrame } from "./DraftArtifactStage.web";
import "./PrecisionChatPane.css";

const MARKDOWN_FILE_RE = /\.(md|markdown|mdx)$/i;
const HTML_FILE_RE = /\.html?$/i;

export interface PrecisionRemoteFilePreviewProps {
  machineId: string;
  path: string;
  cwd?: string;
  onBackToTree?: () => void;
  onReferenceInChat?: (path: string) => void;
}

export function PrecisionRemoteFilePreview({
  machineId,
  path,
  cwd,
  onBackToTree,
  onReferenceInChat,
}: PrecisionRemoteFilePreviewProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const secureStatus = useSecureConnectionStatus();
  const activeRouteKind = secureStatus?.routes?.find(
    (r) => r.hub_url === secureStatus.endpoint.hub_url,
  )?.kind;
  const fileName = pathBasename(path);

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

  const loadSeqRef = useRef(0);
  const savedNoticeTimerRef = useRef<number | null>(null);

  const isApplePlatform =
    typeof navigator !== "undefined" &&
    /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent || "");
  const saveShortcutLabel = isApplePlatform ? "⌘S" : "Ctrl+S";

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

    const ext = fileName.toLowerCase().split(".").pop() ?? "";
    const inlineMediaExts = new Set([
      "png",
      "jpg",
      "jpeg",
      "gif",
      "webp",
      "svg",
      "ico",
      "pdf",
      "docx",
    ]);

    if (inlineMediaExts.has(ext)) {
      const resolvedMime = inferMimeFromFilename(fileName);
      const loadInline = async (): Promise<Blob> => {
        try {
          return await downloadRemote({
            machineId,
            path,
            size: 0,
            api: { readRange: apiReadRange },
          });
        } catch {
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
        .catch(() => {
          if (cancelled) return;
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
        if (createdBlobUrl) URL.revokeObjectURL(createdBlobUrl);
      };
    }

    const knownBinaryExts = new Set([
      "apk",
      "aab",
      "ipa",
      "dmg",
      "pkg",
      "deb",
      "rpm",
      "zip",
      "tar",
      "gz",
      "7z",
      "rar",
      "exe",
      "msi",
      "app",
      "docx",
      "xlsx",
      "pptx",
      "icns",
      "mp4",
      "mov",
      "mkv",
      "mp3",
      "wav",
      "woff",
      "woff2",
      "ttf",
      "so",
      "dylib",
      "wasm",
      "bin",
      "iso",
    ]);

    if (knownBinaryExts.has(ext)) {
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
  }, [clearSavedNoticeTimer, cwd, fileName, isZh, machineId, path, reloadNonce]);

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
          mime: inferMimeFromFilename(fileName),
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
  const isMarkdown = MARKDOWN_FILE_RE.test(path);
  const isHtmlFile = HTML_FILE_RE.test(path);
  const [markdownView, setMarkdownView] = useState<"preview" | "source">("preview");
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
  const markdownHtml = useMemo(
    () => (markdownContent ? renderSafeMarkdownHtml(markdownContent, { simplifyLinks: true }) : ""),
    [markdownContent],
  );
  const showMarkdownPreview = markdownView === "preview" && markdownHtml !== "";
  const showHtmlFilePreview = markdownView === "preview" && htmlFileContent !== null;
  const canToggleRenderedPreview =
    markdownContent !== null || htmlFileContent !== null;

  const pdfBlobUrl =
    (inlineMedia?.mime === "application/pdf" ? inlineMedia.blobUrl : null) ||
    (preview?.isBinary && downloadResult?.saved?.mime === "application/pdf"
      ? downloadResult.saved.blobUrl
      : null) ||
    null;

  const DOCX_MIME =
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  const docxBlobUrl =
    (inlineMedia?.mime === DOCX_MIME ? inlineMedia.blobUrl : null) ||
    (preview?.isBinary && downloadResult?.saved?.mime === DOCX_MIME
      ? downloadResult.saved.blobUrl
      : null) ||
    null;

  return (
    <div
      data-testid="precision-remote-file-preview"
      className="flex h-full min-h-0 flex-col bg-surface text-foreground"
    >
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
      </div>

      {/* File path strip */}
      <div
        className="flex shrink-0 items-center justify-between gap-2 border-b border-border-outline bg-background px-3.5 py-1 font-mono text-[11px] text-foreground-muted"
        title={path}
      >
        <span className="min-w-0 truncate">{path}</span>
        {canToggleRenderedPreview && !isEditing ? (
          <SegmentedControl size="sm" className="shrink-0 font-sans">
            {(["preview", "source"] as const).map((view) => (
              <SegmentedControlItem
                key={view}
                aria-pressed={markdownView === view}
                onClick={() => setMarkdownView(view)}
                data-testid={`precision-file-md-${view}`}
              >
                {view === "preview" ? (isZh ? "预览" : "Preview") : isZh ? "源码" : "Source"}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        ) : null}
        {isDirty ? (
          <span className="shrink-0 font-sans text-[11px] font-medium text-amber-600 dark:text-amber-400">
            {isZh
              ? `未保存 · ${saveShortcutLabel} 保存`
              : `Unsaved · ${saveShortcutLabel} to save`}
          </span>
        ) : savedNotice ? (
          <span className="inline-flex shrink-0 items-center gap-1 font-sans text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
            <Check size={11} strokeWidth={2.2} />
            <span>{isZh ? "已保存" : "Saved"}</span>
          </span>
        ) : null}
      </div>

      {/* Save error / conflict banner */}
      {saveError ? (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-danger/25 bg-danger/10 px-3.5 py-1.5 text-xs text-danger">
          <span className="odk-selectable min-w-0 flex-1 break-words">{saveError}</span>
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
          <PdfCanvasViewer
            blobUrl={pdfBlobUrl}
            zoom={1}
            isZh={isZh}
            className="flex min-h-full w-full flex-col gap-3 bg-surface-muted/40 p-3"
          />
        ) : docxBlobUrl ? (
          <DocxViewer blobUrl={docxBlobUrl} isZh={isZh} />
        ) : (inlineMedia?.mime.startsWith("image/") && inlineMedia.blobUrl) ||
          (preview?.isBinary &&
            downloadResult?.saved?.blobUrl &&
            downloadResult.saved.mime?.startsWith("image/")) ? (
          <div className="flex min-h-full items-start justify-center p-3">
            <img
              src={inlineMedia?.blobUrl ?? downloadResult?.saved?.blobUrl}
              alt={fileName}
              className="h-auto max-w-full rounded-lg object-contain"
            />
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
