import React, { useEffect, useState } from "react";
import { FileSpreadsheet, Loader2 } from "lucide-react";
import { UnstyledAction } from "@/components/odk-ui";
import { cn } from "@/lib/cn";
import { parseXlsxBytes, type ParsedXlsxWorkbook } from "@/lib/xlsxPreview";

export interface XlsxViewerProps {
  blobUrl: string;
  isZh?: boolean;
  className?: string;
}

export function XlsxViewer({
  blobUrl,
  isZh = true,
  className,
}: XlsxViewerProps) {
  const [workbook, setWorkbook] = useState<ParsedXlsxWorkbook | null>(null);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setWorkbook(null);
    setActiveSheetIdx(0);

    fetch(blobUrl)
      .then((res) => {
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        return res.arrayBuffer();
      })
      .then((buf) => {
        if (cancelled) return;
        const parsed = parseXlsxBytes(new Uint8Array(buf));
        setWorkbook(parsed);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [blobUrl]);

  if (loading) {
    return (
      <div
        data-testid="xlsx-viewer"
        className={cn(
          "flex h-full items-center justify-center gap-2 p-6 text-[13px] text-foreground-muted",
          className,
        )}
      >
        <Loader2 size={15} className="animate-spin" />
        <span>{isZh ? "正在解析 Excel 表格…" : "Rendering spreadsheet…"}</span>
      </div>
    );
  }

  if (error || !workbook) {
    return (
      <div
        data-testid="xlsx-viewer"
        className={cn(
          "flex h-full flex-col items-center justify-center gap-1.5 p-6 text-center text-[13px] text-foreground-muted",
          className,
        )}
      >
        <div className="font-medium text-foreground">
          {isZh ? "无法解析该 Excel 文件" : "Could not render this spreadsheet"}
        </div>
        {error ? <div className="max-w-[360px] text-xs">{error}</div> : null}
      </div>
    );
  }

  if (workbook.sheets.length === 0) {
    return (
      <div
        data-testid="xlsx-viewer"
        className={cn(
          "flex h-full items-center justify-center p-6 text-xs text-foreground-muted",
          className,
        )}
      >
        {isZh ? "该工作簿不包含工作表" : "This workbook contains no sheets"}
      </div>
    );
  }

  const safeIdx = Math.min(activeSheetIdx, workbook.sheets.length - 1);
  const activeSheet = workbook.sheets[safeIdx]!;
  const headerRow = activeSheet.rows[0] ?? [];
  const bodyRows = activeSheet.rows.slice(1);
  const isEmptySheet =
    activeSheet.rows.length === 0 || activeSheet.columnCount === 0;

  return (
    <div
      data-testid="xlsx-viewer"
      className={cn(
        "flex h-full min-h-0 w-full flex-col bg-surface text-foreground",
        className,
      )}
    >
      {/* Multi-sheet tab bar + dimensions badge */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-outline bg-background px-3 py-1.5">
        <div
          role="tablist"
          aria-label={isZh ? "工作表列表" : "Workbook sheets"}
          className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {workbook.sheets.map((sheet, idx) => {
            const isActive = idx === safeIdx;
            return (
              <UnstyledAction
                key={`${sheet.name}-${idx}`}
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveSheetIdx(idx)}
                className={cn(
                  "inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors",
                  isActive
                    ? "border-border-outline bg-surface font-semibold text-foreground shadow-2xs"
                    : "border-transparent bg-transparent text-foreground-muted hover:bg-surface-hover/70 hover:text-foreground",
                )}
              >
                <FileSpreadsheet
                  size={12}
                  strokeWidth={1.8}
                  className={cn(
                    "shrink-0",
                    isActive ? "text-brand" : "text-foreground-muted",
                  )}
                />
                <span className="max-w-[160px] truncate">{sheet.name}</span>
              </UnstyledAction>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums text-foreground-muted">
          {workbook.sheets.length > 1 ? (
            <span className="rounded bg-surface-muted/70 px-1.5 py-0.5">
              {isZh
                ? `${workbook.sheets.length} 个工作表`
                : `${workbook.sheets.length} sheets`}
            </span>
          ) : null}
          <span className="rounded bg-surface-muted/70 px-1.5 py-0.5">
            {activeSheet.totalRows} × {activeSheet.columnCount}
          </span>
        </div>
      </div>

      {/* Truncation warning banner */}
      {activeSheet.truncated ? (
        <div className="shrink-0 border-b border-border-outline bg-background px-3.5 py-1.5 text-[11.5px] text-foreground-muted">
          {isZh
            ? `表格预览已截断至前 ${activeSheet.rows.length} 行（共 ${activeSheet.totalRows} 行），下载文件可查看完整数据。`
            : `Preview truncated to the first ${activeSheet.rows.length} of ${activeSheet.totalRows} rows. Download the file for full data.`}
        </div>
      ) : null}

      {/* Table body or empty sheet fallback */}
      {isEmptySheet ? (
        <div className="flex flex-1 items-center justify-center p-6 text-xs text-foreground-muted">
          {isZh ? "该工作表为空" : "This sheet is empty"}
        </div>
      ) : (
        <div className="odk-selectable min-h-0 flex-1 overflow-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10 bg-background shadow-[0_1px_0_0_var(--border-outline)]">
              <tr>
                <th className="w-10 select-none border-b border-r border-border-outline px-2 py-1.5 text-right font-mono text-[10.5px] font-medium text-foreground-muted">
                  #
                </th>
                {Array.from({ length: activeSheet.columnCount }, (_, colIdx) => (
                  <th
                    key={colIdx}
                    className="whitespace-nowrap border-b border-r border-border-outline px-2.5 py-1.5 font-semibold text-foreground last:border-r-0"
                  >
                    {headerRow[colIdx] ?? ""}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bodyRows.map((row, rowIdx) => (
                <tr
                  key={rowIdx}
                  className="odd:bg-surface even:bg-background/40 hover:bg-surface-muted/40"
                >
                  <td className="select-none border-b border-r border-border-outline/70 px-2 py-1.5 text-right font-mono text-[10.5px] text-foreground-muted/80">
                    {rowIdx + 1}
                  </td>
                  {Array.from(
                    { length: activeSheet.columnCount },
                    (_, colIdx) => (
                      <td
                        key={colIdx}
                        className="max-w-[360px] whitespace-pre-wrap break-words border-b border-r border-border-outline/70 px-2.5 py-1.5 align-top font-mono text-[11.5px] text-foreground last:border-r-0"
                      >
                        {row[colIdx] ?? ""}
                      </td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
