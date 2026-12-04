// Pure helpers + lightweight blob URL cache for pasting and attaching images
// on Offdesk Todos (both quick-add creation and expanded detail editor).

import {
  getTodoAttachment,
  uploadTodoAttachment,
  type TodoAttachmentInfo,
} from "./api";
import { base64ToBytes } from "./filePreview";
import { readFileAsBase64 } from "./terminalImagePaste";

export const ALLOWED_TODO_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

export const MAX_TODO_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MiB

export const TODO_IMAGE_ACCEPT = "image/png,image/jpeg,image/gif,image/webp";

export interface ClipboardItemLike {
  kind: string;
  type: string;
  getAsFile: () => File | null;
}

export interface DataTransferLike {
  items?: ArrayLike<ClipboardItemLike> | null;
  files?: ArrayLike<File> | null;
}

export interface StagedTodoImage {
  id: string;
  file: File;
  filename: string;
  mime: string;
  size: number;
  previewUrl: string;
}

const MIME_EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};

function isImageMime(mime: string | undefined): boolean {
  return typeof mime === "string" && mime.toLowerCase().startsWith("image/");
}

/**
 * Extracts image `File`s from a paste `clipboardData` or drop `dataTransfer`.
 * Checks `items` first (avoiding duplicate entries when browsers populate both
 * `items` and `files`), falling back to `files` when `items` yields nothing.
 */
export function extractClipboardImageFiles(
  data: DataTransferLike | null | undefined,
): File[] {
  if (!data) return [];
  const out: File[] = [];

  if (data.items && data.items.length > 0) {
    for (let i = 0; i < data.items.length; i++) {
      const item = data.items[i];
      if (item && item.kind === "file" && isImageMime(item.type)) {
        const file = item.getAsFile();
        if (file) out.push(file);
      }
    }
  }

  if (out.length === 0 && data.files && data.files.length > 0) {
    for (let i = 0; i < data.files.length; i++) {
      const file = data.files[i];
      if (file && isImageMime(file.type)) {
        out.push(file);
      }
    }
  }

  return out;
}

/**
 * Produces a clean filename for a pasted/dropped image, normalizing empty or
 * generic clipboard names (`image.png`) into `pasted-image.<ext>`.
 */
export function normalizePastedImageFilename(
  file: { name?: string; type?: string },
  sequence?: number,
): string {
  const raw = (file.name ?? "").split(/[/\\]/).pop()?.trim() ?? "";
  const cleaned = raw.replace(/^\.+/, "").replace(/[\x00-\x1f]/g, "");
  const ext = MIME_EXTENSIONS[(file.type ?? "").toLowerCase()] ?? "png";
  const suffix = sequence && sequence > 1 ? `-${sequence}` : "";
  if (!cleaned || /^image\.(png|jpe?g|gif|webp)$/i.test(cleaned)) {
    return `pasted-image${suffix}.${ext}`;
  }
  return cleaned;
}

/** Returns a user-facing error message if the image cannot be uploaded, or `null` if valid. */
export function validateTodoImageFile(file: {
  size: number;
  type: string;
  name?: string;
}): string | null {
  const mime = (file.type || "").toLowerCase();
  if (!ALLOWED_TODO_IMAGE_MIMES.has(mime)) {
    return `Unsupported image format${mime ? ` (${mime})` : ""}. Use PNG, JPEG, GIF, or WebP.`;
  }
  if (file.size <= 0) {
    return "Image file is empty.";
  }
  if (file.size > MAX_TODO_IMAGE_BYTES) {
    const maxMb = Math.round(MAX_TODO_IMAGE_BYTES / (1024 * 1024));
    return `Image exceeds the ${maxMb} MB size limit.`;
  }
  return null;
}

/**
 * Resolves the Todo title when submitting Quick Add with staged images.
 * Keeps any non-empty parsed title; falls back to a clean label when the user
 * only pasted image(s) (with or without inline tags/date/priority tokens).
 */
