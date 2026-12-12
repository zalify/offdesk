import React, { useEffect, useState } from "react";
import {
  ArrowLeft,
  AtSign,
  Download,
  FileArchive,
  FileCode2,
  Loader2,
} from "lucide-react";
import { readFile as apiReadFile, readRange as apiReadRange } from "@/lib/api";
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
  fetchPrecisionRemotePreview,
  type RemoteFilePreview,
} from "@/lib/usePrecisionRemoteFiles";
import { Button } from "@/components/odk-ui";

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

  useEffect(() => {
    let cancelled = false;
    let createdBlobUrl: string | null = null;
    setLoading(true);
    setError(null);
    setPreview(null);
    setInlineMedia(null);
    setDownloadResult(null);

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
  }, [fileName, isZh, machineId, path]);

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
              onClick={onBackToTree}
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
        </div>
      </div>

      {/* File path strip */}
      <div
        className="shrink-0 truncate border-b border-border-outline bg-background px-3.5 py-1 font-mono text-[11px] text-foreground-muted"
        title={path}
      >
        {path}
      </div>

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
              <span className="min-w-0 flex-1 break-all text-foreground-secondary">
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
            <span className="min-w-0 flex-1 break-all text-danger">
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
        ) : (inlineMedia?.mime === "application/pdf" && inlineMedia.blobUrl) ||
          (preview?.isBinary &&
            downloadResult?.saved?.blobUrl &&
            downloadResult.saved.mime === "application/pdf") ? (
          <iframe
            title={fileName}
            src={inlineMedia?.blobUrl ?? downloadResult?.saved?.blobUrl}
            className="h-full min-h-[70vh] w-full border-0 bg-white"
          />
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
