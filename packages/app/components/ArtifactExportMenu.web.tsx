import React, { useState } from "react";
import { Download, FileSpreadsheet, FileText, Loader2, Printer } from "lucide-react";
import type { DraftDatabase } from "@/lib/api";
import {
  exportDatabaseToCsv,
  exportDatabaseToPdf,
  exportDatabaseToWord,
  exportMarkdownToMd,
  exportMarkdownToPdf,
  exportMarkdownToWord,
} from "@/lib/artifactExport";
import { showNotice } from "@/lib/workspaceToast";
import {
  IconButton,
  Menu,
  MenuItem,
  MenuPopup,
  MenuTrigger,
} from "@/components/odk-ui";

export type ArtifactExportSource = (
  | {
      kind: "doc";
      title: string;
      /** Returns full Markdown content (can hydrate on demand). */
      getContent: () => Promise<string> | string;
    }
  | {
      kind: "table";
      dbId: string;
      title: string;
      db?: DraftDatabase | null;
    }
) & {
  isZh: boolean;
};

export type ArtifactExportMenuProps = ArtifactExportSource & {
  size?: "icon-xs" | "icon-sm";
  className?: string;
  testId?: string;
  /** Stop click propagation when mounted inside clickable list cards. */
  stopPropagation?: boolean;
};

type ExportFormat = "pdf" | "word" | "raw";

/** Lives above the menu, so an export keeps running after the menu closes. */
export function useArtifactExport(props: ArtifactExportSource) {
  const { isZh } = props;
  const [busy, setBusy] = useState(false);

  const runExport = async (format: ExportFormat) => {
    if (busy) return;
    setBusy(true);
    try {
      if (props.kind === "doc") {
        const content = await props.getContent();
        if (format === "pdf") {
          const saved = await exportMarkdownToPdf(props.title, content);
          showNotice(
            isZh
              ? `已导出 PDF 文档（${saved.location}）`
              : `Exported PDF document (${saved.location})`,
          );
          return;
        }
        if (format === "word") {
          const saved = await exportMarkdownToWord(props.title, content);
          showNotice(
            isZh
              ? `已导出 Word 文档（${saved.location}）`
              : `Exported Word document (${saved.location})`,
          );
          return;
        }
        const saved = await exportMarkdownToMd(props.title, content);
        showNotice(
          isZh
            ? `已导出 Markdown（${saved.location}）`
            : `Exported Markdown (${saved.location})`,
        );
        return;
      }

      if (format === "pdf") {
        const saved = await exportDatabaseToPdf(props.dbId, { db: props.db, isZh });
        showNotice(
          isZh
            ? `已导出 PDF 文档（${saved.location}）`
            : `Exported PDF document (${saved.location})`,
        );
        return;
      }
      if (format === "word") {
        const saved = await exportDatabaseToWord(props.dbId, { db: props.db, isZh });
        showNotice(
          isZh
            ? `已导出 Word 文档（${saved.location}）`
            : `Exported Word document (${saved.location})`,
        );
        return;
      }
      const saved = await exportDatabaseToCsv(props.dbId, { db: props.db, isZh });
      showNotice(
        isZh
          ? `已导出 CSV 表格（${saved.location}）`
          : `Exported CSV table (${saved.location})`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showNotice(isZh ? `导出失败：${msg}` : `Export failed: ${msg}`);
    } finally {
      setBusy(false);
    }
  };

  return { busy, runExport };
}

/** The PDF / Word / Markdown (or CSV) items, for any menu that offers an export. */
export function ArtifactExportMenuItems({
  kind,
  isZh,
  busy,
  runExport,
}: {
  kind: ArtifactExportSource["kind"];
  isZh: boolean;
  busy: boolean;
  runExport: (format: ExportFormat) => Promise<void>;
}) {
  return (
    <>
      <MenuItem
        data-testid="artifact-export-pdf"
        disabled={busy}
        onClick={() => void runExport("pdf")}
      >
        <Printer size={14} />
        <span>{isZh ? "导出 PDF" : "Export PDF"}</span>
      </MenuItem>
      <MenuItem
        data-testid="artifact-export-word"
        disabled={busy}
        onClick={() => void runExport("word")}
      >
        <FileText size={14} />
        <span>{isZh ? "导出 Word (.docx)" : "Export Word (.docx)"}</span>
      </MenuItem>
      <MenuItem
        data-testid={kind === "doc" ? "artifact-export-md" : "artifact-export-csv"}
        disabled={busy}
        onClick={() => void runExport("raw")}
      >
        {kind === "doc" ? (
          <Download size={14} />
        ) : (
          <FileSpreadsheet size={14} />
        )}
        <span>
          {kind === "doc"
            ? isZh
              ? "导出 Markdown (.md)"
              : "Export Markdown (.md)"
            : isZh
              ? "导出表格 (.csv)"
              : "Export CSV (.csv)"}
        </span>
      </MenuItem>
    </>
  );
}

export function ArtifactExportMenu(props: ArtifactExportMenuProps) {
  const { isZh, size = "icon-xs", className, testId, stopPropagation = false } = props;
  const { busy, runExport } = useArtifactExport(props);

  const stop = (e: React.MouseEvent) => {
    if (stopPropagation) e.stopPropagation();
  };

  return (
    <Menu>
      <MenuTrigger
        render={
          <IconButton
            variant="ghost"
            size={size}
            disabled={busy}
            aria-label={isZh ? "导出" : "Export"}
            title={isZh ? "导出 PDF / Word" : "Export PDF / Word"}
            data-testid={testId ?? "artifact-export-trigger"}
            className={className}
            onClick={stop}
          >
            {busy ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
          </IconButton>
        }
      />
      <MenuPopup align="end" className="min-w-[168px]" onClick={stop}>
        <ArtifactExportMenuItems kind={props.kind} isZh={isZh} busy={busy} runExport={runExport} />
      </MenuPopup>
    </Menu>
  );
}
