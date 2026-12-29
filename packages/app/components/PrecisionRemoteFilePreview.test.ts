// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import fs from "node:fs";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import path from "node:path";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RemoteFileError } from "@/lib/api";
import { I18nProvider } from "@/lib/i18n";
import {
  MAX_IMAGE_ZOOM,
  MIN_IMAGE_ZOOM,
  PrecisionRemoteFilePreview,
  clampImageZoom,
  nextImageRotation,
  resolveGalleryNav,
  resolveInlineMediaLoadError,
  resolveInlineMediaMime,
  shouldFallbackInlineReadToFullFile,
  stepImageZoom,
} from "./PrecisionRemoteFilePreview.web";

const DIR = path.dirname(fileURLToPath(import.meta.url)) as string;
const SOURCE = fs.readFileSync(
  path.join(DIR, "PrecisionRemoteFilePreview.web.tsx"),
  "utf8",
) as string;

describe("PrecisionRemoteFilePreview helpers", () => {
  it("resolves MIME types for expanded image, video, audio, and document formats", () => {
    expect(resolveInlineMediaMime("hero.avif")).toBe("image/avif");
    expect(resolveInlineMediaMime("icon.bmp")).toBe("image/bmp");
    expect(resolveInlineMediaMime("favicon.ico")).toBe("image/x-icon");
    expect(resolveInlineMediaMime("clip.m4v")).toBe("video/mp4");
    expect(resolveInlineMediaMime("clip.ogv")).toBe("video/ogg");
    expect(resolveInlineMediaMime("voice.ogg")).toBe("audio/ogg");
    expect(resolveInlineMediaMime("lossless.flac")).toBe("audio/flac");
    expect(resolveInlineMediaMime("memo.aac")).toBe("audio/aac");
    expect(resolveInlineMediaMime("note.opus")).toBe("audio/opus");
    expect(resolveInlineMediaMime("photo.png")).toBe("image/png");
    expect(resolveInlineMediaMime("demo.mp4")).toBe("video/mp4");
    expect(resolveInlineMediaMime("spec.pdf")).toBe("application/pdf");
    expect(resolveInlineMediaMime("plan.docx")).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    expect(resolveInlineMediaMime("sheet.xlsx")).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
  });

  it("clamps and steps image zoom and cycles 90-degree rotations", () => {
    expect(clampImageZoom(Number.NaN)).toBe(1);
    expect(clampImageZoom(0.05)).toBe(MIN_IMAGE_ZOOM);
    expect(clampImageZoom(10)).toBe(MAX_IMAGE_ZOOM);
    expect(stepImageZoom(1, 1)).toBe(1.25);
    expect(stepImageZoom(1, -1)).toBe(0.75);
    expect(stepImageZoom(MIN_IMAGE_ZOOM, -1)).toBe(MIN_IMAGE_ZOOM);
    expect(stepImageZoom(MAX_IMAGE_ZOOM, 1)).toBe(MAX_IMAGE_ZOOM);

    expect(nextImageRotation(0)).toBe(90);
    expect(nextImageRotation(90)).toBe(180);
    expect(nextImageRotation(180)).toBe(270);
    expect(nextImageRotation(270)).toBe(0);
  });

  it("computes gallery prev/next navigation boundaries", () => {
    const paths = ["/img/1.png", "/img/2.png", "/img/3.png"];
    expect(resolveGalleryNav(undefined, "/img/1.png").hasGallery).toBe(false);
    expect(resolveGalleryNav(["/img/1.png"], "/img/1.png").hasGallery).toBe(
      false,
    );
    expect(resolveGalleryNav(paths, "/img/other.png").hasGallery).toBe(false);

    expect(resolveGalleryNav(paths, "/img/1.png")).toEqual({
      hasGallery: true,
      index: 0,
      total: 3,
      prevPath: null,
      nextPath: "/img/2.png",
    });
    expect(resolveGalleryNav(paths, "/img/2.png")).toEqual({
      hasGallery: true,
      index: 1,
      total: 3,
      prevPath: "/img/1.png",
      nextPath: "/img/3.png",
    });
    expect(resolveGalleryNav(paths, "/img/3.png")).toEqual({
      hasGallery: true,
      index: 2,
      total: 3,
      prevPath: "/img/2.png",
      nextPath: null,
    });
  });

  it("surfaces permission/missing errors for inline PDFs instead of falling back to binary download", () => {
    const denied = new RemoteFileError(
      403,
      "permission_denied",
      "Members can only open files in this project's folders",
    );
    expect(
      resolveInlineMediaLoadError(
        denied,
        "/home/u/Offdesk/outputs/dglanli-logo/lanli-clothing-logo-proposal-A4.pdf",
      ),
    ).toBe("No permission to read lanli-clothing-logo-proposal-A4.pdf");
    expect(shouldFallbackInlineReadToFullFile(denied)).toBe(false);

    const tooLarge = new RemoteFileError(
      413,
      "too_large",
      "too big",
      30 * 1024 * 1024,
    );
    expect(resolveInlineMediaLoadError(tooLarge, "/a/big.pdf")).toBeNull();
    expect(shouldFallbackInlineReadToFullFile(tooLarge)).toBe(true);
  });
});

