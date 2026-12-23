// Images for a problem report (OFF-176). People take a screenshot with their
// system and choose it here; the app doesn't draw the page itself (OFF-222:
// slow, and it failed on phones).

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
