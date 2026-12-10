import React, { useEffect, useState } from "react";
import {
  ArrowLeft,
  AtSign,
  Download,
  FileArchive,
  FileCode2,
  Loader2,
} from "lucide-react";
import { pathBasename } from "@/lib/assistantAttach";
import { fetchRemoteFile } from "@/lib/fetchRemoteFile";
import { useI18n } from "@/lib/i18n";
import {
  fetchPrecisionRemotePreview,
  type RemoteFilePreview,
} from "@/lib/usePrecisionRemoteFiles";

export interface PrecisionRemoteFilePreviewProps {
  machineId: string;
  path: string;
  cwd?: string;
  onBackToTree: () => void;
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
  const fileName = pathBasename(path);

  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [preview, setPreview] = useState<RemoteFilePreview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setPreview(null);

    const ext = fileName.toLowerCase().split(".").pop() ?? "";
    const knownBinaryExts = new Set([
      "dmg",
      "pkg",
      "zip",
      "tar",
      "gz",
      "exe",
      "msi",
      "app",
      "pdf",
      "png",
      "jpg",
      "jpeg",
      "gif",
      "webp",
      "ico",
      "icns",
      "woff",
      "woff2",
      "ttf",
    ]);

    if (knownBinaryExts.has(ext)) {
      setPreview({
        path,
        name: fileName,
        mime: "application/octet-stream",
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
    setDownloading(true);
    void fetchRemoteFile({ machineId, path, cwd }).finally(() => {
      setDownloading(false);
    });
  };

  const lines =
    preview && !preview.isBinary && typeof preview.content === "string"
      ? preview.content.split("\n")
      : null;

  return (
    <div
      data-testid="precision-remote-file-preview"
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        minHeight: 0,
        background: "rgb(var(--color-bg-2))",
        color: "rgb(var(--color-fg-0))",
      }}
    >
      {/* 40px flush header matching Chat sub-header */}
      <div
        style={{
          boxSizing: "border-box",
          height: 40,
          flexShrink: 0,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          padding: "0 12px",
          borderBottom: "1px solid rgb(var(--color-line-soft))",
          background: "rgb(var(--color-bg-2))",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            minWidth: 0,
            overflow: "hidden",
          }}
        >
          <button
            type="button"
            className="odk-btn odk-btn--xs odk-btn--ghost"
            onClick={onBackToTree}
            title={isZh ? "返回文件目录" : "Back to files"}
            style={{ padding: "0 6px" }}
          >
            <ArrowLeft size={14} strokeWidth={1.8} />
          </button>
          <FileCode2
            size={14}
            strokeWidth={1.75}
            style={{ color: "rgb(var(--color-fg-2))", flexShrink: 0 }}
          />
          <span
            style={{
              fontSize: 13,
              fontWeight: 600,
              color: "rgb(var(--color-fg-0))",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
            title={path}
          >
            {fileName}
          </span>
        </div>

        <div style={{ display: "inline-flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
          {onReferenceInChat ? (
            <button
              type="button"
              className="odk-btn odk-btn--xs"
              onClick={() => onReferenceInChat(path)}
              title={isZh ? "在对话中 @ 引用此文件" : "Reference in chat"}
            >
              <AtSign size={12} strokeWidth={1.8} />
              <span>{isZh ? "引用" : "Cite"}</span>
            </button>
          ) : null}
          <button
            type="button"
            className="odk-btn odk-btn--xs odk-btn--primary"
            disabled={downloading}
            onClick={handleDownload}
            data-testid="precision-file-download-btn"
          >
            {downloading ? (
              <Loader2 size={12} className="animate-spin" />
            ) : (
              <Download size={12} strokeWidth={2} />
            )}
            <span>{downloading ? (isZh ? "下载中…" : "Downloading…") : isZh ? "下载" : "Download"}</span>
          </button>
        </div>
      </div>

      {/* File path strip */}
      <div
        style={{
          padding: "5px 14px",
          borderBottom: "1px solid rgb(var(--color-line-soft))",
          background: "rgb(var(--color-bg-0))",
          fontFamily: "var(--font-mono)",
          fontSize: 11,
          color: "rgb(var(--color-fg-3))",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
          flexShrink: 0,
        }}
        title={path}
      >
        {path}
      </div>

      {/* Preview body */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflow: "auto",
          background: "rgb(var(--color-bg-2))",
        }}
      >
        {loading ? (
          <div
            style={{
              height: "100%",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              fontSize: 13,
              color: "rgb(var(--color-fg-3))",
            }}
          >
            <Loader2 size={15} className="animate-spin" />
            <span>{isZh ? "正在读取文件…" : "Loading file…"}</span>
          </div>
        ) : error ? (
          <div
            style={{
              height: "100%",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 10,
              padding: 24,
              textAlign: "center",
            }}
          >
            <div style={{ fontSize: 13.5, fontWeight: 500, color: "rgb(var(--color-fg-0))" }}>
              {isZh ? "无法直接预览此文件" : "Cannot preview this file"}
            </div>
            <div style={{ fontSize: 12.5, color: "rgb(var(--color-fg-3))", maxWidth: 360 }}>
              {error}
            </div>
            <button
              type="button"
              className="odk-btn odk-btn--sm odk-btn--primary"
              disabled={downloading}
              onClick={handleDownload}
            >
              <Download size={14} strokeWidth={2} />
              <span>{isZh ? "下载到本地" : "Download file"}</span>
            </button>
          </div>
        ) : preview?.isBinary ? (
          <div
            style={{
              height: "100%",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 12,
              padding: 24,
              textAlign: "center",
            }}
          >
            <div
              style={{
                width: 48,
                height: 48,
                borderRadius: 12,
                border: "1px solid rgb(var(--color-line-soft))",
                background: "rgb(var(--color-bg-0))",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "rgb(var(--color-fg-1))",
              }}
            >
              <FileArchive size={22} strokeWidth={1.6} />
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 4, maxWidth: 380 }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: "rgb(var(--color-fg-0))" }}>
                {fileName}
              </div>
              <div style={{ fontSize: 12.5, color: "rgb(var(--color-fg-3))", lineHeight: 1.5 }}>
                {isZh
                  ? "该文件为安装包或二进制文件，点击下方按钮可从远端机器下载到本机。"
                  : "This is a binary or installer package. Click below to download it from the remote machine."}
              </div>
            </div>
            <button
              type="button"
              className="odk-btn odk-btn--primary"
              disabled={downloading}
              onClick={handleDownload}
            >
              {downloading ? (
                <Loader2 size={15} className="animate-spin" />
              ) : (
                <Download size={15} strokeWidth={2} />
              )}
              <span>
                {downloading
                  ? isZh
                    ? "正在下载…"
                    : "Downloading…"
                  : isZh
                    ? `下载 ${fileName}`
                    : `Download ${fileName}`}
              </span>
            </button>
          </div>
        ) : lines ? (
          <pre
            style={{
              margin: 0,
              padding: "12px 0",
              fontFamily: "var(--font-mono)",
              fontSize: 12,
              lineHeight: "19px",
              color: "rgb(var(--color-fg-0))",
              tabSize: 2,
            }}
          >
            {lines.map((line: string, i: number) => (
              <div
                key={i}
                style={{
                  display: "flex",
                  padding: "0 14px 0 0",
                }}
              >
                <span
                  style={{
                    width: 44,
                    flexShrink: 0,
                    paddingRight: 12,
                    textAlign: "right",
                    userSelect: "none",
                    color: "rgb(var(--color-fg-3))",
                    opacity: 0.7,
                  }}
                >
                  {i + 1}
                </span>
                <span style={{ whiteSpace: "pre", minWidth: 0 }}>{line || " "}</span>
              </div>
            ))}
          </pre>
        ) : null}
      </div>
    </div>
  );
}
