import { splitAttachMessage } from "@/lib/assistantAttach";

export interface StagedChatAttachment {
  id: string;
  name: string;
  size: number;
  isImage: boolean;
  previewUrl?: string;
  state: "uploading" | "done" | "error";
  remotePath?: string;
  error?: string;
}

export const MAX_ATTACHMENTS = 8;
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
const FILE_ATTACH_RE = /\[Attached (?:image|file): ([^\]]+)\]/g;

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
