// Images in the 助理 composer. The hub types one sanitized line into the Bot's TUI, so an image
// travels as a file on the Bot's machine plus its path in that line, in the same
// `[Attached image: <path>]` shape the Bot chat uses.

import { extractClipboardImageFiles, normalizePastedImageFilename } from "./todoImagePaste";

export { extractClipboardImageFiles };

/** Where uploads land on the Bot's machine (same place the Bot chat uses). */
export const ASSISTANT_UPLOAD_DIR = "/tmp";
export const MAX_ASSISTANT_IMAGES = 6;
export const MAX_ASSISTANT_IMAGE_BYTES = 10 * 1024 * 1024;
export const ASSISTANT_IMAGE_ACCEPT = "image/png,image/jpeg,image/gif,image/webp";
const ALLOWED = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
/** The hub cuts a message at 2000 characters; image lines must not be what gets cut. */
export const ASSISTANT_MESSAGE_LIMIT = 2000;

/** A Chinese error for an image that cannot be attached, or null. */
export function validateAssistantImage(file: { size: number; type: string }): string | null {
  const mime = (file.type || "").toLowerCase();
  if (!ALLOWED.has(mime)) return "只支持 PNG、JPEG、GIF、WebP 图片。";
  if (file.size <= 0) return "图片是空的。";
  if (file.size > MAX_ASSISTANT_IMAGE_BYTES) {
    return `图片超过 ${Math.round(MAX_ASSISTANT_IMAGE_BYTES / 1024 / 1024)} MB 上限。`;
  }
  return null;
}

/** A filename safe inside `[Attached image: …]` and as a bare path: no spaces, brackets or separators. */
export function attachFilename(file: { name?: string; type?: string }, seq: number): string {
  const name = normalizePastedImageFilename(file, seq).replace(/[\s[\]]+/g, "-");
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : ".png";
  return `assistant-${Date.now().toString(36)}-${stem}${ext}`;
}

/** What an image-only send says: 「请看这张图片：」 for one, 「请看这 3 张图片：」 for more. */
export function defaultImageText(count: number): string {
  return count === 1 ? "请看这张图片：" : `请看这 ${count} 张图片：`;
}

/** Text first, then one `[Attached image: path]` per image, joined by spaces (the hub flattens lines anyway). */
export function buildAttachMessage(text: string, paths: string[]): string {
  const lines = paths.map((p) => `[Attached image: ${p}]`);
  const body = text.trim();
  if (lines.length === 0) return body;
  return [body || defaultImageText(paths.length), ...lines].join(" ");
}

/** Whether `buildAttachMessage` would survive the hub's cap whole. */
export function attachMessageFits(text: string, paths: string[]): boolean {
  return buildAttachMessage(text, paths).length <= ASSISTANT_MESSAGE_LIMIT;
}

const ATTACH_RE = /\[Attached image: ([^\]]+)\]/g;

/** The text without image markers, and the image paths found in it. */
export function splitAttachMessage(text: string): { text: string; paths: string[] } {
  const paths: string[] = [];
  const rest = text.replace(ATTACH_RE, (_m, p: string) => {
    paths.push(p.trim());
    return "";
  });
  const cleaned = rest.replace(/[ \t]+/g, " ").trim();
  const isDefault = /^请看(?:这张|这 \d+ 张|这些)图片：$/.test(cleaned);
  return { text: isDefault && paths.length > 0 ? "" : cleaned, paths };
}

export function pathBasename(path: string): string {
  return path.split("/").pop() || path;
}

export function imageMimeFromPath(path: string): string {
  const ext = path.toLowerCase().split(".").pop() ?? "";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "gif") return "image/gif";
  if (ext === "webp") return "image/webp";
  return "image/png";
}
