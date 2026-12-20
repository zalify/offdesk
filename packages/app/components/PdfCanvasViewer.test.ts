// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import fs from "node:fs";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import path from "node:path";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PdfCanvasViewer } from "./PdfCanvasViewer.web";

const DIR = path.dirname(fileURLToPath(import.meta.url)) as string;
const read = (file: string) =>
  fs.readFileSync(path.join(DIR, file), "utf8") as string;

describe("PdfCanvasViewer", () => {
  it("renders its scroll container with the loading state first", () => {
    const html = renderToStaticMarkup(
      createElement(PdfCanvasViewer, { blobUrl: "blob:x", zoom: 1, isZh: true }),
    );
    expect(html).toContain('data-testid="pdf-canvas-viewer"');
    expect(html).toContain("h-[65vh]");
    expect(html).toContain("正在渲染 PDF");
    expect(html).not.toContain("<iframe");
  });

  it("lets the caller replace the container classes", () => {
    const html = renderToStaticMarkup(
      createElement(PdfCanvasViewer, {
        blobUrl: "blob:x",
        zoom: 1,
        isZh: false,
        className: "min-h-full w-full",
      }),
    );
    expect(html).toContain('class="min-h-full w-full"');
    expect(html).not.toContain("h-[65vh]");
    expect(html).toContain("Rendering PDF");
  });
});

describe("PdfCanvasViewer draws only the pages near the viewport", () => {
  const src = read("PdfCanvasViewer.web.tsx");

  it("observes page slots against the scrolling ancestor", () => {
    expect(src).toContain("new IntersectionObserver(");
    expect(src).toContain("root: findScrollRoot(container)");
    expect(src).toContain("pagesToRender(nearViewport, pdfDoc.numPages)");
  });

  it("mounts a canvas only for rendered pages and frees it on unmount", () => {
    expect(src).toMatch(/rendered\.has\(n\) \? \(\s*<PdfPageCanvas/);
    expect(src).toContain("canvas.width = 0;");
  });

  it("no longer caps the preview at the first 50 pages", () => {
    expect(src).not.toContain("Math.min(pdfDoc.numPages, 50)");
    expect(src).not.toContain("仅预览前");
  });
});

describe("PDF previews render with pdf.js, never an iframe", () => {
  // Android WebView has no built-in PDF viewer: <iframe src={pdfBlob}> is a
  // blank pane there. Every PDF preview must go through PdfCanvasViewer.
  it("remote file preview uses PdfCanvasViewer for PDFs", () => {
    const src = read("PrecisionRemoteFilePreview.web.tsx");
    expect(src).toContain('from "./PdfCanvasViewer.web"');
    expect(src).toMatch(/pdfBlobUrl \? \([\s\S]*?<PdfCanvasViewer/);
    expect(src).not.toContain("<iframe");
  });

  it("task attachment preview keeps using the shared viewer", () => {
    const src = read("TaskAttachmentPreviewDialog.web.tsx");
    expect(src).toContain('from "./PdfCanvasViewer.web"');
    expect(src).toMatch(/kind === "pdf" \? \(\s*<PdfCanvasViewer/);
    expect(src).not.toMatch(/function PdfCanvasViewer/);
  });
});
