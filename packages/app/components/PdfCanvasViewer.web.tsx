import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileText, Loader2 } from "lucide-react";
import {
  canvasOutputScale,
  isPasswordError,
  layoutPage,
  pagesToRender,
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

/** Pages within this much of the visible area (one screen above and below) get a canvas. */
const NEAR_VIEWPORT_MARGIN = "100% 0px";

interface PageSize {
  width: number;
  height: number;
}

/** The nearest scrolling ancestor: the viewer itself, or the pane it sits in. */
function findScrollRoot(el: HTMLElement): HTMLElement | null {
  let node: HTMLElement | null = el;
  while (node) {
    const { overflowY } = window.getComputedStyle(node);
    if (overflowY === "auto" || overflowY === "scroll") return node;
    node = node.parentElement;
  }
  return null;
}

function PdfPageCanvas({
  doc,
  pageNumber,
  containerWidth,
  zoom,
  onBaseSize,
}: {
  doc: PdfDocumentHandle;
  pageNumber: number;
  containerWidth: number;
  zoom: number;
  onBaseSize: (pageNumber: number, size: PageSize) => void;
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
      onBaseSize(pageNumber, {
        width: baseViewport.width,
        height: baseViewport.height,
      });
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
  }, [doc, pageNumber, containerWidth, zoom, onBaseSize]);

  // Zero the backing store when the page scrolls away: WebKit keeps a
  // detached canvas's memory until GC, and that counts toward its cap.
  useEffect(() => {
    const canvas = canvasRef.current;
    return () => {
      if (!canvas) return;
      canvas.width = 0;
      canvas.height = 0;
    };
  }, []);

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
  const pageRefs = useRef(new Map<number, HTMLDivElement>());
  const [containerWidth, setContainerWidth] = useState(560);
  const [pdfDoc, setPdfDoc] = useState<PdfDocumentHandle | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // Page sizes in PDF units: page 1's stands in for pages not drawn yet.
  const [firstPageSize, setFirstPageSize] = useState<PageSize | null>(null);
  const [pageSizes, setPageSizes] = useState<Record<number, PageSize>>({});
  const [nearViewport, setNearViewport] = useState<ReadonlySet<number>>(
    () => new Set<number>(),
  );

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
    setFirstPageSize(null);
    setPageSizes({});
    setNearViewport(new Set<number>());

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
        const first = (await loaded.getPage(1)).getViewport({ scale: 1 });
        if (cancelled) return;
        setFirstPageSize({ width: first.width, height: first.height });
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

  // Track which page slots are within a screen of the visible area. The
  // root is whichever element scrolls (the viewer, or the pane around it),
  // so the margin applies to that scroller and not the window.
  useEffect(() => {
    const container = containerRef.current;
    if (!pdfDoc || !container || typeof IntersectionObserver === "undefined") {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        setNearViewport((prev) => {
          const next = new Set(prev);
          for (const entry of entries) {
            const page = Number((entry.target as HTMLElement).dataset.page);
            if (entry.isIntersecting) next.add(page);
            else next.delete(page);
          }
          return next;
        });
      },
      { root: findScrollRoot(container), rootMargin: NEAR_VIEWPORT_MARGIN },
    );
    for (const el of pageRefs.current.values()) observer.observe(el);
    return () => observer.disconnect();
  }, [pdfDoc]);

  const handleBaseSize = useCallback((pageNumber: number, size: PageSize) => {
    setPageSizes((prev) => {
      const old = prev[pageNumber];
      if (old && old.width === size.width && old.height === size.height) return prev;
      return { ...prev, [pageNumber]: size };
    });
  }, []);

  const setPageRef = useCallback((pageNumber: number, el: HTMLDivElement | null) => {
    if (el) pageRefs.current.set(pageNumber, el);
    else pageRefs.current.delete(pageNumber);
  }, []);

  const pageNumbers = useMemo(() => {
    if (!pdfDoc) return [];
    return Array.from({ length: pdfDoc.numPages }, (_, idx) => idx + 1);
  }, [pdfDoc]);

  const rendered = useMemo(
    () => new Set(pdfDoc ? pagesToRender(nearViewport, pdfDoc.numPages) : []),
    [nearViewport, pdfDoc],
  );

  const fitWidth = Math.max(240, containerWidth - 24);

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
        pageNumbers.map((n) => {
          const size = pageSizes[n] ?? firstPageSize;
          const slot = size
            ? layoutPage(size.width, size.height, fitWidth, zoom)
            : null;
          return (
            <div key={n} className="flex flex-col items-center gap-1">
              <div
                ref={(el) => setPageRef(n, el)}
                data-page={n}
                className="mx-auto"
                style={
                  slot
                    ? {
                        width: `${Math.floor(slot.cssWidth)}px`,
                        height: `${Math.floor(slot.cssHeight)}px`,
                      }
                    : undefined
                }
              >
                {rendered.has(n) ? (
                  <PdfPageCanvas
                    doc={pdfDoc}
                    pageNumber={n}
                    containerWidth={containerWidth}
                    zoom={zoom}
                    onBaseSize={handleBaseSize}
                  />
                ) : (
                  <div className="h-full w-full rounded-md bg-white/60 shadow-sm" />
                )}
              </div>
              {pdfDoc.numPages > 1 ? (
                <span className="font-mono text-[10px] text-foreground-muted">
                  {n} / {pdfDoc.numPages}
                </span>
              ) : null}
            </div>
          );
        })
      ) : null}
    </div>
  );
}
