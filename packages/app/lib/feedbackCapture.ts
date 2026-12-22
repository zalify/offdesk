// OFF-176: "截取当前页面" for a problem report. Draws the page as it is into
// a PNG (modern-screenshot, in the page, no permission prompt). Done before the
// report dialog opens, so the dialog isn't in it. Terminals drawn with WebGL
// may come out blank; people can add a system screenshot from their photos.

const CAPTURE_TIMEOUT_MS = 4000;
/** Wide screens are scaled down so a capture stays well under the upload limit. */
const MAX_CAPTURE_WIDTH = 1600;

export async function captureCurrentPage(): Promise<Blob | null> {
  if (typeof document === "undefined") return null;
  const root = document.documentElement;
  const width = root.clientWidth || window.innerWidth;
  const height = root.clientHeight || window.innerHeight;
  const dpr = window.devicePixelRatio || 1;
  const scale = Math.min(dpr, MAX_CAPTURE_WIDTH / Math.max(1, width));
  try {
    const { domToBlob } = await import("modern-screenshot");
    const capture = domToBlob(document.body, {
      width,
      height,
      scale,
      type: "image/png",
      backgroundColor: getComputedStyle(document.body).backgroundColor || undefined,
      // Never draw what someone is typing in a password field
      filter: (node) =>
        !(node instanceof HTMLInputElement && node.type === "password") &&
        !(node instanceof HTMLElement && node.dataset.feedbackExclude === "true"),
      timeout: CAPTURE_TIMEOUT_MS,
    });
    const timeout = new Promise<null>((resolve) => window.setTimeout(() => resolve(null), CAPTURE_TIMEOUT_MS + 500));
    const blob = await Promise.race([capture, timeout]);
    return blob && blob.size > 0 ? blob : null;
  } catch {
    return null;
  }
}

const MAX_PICKED_EDGE = 2400;
const SHRINK_ABOVE_BYTES = 4 * 1024 * 1024;

/**
 * A picked photo fit for upload: PNG, JPEG or WebP under the limit. Big or
 * other-format images (HEIC from the photo library, GIF) are redrawn as JPEG
 * with the long edge at most 2400 px. Null when it can't be read as an image.
 */
export async function prepareScreenshot(file: Blob): Promise<Blob | null> {
  const okType = file.type === "image/png" || file.type === "image/jpeg" || file.type === "image/webp";
  if (okType && file.size <= SHRINK_ABOVE_BYTES) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const ratio = Math.min(1, MAX_PICKED_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  } catch {
    return okType ? file : null;
  }
}