describe("PrecisionRemoteFilePreview SSR rendering", () => {
  it("renders standalone header + path strip by default", () => {
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionRemoteFilePreview, {
          machineId: "mac-1",
          path: "/Users/dev/project/data.csv",
          onBackToTree: () => {},
          onReferenceInChat: () => {},
        }),
      }),
    );

    expect(html).toContain('data-testid="precision-remote-file-preview"');
    expect(html).not.toContain('data-testid="precision-file-embedded-toolbar"');
    expect(html).toContain("data.csv");
    expect(html).toContain("/Users/dev/project/data.csv");
    expect(html).toContain("返回文件目录");
    expect(html).toContain("引用");
    expect(html).toContain("下载");
  });

  it("renders slim embedded sub-toolbar when embeddedInTabs is true", () => {
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "en-US",
        children: createElement(PrecisionRemoteFilePreview, {
          machineId: "mac-1",
          path: "/Users/dev/project/poster.png",
          embeddedInTabs: true,
          galleryPaths: [
            "/Users/dev/project/poster.png",
            "/Users/dev/project/detail.png",
          ],
          onReferenceInChat: () => {},
        }),
      }),
    );

    expect(html).toContain('data-testid="precision-file-embedded-toolbar"');
    expect(html).toContain("/Users/dev/project/poster.png");
    expect(html).not.toContain("Back to files");
    expect(html).toContain("Cite");
    expect(html).toContain("Download");
  });
});

describe("PrecisionRemoteFilePreview media & table capabilities", () => {
  it("supports interactive image viewer, video/audio players, CSV table, and blob cleanup", () => {
    expect(SOURCE).toContain('data-testid="precision-file-image-viewer"');
    expect(SOURCE).toContain('data-testid="precision-file-image-zoom-out"');
    expect(SOURCE).toContain('data-testid="precision-file-image-zoom-reset"');
    expect(SOURCE).toContain('data-testid="precision-file-image-zoom-in"');
    expect(SOURCE).toContain('data-testid="precision-file-image-rotate"');
    expect(SOURCE).toContain('data-testid="precision-file-gallery-prev"');
    expect(SOURCE).toContain('data-testid="precision-file-gallery-next"');
    expect(SOURCE).toContain('data-testid="precision-file-video-viewer"');
    expect(SOURCE).toContain('data-testid="precision-file-audio-viewer"');
    expect(SOURCE).toContain('data-testid="precision-file-csv-table"');
    expect(SOURCE).toContain('data-testid="precision-file-pdf-viewer"');
    expect(SOURCE).toContain("<XlsxViewer");
    expect(SOURCE).toContain("parseDelimitedTable(");
    expect(SOURCE).toContain("URL.revokeObjectURL(createdBlobUrl)");
    expect(SOURCE).toContain("ArrowLeft");
    expect(SOURCE).toContain("ArrowRight");
    expect(SOURCE).toContain("<video");
    expect(SOURCE).toContain("<audio");
  });

  it("adheres to ODK UI architecture guards", () => {
    expect(SOURCE).not.toContain("fixed inset-0");
    expect(SOURCE).not.toMatch(/dangerouslySetInnerHTML=\{\{/);
    expect(SOURCE).not.toContain("<iframe");
  });
});
