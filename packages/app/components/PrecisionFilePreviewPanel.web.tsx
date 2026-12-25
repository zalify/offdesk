import React from "react";
import { FileCode2 } from "lucide-react";
import type { PrecisionFileNode } from "@/lib/precisionFilesHelpers";
import { PrecisionRemoteFilePreview } from "./PrecisionRemoteFilePreview.web";

export interface PrecisionFilePreviewPanelProps {
  selectedFile: PrecisionFileNode | null;
  liveMode: boolean;
  machineId: string;
  currentPath: string;
  isZh: boolean;
  onBackToTree?: () => void;
  /** It has the whole detail: its name and buttons are in the detail's bar. */
  asPage?: boolean;
  onReferenceInChat?: (filePath: string, machineId: string) => void;
}

export function PrecisionFilePreviewPanel({
  selectedFile,
  liveMode,
  machineId,
  currentPath,
  isZh,
  onBackToTree,
  asPage = false,
  onReferenceInChat,
}: PrecisionFilePreviewPanelProps) {
  if (!selectedFile) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-foreground-muted">
        <FileCode2 size={28} strokeWidth={1.5} className="opacity-50" />
        <div className="text-[13px] font-medium text-foreground-secondary">
          {isZh ? "选择一个文件预览内容" : "Select a file to preview"}
        </div>
        <div className="max-w-[260px] text-xs">
          {isZh
            ? "支持实时查看代码、Markdown、下载二进制文件，或一键 @ 引用到当前对话。"
            : "Inspect code, Markdown, download binaries, or @ cite directly in chat."}
        </div>
      </div>
    );
  }

  if (liveMode && machineId) {
    return (
      <PrecisionRemoteFilePreview
        machineId={machineId}
        path={selectedFile.path}
        cwd={currentPath}
        onBackToTree={onBackToTree}
        asPage={asPage}
        onReferenceInChat={
          onReferenceInChat ? (p) => onReferenceInChat(p, machineId) : undefined
        }
      />
    );
  }

  // Static fallback (unit tests / non-live preview)
  return (
    <div className="flex flex-1 flex-col overflow-auto p-4 font-mono text-xs text-foreground">
      <div className="mb-2 font-sans text-sm font-semibold">
        {selectedFile.name}
      </div>
      <pre className="m-0 whitespace-pre-wrap">
        {selectedFile.content ?? ""}
      </pre>
    </div>
  );
}
