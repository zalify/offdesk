import { splitAttachMessage } from "@/lib/assistantAttach";
import type { CloudAttachmentItem } from "@/lib/cloudClient";

export interface StagedChatAttachment {
  id: string;
  name: string;
  size: number;
  isImage: boolean;
  previewUrl?: string;
  state: "uploading" | "done" | "error";
  /** Lifecycle sub-phase while `state === "uploading"`. */
  phase?: "preparing" | "uploading";
  /** Bytes acknowledged by the target machine so far. */
  uploadedBytes?: number;
  /** Integer 0..100 upload completion percentage. */
  progress?: number;
  remotePath?: string;
  error?: string;
}

/**
 * Maximum number of concurrent chat attachment uploads so selecting or dropping
 * dozens of files at once never saturates the browser, Hub, or remote Node.
 */
export const CHAT_UPLOAD_CONCURRENCY = 4;

/**
 * Runs async tasks with a bounded concurrency pool while preserving full
 * execution of every item (no count limit).
 */
export async function runWithConcurrency<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  const limit = Math.max(1, Math.min(Math.floor(concurrency) || 1, items.length));
  let cursor = 0;
  const workers = Array.from({ length: limit }, async () => {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      await worker(items[idx], idx);
    }
  });
  await Promise.allSettled(workers);
}

/**
 * Files up to this size are eagerly snapshotted into RAM before resetting the
 * file input so WKWebView does not drop the OS security-scoped handle. Larger
 * files stream directly in 2 MiB chunks without buffering the entire file in JS RAM.
 */
export const MAX_IN_MEMORY_SNAPSHOT_BYTES = 100 * 1024 * 1024;
const FILE_ATTACH_RE = /\[Attached (?:image|file): ([^\]]+)\]/g;

/**
 * Picks an adaptive chunk size for chat attachment uploads (all <= 2 MiB max
 * accepted by `FsUploads` positional parallel mode) so screenshots and medium
 * images report smooth incremental progress while large files keep max throughput.
 */
export function chooseChatUploadChunkBytes(fileSize: number): number {
  if (!Number.isFinite(fileSize) || fileSize <= 512 * 1024) {
    return 128 * 1024;
  }
  if (fileSize <= 4 * 1024 * 1024) {
    return 256 * 1024;
  }
  if (fileSize <= 16 * 1024 * 1024) {
    return 512 * 1024;
  }
  return 2 * 1024 * 1024;
}

export function formatAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function sanitizeAttachFilename(name: string, seq: number): string {
  const cleaned = (name || `attachment-${seq}`)
    .trim()
    .replace(/[\s[\]/\\]+/g, "-");
  const dot = cleaned.lastIndexOf(".");
  const stem = dot > 0 ? cleaned.slice(0, dot) : cleaned;
  const ext = dot > 0 ? cleaned.slice(dot) : "";
  return `odk-${Date.now().toString(36)}-${stem}${ext}`;
}

export function composeMessageWithAttachments(
  text: string,
  attachments: readonly Pick<StagedChatAttachment, "isImage" | "remotePath">[],
  isZh = false,
): string {
  const body = text.trim();
  const ready = attachments.filter((a) => Boolean(a.remotePath));
  if (ready.length === 0) return body;
  const markers = ready.map((a) =>
    a.isImage
      ? `[Attached image: ${a.remotePath}]`
      : `[Attached file: ${a.remotePath}]`,
  );
  const fallback = isZh
    ? markers.length === 1
      ? "请查看附件："
      : `请查看这 ${markers.length} 个附件：`
    : markers.length === 1
      ? "Please inspect the attached file:"
      : `Please inspect these ${markers.length} attachments:`;
  return [body || fallback, ...markers].join(" ");
}

export function extractAllAttachments(rawText: string): {
  text: string;
  paths: string[];
} {
  const paths: string[] = [];
  const rest = rawText.replace(FILE_ATTACH_RE, (_match, path: string) => {
    paths.push(path.trim());
    return "";
  });
  const base = splitAttachMessage(rest);
  for (const p of base.paths) {
    if (!paths.includes(p)) paths.push(p);
  }
  const cleaned = base.text
    .replace(/^请查看(?:附件|这 \d+ 个附件)：$/, "")
    .replace(/^Please inspect (?:the attached file|these \d+ attachments):$/, "")
    .trim();
  return { text: cleaned, paths };
}

