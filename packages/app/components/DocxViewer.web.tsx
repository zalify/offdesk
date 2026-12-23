import React, { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/cn";
import {
  parseDocxBytes,
  type DocxBlock,
  type DocxRun,
  type ParsedDocxDocument,
} from "@/lib/docxPreview";

export interface DocxViewerProps {
  blobUrl: string;
  isZh?: boolean;
  className?: string;
}

function renderRun(run: DocxRun, key: number): React.ReactNode {
  if (run.imageDataUrl) {
    return (
      <img
        key={key}
        src={run.imageDataUrl}
        alt=""
        className="my-2 inline-block max-h-[520px] max-w-full rounded-md border border-border-outline object-contain"
      />
    );
  }
  let node: React.ReactNode = run.text;
  if (run.code) {
    node = (
      <code className="rounded bg-surface-muted px-1 py-0.5 font-mono text-[0.9em] text-foreground">
        {node}
      </code>
    );
  }
  if (run.bold) node = <strong className="font-semibold">{node}</strong>;
  if (run.italic) node = <em className="italic">{node}</em>;
  if (run.underline) node = <span className="underline">{node}</span>;
  if (run.strike) node = <span className="line-through">{node}</span>;

  const style: React.CSSProperties | undefined = run.color
    ? { color: run.color }
    : undefined;

  if (run.href && /^https?:\/\//i.test(run.href)) {
    return (
      <a
        key={key}
        href={run.href}
        target="_blank"
        rel="noopener noreferrer"
        style={style}
        className="text-brand underline underline-offset-2 hover:opacity-80"
      >
        {node}
      </a>
    );
  }

  return style ? (
    <span key={key} style={style}>
      {node}
    </span>
  ) : (
    <React.Fragment key={key}>{node}</React.Fragment>
  );
}

function renderBlock(block: DocxBlock, key: number): React.ReactNode {
  if (block.kind === "table") {
    return (
      <div
        key={key}
        className="my-3 overflow-x-auto rounded-lg border border-border-outline"
      >
        <table className="w-full border-collapse text-left text-[13px] leading-relaxed">
          <tbody>
            {block.rows.map((row, rIdx) => {
              const headerLike = row.isHeader || rIdx === 0;
              return (
                <tr
                  key={rIdx}
                  className={cn(
                    "border-b border-border-outline last:border-b-0",
                    headerLike ? "bg-surface-muted/70 font-semibold" : "",
                  )}
                >
                  {row.cells.map((cell, cIdx) => {
                    const CellTag = headerLike ? "th" : "td";
                    return (
                      <CellTag
                        key={cIdx}
                        colSpan={cell.colSpan}
                        className="border-r border-border-outline px-3 py-2 align-top last:border-r-0"
                      >
                        {cell.blocks.length > 0 ? (
                          cell.blocks.map((b, bi) => renderBlock(b, bi))
                        ) : (
                          <span>&nbsp;</span>
                        )}
                      </CellTag>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  const alignClass =
    block.align === "center"
      ? "text-center"
      : block.align === "right"
        ? "text-right"
        : "";
  const content = block.runs.map((r, i) => renderRun(r, i));

  if (block.headingLevel === 0) {
    return (
      <h1
        key={key}
        className={cn(
          "mt-1 mb-4 border-b border-border-outline pb-2 text-[22px] font-bold tracking-tight text-foreground",
          alignClass,
        )}
      >
        {content}
      </h1>
    );
  }
  if (block.headingLevel === 1) {
    return (
      <h1
        key={key}
        className={cn(
          "mt-5 mb-2.5 text-[19px] font-bold tracking-tight text-foreground",
          alignClass,
        )}
      >
        {content}
      </h1>
    );
  }
  if (block.headingLevel === 2) {
    return (
      <h2
        key={key}
        className={cn(
          "mt-4 mb-2 text-[16.5px] font-semibold text-foreground",
          alignClass,
        )}
      >
        {content}
      </h2>
    );
  }
  if (block.headingLevel !== undefined && block.headingLevel >= 3) {
    return (
      <h3
        key={key}
        className={cn(
          "mt-3.5 mb-1.5 text-[14.5px] font-semibold text-foreground",
          alignClass,
        )}
      >
        {content}
      </h3>
    );
  }

  if (block.isQuote) {
    return (
      <blockquote
        key={key}
        className={cn(
          "my-2.5 border-l-3 border-brand/50 bg-surface-muted/40 py-1.5 pr-3 pl-3.5 text-[13.5px] leading-relaxed text-foreground-secondary",
          alignClass,
        )}
      >
        {content}
      </blockquote>
    );
  }

  if (block.listLevel !== undefined) {
    return (
      <div
        key={key}
        style={{ paddingLeft: `${block.listLevel * 20 + 6}px` }}
        className={cn(
          "my-1 flex items-start gap-2 text-[14px] leading-[1.65] text-foreground",
          alignClass,
        )}
      >
        <span className="mt-[2px] shrink-0 text-foreground-muted">•</span>
        <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">
          {content}
        </span>
      </div>
    );
  }

  return (
    <p
      key={key}
      className={cn(
        "my-2 whitespace-pre-wrap break-words text-[14px] leading-[1.7] text-foreground",
        alignClass,
      )}
    >
      {content}
    </p>
  );
}

export function DocxViewer({ blobUrl, isZh = true, className }: DocxViewerProps) {
  const [doc, setDoc] = useState<ParsedDocxDocument | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setDoc(null);

    fetch(blobUrl)
      .then((res) => res.arrayBuffer())
      .then((buf) => {
        if (cancelled) return;
        const parsed = parseDocxBytes(new Uint8Array(buf));
        setDoc(parsed);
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
      <div className="flex h-full items-center justify-center gap-2 p-6 text-[13px] text-foreground-muted">
        <Loader2 size={15} className="animate-spin" />
        <span>{isZh ? "正在解析 Word 文档…" : "Rendering Word document…"}</span>
      </div>
    );
  }

  if (error || !doc) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-1.5 p-6 text-center text-[13px] text-foreground-muted">
        <div className="font-medium text-foreground">
          {isZh ? "无法解析该 Word 文档" : "Could not render this Word document"}
        </div>
        {error ? <div className="max-w-[360px] text-xs">{error}</div> : null}
      </div>
    );
  }

  return (
    <div
      className={cn(
        "min-h-full w-full bg-surface-muted/35 p-4 sm:p-6",
        className,
      )}
      data-testid="docx-preview-viewer"
    >
      <div className="odk-selectable mx-auto w-full max-w-[780px] rounded-xl border border-border-outline bg-surface px-6 py-7 shadow-xs sm:px-9 sm:py-9">
        {doc.blocks.length === 0 ? (
          <div className="py-8 text-center text-sm text-foreground-muted">
            {isZh ? "文档内容为空" : "This Word document is empty"}
          </div>
        ) : (
          doc.blocks.map((block, idx) => renderBlock(block, idx))
        )}
      </div>
    </div>
  );
}
