import React, { useEffect, useMemo, useRef, useState } from "react";
import { FileText, Loader2 } from "lucide-react";
import {
  canvasOutputScale,
  isPasswordError,
  layoutPage,
  pdfAssetUrls,
  pixelRatio,
} from "@/lib/pdfPreview";

// Renders a PDF blob with pdf.js onto <canvas> pages. Used instead of
// <iframe src={blobUrl}> everywhere: Android WebView has no built-in PDF
// viewer, so an iframe shows a blank pane there (iOS WKWebView and desktop
// browsers happen to render it, which hid the problem).

const DEFAULT_CONTAINER_CLASS =
  "flex h-[65vh] w-full flex-col gap-3 overflow-auto rounded-xl border border-border-outline bg-surface-muted/40 p-3";

export interface PdfCanvasViewerProps {
  blobUrl: string;
  zoom: number;
  isZh: boolean;
  onPageCount?: (count: number) => void;
  /** Replaces the default scroll-container classes (fixed 65vh card). */
  className?: string;
}

interface PdfPageHandle {
  getViewport: (opts: { scale: number }) => { width: number; height: number };
  render: (opts: {
    canvas: HTMLCanvasElement;
    canvasContext?: CanvasRenderingContext2D;
    viewport: { width: number; height: number };
    transform?: number[];
  }) => { promise: Promise<void>; cancel?: () => void };
}

interface PdfDocumentHandle {
  numPages: number;
  getPage: (pageNumber: number) => Promise<PdfPageHandle>;
  destroy?: () => Promise<void>;
}

function PdfPageCanvas({
  doc,
  pageNumber,
  containerWidth,
  zoom,
}: {
  doc: PdfDocumentHandle;
  pageNumber: number;
  containerWidth: number;
  zoom: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    let renderTask: { promise: Promise<void>; cancel?: () => void } | null = null;

    void doc.getPage(pageNumber).then((page) => {
      if (cancelled) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const baseViewport = page.getViewport({ scale: 1 });
      const layout = layoutPage(
        baseViewport.width,
        baseViewport.height,
        Math.max(240, containerWidth - 24),
        zoom,
      );
      const dpr = pixelRatio(
        typeof window !== "undefined" ? window.devicePixelRatio : 1,
      );
      const outputScale = canvasOutputScale(layout, dpr);
      canvas.width = Math.max(1, Math.floor(layout.cssWidth * outputScale));
      canvas.height = Math.max(1, Math.floor(layout.cssHeight * outputScale));
      canvas.style.width = `${Math.floor(layout.cssWidth)}px`;
      canvas.style.height = `${Math.floor(layout.cssHeight)}px`;

      const viewport = page.getViewport({ scale: layout.scale });
      const transform =
        outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined;
      renderTask = page.render({
        canvas,
        viewport,
        transform,
      });
      void renderTask.promise.catch(() => {
        // Ignore cancellation errors on re-render/unmount.
      });
    });

    return () => {
      cancelled = true;
      try {
        renderTask?.cancel?.();
      } catch {
        // Ignore cancel errors.
      }
    };
  }, [doc, pageNumber, containerWidth, zoom]);

  return (
    <canvas
      ref={canvasRef}
      className="mx-auto block rounded-md bg-white shadow-sm"
    />
  );
}

export function PdfCanvasViewer({
  blobUrl,
  zoom,
  isZh,
  onPageCount,
  className,
}: PdfCanvasViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(560);
  const [pdfDoc, setPdfDoc] = useState<PdfDocumentHandle | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      if (w > 0) setContainerWidth(w);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    let activeTask: { destroy: () => Promise<void> } | null = null;
    setLoading(true);
    setError(null);
    setPdfDoc(null);

    void (async () => {
      try {
        const res = await fetch(blobUrl);
        const buf = await res.arrayBuffer();
        if (cancelled) return;

        const [pdfjs, workerMod] = await Promise.all([
          import("pdfjs-dist/legacy/build/pdf.mjs"),
          import("pdfjs-dist/legacy/build/pdf.worker.mjs"),
        ]);
        if (cancelled) return;

        (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = workerMod;
        const assets = pdfAssetUrls(
          typeof document !== "undefined" ? document.baseURI : "http://localhost/",
        );
        const loadingTask = pdfjs.getDocument({
          data: new Uint8Array(buf),
          ...assets,
        });
        activeTask = loadingTask;
        const loaded = (await loadingTask.promise) as unknown as PdfDocumentHandle;
        if (cancelled) {
          void loadingTask.destroy().catch(() => {});
          return;
        }
        setPdfDoc(loaded);
        onPageCount?.(loaded.numPages);
      } catch (err) {
        if (cancelled) return;
        if (isPasswordError(err)) {
          setError(
            isZh ? "该 PDF 已加密，请下载后查看。" : "This PDF is password-protected. Please download to view.",
          );
        } else {
          setError(
            isZh ? "PDF 渲染失败，可尝试下载或外部打开。" : "Failed to render PDF. Try downloading it.",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      if (activeTask) {
        void activeTask.destroy().catch(() => {});
      }
    };
  }, [blobUrl, isZh, onPageCount]);

  const pageNumbers = useMemo(() => {
    if (!pdfDoc) return [];
    // Cap rendered pages to keep mobile memory bounded while still covering typical docs
    const count = Math.min(pdfDoc.numPages, 50);
    return Array.from({ length: count }, (_, idx) => idx + 1);
  }, [pdfDoc]);

  return (
    <div
      ref={containerRef}
      data-testid="pdf-canvas-viewer"
      className={className ?? DEFAULT_CONTAINER_CLASS}
    >
      {loading ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-xs text-foreground-muted">
          <Loader2 size={20} className="animate-spin" />
          <span>{isZh ? "正在渲染 PDF…" : "Rendering PDF…"}</span>
        </div>
      ) : error ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 text-center text-xs text-foreground-muted">
          <FileText size={28} strokeWidth={1.5} />
          <span>{error}</span>
        </div>
      ) : pdfDoc ? (
        <>
          {pageNumbers.map((n) => (
            <div key={n} className="flex flex-col items-center gap-1">
              <PdfPageCanvas
                doc={pdfDoc}
                pageNumber={n}
                containerWidth={containerWidth}
                zoom={zoom}
              />
              {pdfDoc.numPages > 1 ? (
                <span className="font-mono text-[10px] text-foreground-muted">
                  {n} / {pdfDoc.numPages}
                </span>
              ) : null}
            </div>
          ))}
          {pdfDoc.numPages > pageNumbers.length ? (
            <div className="py-2 text-center text-xs text-foreground-muted">
              {isZh
                ? `仅预览前 ${pageNumbers.length} 页（共 ${pdfDoc.numPages} 页），完整内容请下载查看`
                : `Showing first ${pageNumbers.length} of ${pdfDoc.numPages} pages. Download for full file.`}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