// Module-level attachment store so staged images/files survive nav switches
// (e.g. Chat -> Settings -> Chat) just like text drafts, while staying isolated per thread.
let persistedAttachmentsByThread: Record<string, StagedChatAttachment[]> = {};
const persistedAttachmentListeners = new Set<() => void>();
export const persistedUploadMap = new Map<
  string,
  { file: File; abort: AbortController }
>();

export function subscribePersistedAttachments(
  listener: () => void,
): () => void {
  persistedAttachmentListeners.add(listener);
  return () => {
    persistedAttachmentListeners.delete(listener);
  };
}

export function getPersistedAttachmentsSnapshot(): Record<
  string,
  StagedChatAttachment[]
> {
  return persistedAttachmentsByThread;
}

export function updatePersistedAttachmentsForThread(
  targetKey: string,
  updater:
    | StagedChatAttachment[]
    | ((prev: StagedChatAttachment[]) => StagedChatAttachment[]),
): void {
  const current = persistedAttachmentsByThread[targetKey] ?? [];
  const next = typeof updater === "function" ? updater(current) : updater;
  if (next === current) return;
  persistedAttachmentsByThread = {
    ...persistedAttachmentsByThread,
    [targetKey]: next,
  };
  for (const listener of persistedAttachmentListeners) {
    listener();
  }
}

// ── Sent attachments: what a chip in the conversation shows and opens ───────

const SENT_PREFIX_RE = /^odk-[0-9a-z]{5,12}-/;
const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|heic|heif|bmp|svg|avif)$/i;

/** The name the person picked: the file's name without the `odk-<time>-` upload prefix. */
export function sentAttachmentName(path: string): string {
  const base = path.split(/[\\/]/).pop() || path;
  return base.replace(SENT_PREFIX_RE, "") || base;
}

export function isImageAttachmentPath(path: string): boolean {
  return IMAGE_EXT_RE.test(path);
}

/**
 * Items for the attachment preview dialog: files on the machine, keyed by path (`id` and
 * `url`); their bytes come from the Hub when one is opened. The type comes from the name.
 */
export function sentAttachmentPreviewItems(paths: readonly string[]): CloudAttachmentItem[] {
  return paths.map((path) => ({
    id: path,
    url: path,
    thumbUrl: null,
    contentType: "",
    name: sentAttachmentName(path),
    size: 0,
    width: 0,
    height: 0,
    duration: null,
    createdAt: "",
  }));
}

/** A file read from the machine (`fs/read`) as a blob: URL for the preview. */
export function remoteFileBlobUrl(file: { data_base64: string; mime: string }): string {
  const bin = atob(file.data_base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: file.mime || "application/octet-stream" }));
}

// ── Messages too long to paste into the agent ───────────────────────────────

/** The Hub/Node paste limit (`MAX_PASTE_CHARS`): longer text goes as a file. */
export const MAX_PROMPT_CHARS = 20_000;

/** Counted like the Hub does (characters, not UTF-16 units), after trimming. */
export function isTooLongForPrompt(text: string): boolean {
  const trimmed = text.trim();
  // Cheap check first: fewer UTF-16 units than the limit is always fine
  return trimmed.length > MAX_PROMPT_CHARS && Array.from(trimmed).length > MAX_PROMPT_CHARS;
}

/** Long text as a Markdown file to attach instead of typing it. */
/**
 * A new conversation takes its first message on the command line: the Hub allows 32 KB
 * (`MAX_START_PROMPT_BYTES`), and attachments and the Agent's profile share that room.
 */
export const MAX_FIRST_PROMPT_BYTES = 20 * 1024;

export function isTooLongForFirstPrompt(text: string): boolean {
  return (
    isTooLongForPrompt(text) ||
    new TextEncoder().encode(text.trim()).length > MAX_FIRST_PROMPT_BYTES
  );
}

export function longTextAsFile(text: string, now = new Date()): File {
  const stamp = now.toISOString().slice(0, 16).replace(/[-:T]/g, "");
  return new File([text], `pasted-text-${stamp}.md`, { type: "text/markdown" });
}
