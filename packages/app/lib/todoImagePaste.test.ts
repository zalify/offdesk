import { describe, expect, it, vi } from "vitest";
import {
  MAX_TODO_IMAGE_BYTES,
  extractClipboardImageFiles,
  normalizePastedImageFilename,
  resolveQuickTodoTitle,
  revokeStagedImageUrls,
  stageTodoImages,
  validateTodoImageFile,
} from "./todoImagePaste";

function makeFile(name: string, type: string, sizeBytes = 16): File {
  const bytes = new Uint8Array(sizeBytes);
  return new File([bytes], name, { type });
}

describe("extractClipboardImageFiles", () => {
  it("extracts image files from clipboardData.items and ignores text items", () => {
    const img = makeFile("image.png", "image/png");
    const files = extractClipboardImageFiles({
      items: [
        { kind: "string", type: "text/plain", getAsFile: () => null },
        { kind: "file", type: "image/png", getAsFile: () => img },
      ],
      // Duplicate in files should NOT cause double staging.
      files: [img],
    });
    expect(files).toEqual([img]);
  });

  it("extracts multiple pasted images from items", () => {
    const img1 = makeFile("a.png", "image/png");
    const img2 = makeFile("b.jpg", "image/jpeg");
    const files = extractClipboardImageFiles({
      items: [
        { kind: "file", type: "image/png", getAsFile: () => img1 },
        { kind: "file", type: "image/jpeg", getAsFile: () => img2 },
      ],
    });
    expect(files).toEqual([img1, img2]);
  });

  it("falls back to clipboardData.files when items is absent or has no image items", () => {
    const img = makeFile("shot.webp", "image/webp");
    const txt = makeFile("readme.txt", "text/plain");
    const files = extractClipboardImageFiles({
      items: [{ kind: "string", type: "text/plain", getAsFile: () => null }],
      files: [txt, img],
    });
    expect(files).toEqual([img]);
  });

  it("returns empty array for null/empty clipboardData", () => {
    expect(extractClipboardImageFiles(null)).toEqual([]);
    expect(extractClipboardImageFiles(undefined)).toEqual([]);
    expect(extractClipboardImageFiles({})).toEqual([]);
  });
});

describe("normalizePastedImageFilename", () => {
  it("normalizes empty or generic clipboard image names", () => {
    expect(normalizePastedImageFilename({ name: "", type: "image/png" })).toBe("pasted-image.png");
    expect(normalizePastedImageFilename({ name: "image.png", type: "image/png" })).toBe("pasted-image.png");
    expect(normalizePastedImageFilename({ name: "image.png", type: "image/png" }, 2)).toBe("pasted-image-2.png");
    expect(normalizePastedImageFilename({ name: "", type: "image/jpeg" }, 3)).toBe("pasted-image-3.jpg");
  });

  it("preserves meaningful filenames and strips paths", () => {
    expect(normalizePastedImageFilename({ name: "bug-screenshot.png", type: "image/png" })).toBe(
      "bug-screenshot.png",
    );
    expect(normalizePastedImageFilename({ name: "/tmp/design.webp", type: "image/webp" })).toBe("design.webp");
  });
});

describe("validateTodoImageFile", () => {
  it("accepts PNG, JPEG, GIF, and WebP within the size limit", () => {
    expect(validateTodoImageFile({ size: 1024, type: "image/png" })).toBeNull();
    expect(validateTodoImageFile({ size: 1024, type: "image/jpeg" })).toBeNull();
    expect(validateTodoImageFile({ size: 1024, type: "image/gif" })).toBeNull();
    expect(validateTodoImageFile({ size: 1024, type: "image/webp" })).toBeNull();
  });

  it("rejects unsupported MIME types, empty files, and oversized files", () => {
    expect(validateTodoImageFile({ size: 100, type: "image/svg+xml" })).toMatch(/Unsupported image format/);
    expect(validateTodoImageFile({ size: 100, type: "application/pdf" })).toMatch(/Unsupported image format/);
    expect(validateTodoImageFile({ size: 0, type: "image/png" })).toMatch(/empty/i);
    expect(validateTodoImageFile({ size: MAX_TODO_IMAGE_BYTES + 1, type: "image/png" })).toMatch(/10 MB/);
  });
});

describe("resolveQuickTodoTitle", () => {
  it("keeps typed title when non-empty", () => {
    expect(resolveQuickTodoTitle("Fix navbar alignment", 1)).toBe("Fix navbar alignment");
    expect(resolveQuickTodoTitle("  Ship PR  ", 0)).toBe("Ship PR");
  });

  it("defaults cleanly when only images are staged", () => {
    expect(resolveQuickTodoTitle("", 1)).toBe("Pasted image");
    expect(resolveQuickTodoTitle("   ", 3)).toBe("3 pasted images");
    expect(resolveQuickTodoTitle("", 0)).toBe("");
  });
});

describe("stageTodoImages & revokeStagedImageUrls", () => {
  it("stages valid images with preview URLs and collects errors for invalid ones", () => {
    const valid = makeFile("image.png", "image/png", 64);
    const bad = makeFile("doc.svg", "image/svg+xml", 64);
    let urlIdx = 0;
    const { next, added, errors } = stageTodoImages([], [valid, bad], () => `blob:test-${++urlIdx}`);

    expect(added).toHaveLength(1);
    expect(next).toHaveLength(1);
    expect(next[0].filename).toBe("pasted-image.png");
    expect(next[0].previewUrl).toBe("blob:test-1");
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/Unsupported image format/);

    const revoke = vi.fn();
    revokeStagedImageUrls(next, revoke);
    expect(revoke).toHaveBeenCalledWith("blob:test-1");
  });
});