export function resolveQuickTodoTitle(parsedTitle: string, imageCount: number): string {
  const trimmed = parsedTitle.trim();
  if (trimmed) return trimmed;
  if (imageCount <= 0) return "";
  return imageCount === 1 ? "Pasted image" : `${imageCount} pasted images`;
}

let stagedCounter = 0;

/**
 * Validates and appends new image files to the staged list, creating preview
 * object URLs for each accepted file and collecting any validation errors.
 */
export function stageTodoImages(
  existing: StagedTodoImage[],
  files: File[],
  createObjectUrl: (file: Blob) => string = (f) => URL.createObjectURL(f),
): { next: StagedTodoImage[]; added: StagedTodoImage[]; errors: string[] } {
  const added: StagedTodoImage[] = [];
  const errors: string[] = [];

  for (const file of files) {
    const err = validateTodoImageFile(file);
    if (err) {
      errors.push(err);
      continue;
    }
    const seq = existing.length + added.length + 1;
    stagedCounter += 1;
    added.push({
      id: `staged-${Date.now()}-${stagedCounter}`,
      file,
      filename: normalizePastedImageFilename(file, seq),
      mime: file.type.toLowerCase(),
      size: file.size,
      previewUrl: createObjectUrl(file),
    });
  }

  return {
    next: added.length > 0 ? [...existing, ...added] : existing,
    added,
    errors,
  };
}

export function revokeStagedImageUrls(
  items: Pick<StagedTodoImage, "previewUrl">[],
  revokeObjectUrl: (url: string) => void = (u) => {
    if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(u);
    }
  },
): void {
  for (const item of items) {
    if (item.previewUrl) {
      try {
        revokeObjectUrl(item.previewUrl);
      } catch {
        // ignore
      }
    }
  }
}

// ── In-memory blob URL cache for persisted Todo attachments ─────────────────

const attachmentUrlCache = new Map<string, string>();
const attachmentInflight = new Map<string, Promise<string>>();

export function seedTodoAttachmentCache(attachmentId: string, file: Blob): string {
  const existing = attachmentUrlCache.get(attachmentId);
  if (existing) return existing;
  const url = URL.createObjectURL(file);
  attachmentUrlCache.set(attachmentId, url);
  return url;
}

export function peekTodoAttachmentObjectUrl(attachmentId: string): string | null {
  return attachmentUrlCache.get(attachmentId) ?? null;
}

export async function getTodoAttachmentObjectUrl(
  todoId: string,
  attachmentId: string,
): Promise<string> {
  const cached = attachmentUrlCache.get(attachmentId);
  if (cached) return cached;

  const inflight = attachmentInflight.get(attachmentId);
  if (inflight) return inflight;

  const task = (async () => {
    const data = await getTodoAttachment(todoId, attachmentId);
    const bytes = base64ToBytes(data.data_base64);
    const blob = new Blob([bytes as BlobPart], { type: data.mime || "image/png" });
    const url = URL.createObjectURL(blob);
    attachmentUrlCache.set(attachmentId, url);
    return url;
  })();

  attachmentInflight.set(attachmentId, task);
  try {
    return await task;
  } finally {
    attachmentInflight.delete(attachmentId);
  }
}

export function evictTodoAttachmentObjectUrl(attachmentId: string): void {
  const cached = attachmentUrlCache.get(attachmentId);
  if (cached) {
    attachmentUrlCache.delete(attachmentId);
    try {
      URL.revokeObjectURL(cached);
    } catch {
      // ignore
    }
  }
}

/** Uploads a `File` to a Todo and seeds the local preview cache for immediate rendering. */
export async function uploadTodoImageFile(
  todoId: string,
  file: File,
  filename?: string,
): Promise<TodoAttachmentInfo> {
  const err = validateTodoImageFile(file);
  if (err) throw new Error(err);
  const { base64, mime } = await readFileAsBase64(file);
  const resolvedName = filename || normalizePastedImageFilename(file);
  const saved = await uploadTodoAttachment(todoId, {
    filename: resolvedName,
    mime,
    data_base64: base64,
  });
  if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
    seedTodoAttachmentCache(saved.id, file);
  }
  return saved;
}
