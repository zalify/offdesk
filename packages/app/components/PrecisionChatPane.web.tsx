import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  FileText,
  Image as ImageIcon,
  Loader2,
  Paperclip,
  RotateCcw,
  Square,
  Undo2,
  X,
} from "lucide-react";
import { marked } from "marked";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import {
  uploadAbort,
  uploadBegin,
  uploadChunk,
  uploadEnd,
} from "@/lib/api";
import {
  ASSISTANT_UPLOAD_DIR,
  extractClipboardImageFiles,
  pathBasename,
  splitAttachMessage,
} from "@/lib/assistantAttach";
import { fetchRemoteFile } from "@/lib/fetchRemoteFile";
import { isAbortError, uploadToDirectory } from "@/lib/fileManager";
import { useI18n } from "@/lib/i18n";
import { useReloadBlocker } from "@/lib/reloadGuard";
import {
  isExternalNavigableUrl,
  openExternalUrl,
} from "@/lib/openExternalUrl";
import { cn } from "@/lib/cn";
import type { TerminalTranscriptMessage } from "@/lib/terminalTranscriptApi";
import type { HubChatMessage } from "@/lib/usePrecisionHubChat";
import {
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FileInput,
  Textarea,
  UnstyledAction,
} from "@/components/odk-ui";
import "./PrecisionChatPane.css";

// ── Pure helpers (exported & unit-tested) ──────────────────────────────────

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

export type ChatStreamBlock =
  | { kind: "message"; message: TerminalTranscriptMessage }
  | { kind: "tool-group"; id: string; tools: TerminalTranscriptMessage[] };

const MAX_ATTACHMENTS = 8;
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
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
  const markers = attachments
    .filter((a): a is { isImage: boolean; remotePath: string } =>
      Boolean(a.remotePath),
    )
    .map((a) =>
      a.isImage
        ? `[Attached image: ${a.remotePath}]`
        : `[Attached file: ${a.remotePath}]`,
    );
  const body = text.trim();
  if (markers.length === 0) return body;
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

export function cleanToolDisplayText(
  toolName: string | undefined,
  text: string,
): string {
  if (
    toolName &&
    text.toLowerCase().startsWith(`${toolName.toLowerCase()}:`)
  ) {
    return text.slice(toolName.length + 1).trim();
  }
  return text.trim();
}

/**
 * Group consecutive pure-tool calls (without plan or interactive questions)
 * into collapsible blocks so long Bash/Read chains stay calm and scannable.
 */
export function groupTranscriptBlocks(
  messages: readonly TerminalTranscriptMessage[],
): ChatStreamBlock[] {
  const blocks: ChatStreamBlock[] = [];
  let pendingTools: TerminalTranscriptMessage[] = [];

  const flushTools = () => {
    if (pendingTools.length === 0) return;
    if (pendingTools.length === 1) {
      blocks.push({ kind: "message", message: pendingTools[0] });
    } else {
      blocks.push({
        kind: "tool-group",
        id: `tg-${pendingTools[0].id}`,
        tools: pendingTools,
      });
    }
    pendingTools = [];
  };

  for (const msg of messages) {
    const isCollapsibleTool =
      msg.role === "tool" &&
      (!msg.plan || msg.plan.length === 0) &&
      (!msg.questions || msg.questions.length === 0);

    if (isCollapsibleTool) {
      pendingTools.push(msg);
    } else {
      flushTools();
      blocks.push({ kind: "message", message: msg });
    }
  }
  flushTools();
  return blocks;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Detect auto-compacted context continuation / system-reminder payloads that
 * CLI agents (Claude Code, agy, etc.) inject as `role: "user"` when a session
 * rolls over its context window. These should render as a compact collapsible
 * notice instead of a multi-screen user bubble.
 */
export function isCompactionSummaryMessage(rawText: string): boolean {
  const trimmed = rawText.trim();
  if (!trimmed) return false;
  if (
    /^This session is being continued from a previous conversation/i.test(
      trimmed,
    )
  ) {
    return true;
  }
  if (/^<CONTEXT_SUMMARY>/i.test(trimmed)) {
    return true;
  }
  if (/^<system-reminder>[\s\S]*<\/system-reminder>/i.test(trimmed)) {
    return true;
  }
  return false;
}

/**
 * Extract a decoded filesystem path from a `file://` href (stripping any `#L10-L20` fragment).
 */
export function parseFileHrefPath(href: string): string | null {
  const trimmed = href.trim();
  if (!trimmed.toLowerCase().startsWith("file://")) return null;
  const withoutScheme = trimmed.slice("file://".length);
  const hashIdx = withoutScheme.indexOf("#");
  const rawPath = hashIdx >= 0 ? withoutScheme.slice(0, hashIdx) : withoutScheme;
  try {
    return decodeURIComponent(rawPath);
  } catch {
    return rawPath;
  }
}

/**
 * Extract a work-item number from an explicit `odk://item/9` (or legacy `odk-item://9`) href.
 */
export function parseWorkItemHref(href: string): number | null {
  const m = /^(?:odk:\/\/item\/|odk-item:\/\/)(\d{1,6})$/i.exec(href.trim());
  if (!m) return null;
  const num = Number.parseInt(m[1], 10);
  return Number.isFinite(num) && num > 0 ? num : null;
}

const EXPLICIT_ODK_ITEM_URI_RE =
  /(^|[\s([（【「，。：,:])((?:odk:\/\/item\/|odk-item:\/\/)(\d{1,6}))(?![\w-])/gi;

/**
 * Turn bare explicit `odk://item/<n>` protocol URIs in Markdown text into clickable
 * `[#<n>](odk://item/<n>)` links, skipping fenced code blocks, inline code spans,
 * and existing Markdown links. Bare `#10` (e.g. `[Image #10]` or `PR #412`) is
 * deliberately NOT auto-linkified to prevent false positives.
 */
export function linkifyTaskRefsInMarkdown(markdown: string): string {
  if (!/odk(?:-item)?:\/\//i.test(markdown)) return markdown;
  const segments = markdown.split(/(```[\s\S]*?```|`[^`\n]+`|\[[^\]]*\]\([^)]*\))/g);
  return segments
    .map((seg, idx) => {
      // Odd indices are protected code/link segments
      if (idx % 2 === 1) return seg;
      return seg.replace(
        EXPLICIT_ODK_ITEM_URI_RE,
        (_match, lead: string, _uri: string, digits: string) =>
          `${lead}[#${digits}](odk://item/${digits})`,
      );
    })
    .join("");
}

/**
 * Fix CommonMark flanking-delimiter misses around CJK punctuation
 * (e.g. `**再讲还能做得更多的地方。**广告` or `**（第 2-3 页）。**USD`)
 * on rendered HTML text nodes while leaving `<pre>`, `<code>`, and HTML tags untouched.
 */
function fixCjkEmphasisInHtml(html: string): string {
  if (!html.includes("**")) return html;
  const parts = html.split(/(<pre[\s\S]*?<\/pre>|<code[\s\S]*?<\/code>|<[^>]+>)/gi);
  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) return part;
      return part.replace(
        /\*\*([^\s*](?:[^*\n]*?[^\s*])?)\*\*/g,
        "<strong>$1</strong>",
      );
    })
    .join("");
}

/**
 * Prevent GFM autolinks from swallowing adjacent CJK punctuation or inline code
 * backticks (e.g. `（https://example.com/123）：\`code\``) by explicitly wrapping
 * bare HTTP(S) URLs outside code/link spans before passing to `marked`.
 */
function normalizeBareUrlsAroundCjk(markdown: string): string {
  if (!/https?:\/\//i.test(markdown)) return markdown;
  const segments = markdown.split(/(```[\s\S]*?```|`[^`\n]+`|\[[^\]]*\]\([^)]*\)|<https?:\/\/[^>\s]+>)/g);
  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg;
      return seg.replace(
        /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/g,
        (raw) => {
          let url = raw;
          let trail = "";
          while (url.length > 0 && /[.,;:!?'"\]]$/.test(url)) {
            trail = url.slice(-1) + trail;
            url = url.slice(0, -1);
          }
          while (
            url.endsWith(")") &&
            (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0)
          ) {
            trail = ")" + trail;
            url = url.slice(0, -1);
          }
          return `[${url}](${url})${trail}`;
        },
      );
    })
    .join("");
}

/**
 * Render Agent Markdown safely into HTML using `marked` (escaping raw HTML blocks
 * without double-escaping characters inside inline/fenced code spans).
 */
export function renderSafeMarkdownHtml(markdown: string): string {
  if (!markdown.trim()) return "";
  const renderer = new marked.Renderer();
  renderer.html = ({ text }: { text: string }) => escapeHtml(text);
  const preprocessed = normalizeBareUrlsAroundCjk(
    linkifyTaskRefsInMarkdown(markdown),
  );
  const rendered = marked.parse(preprocessed, {
    gfm: true,
    breaks: true,
    async: false,
    renderer,
  });
  return typeof rendered === "string"
    ? fixCjkEmphasisInHtml(rendered)
    : escapeHtml(markdown);
}

function formatClock(ms?: number): string {
  if (!ms) return "";
  return new Date(ms).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

// ── Component ──────────────────────────────────────────────────────────────

export interface ChatAgentActivity {
  busy: boolean;
  phase: "thinking" | "tooling" | "waiting" | "idle";
  startedAtMs?: number | null;
}

export interface ChatQueuedPrompt {
  id: string;
  body: string;
  status: string;
}

// Module-level attachment store so staged images/files survive nav switches
// (e.g. Chat -> Settings -> Chat) just like text drafts, while staying isolated per thread.
let persistedAttachmentsByThread: Record<string, StagedChatAttachment[]> = {};
const persistedAttachmentListeners = new Set<() => void>();
const persistedUploadMap = new Map<
  string,
  { file: File; abort: AbortController }
>();

function subscribePersistedAttachments(listener: () => void): () => void {
  persistedAttachmentListeners.add(listener);
  return () => {
    persistedAttachmentListeners.delete(listener);
  };
}

function getPersistedAttachmentsSnapshot(): Record<
  string,
  StagedChatAttachment[]
> {
  return persistedAttachmentsByThread;
}

function updatePersistedAttachmentsForThread(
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

export interface PrecisionChatPaneProps {
  activeThread: LocalAgentTaskRecord | null;
  displayRef: string;
  /** Optional Bot display name when chatting with a pinned Bot (e.g. "销售"). */
  activeBotName?: string | null;
  transcriptMessages: readonly TerminalTranscriptMessage[];
  fallbackMessages: readonly HubChatMessage[];
  isLoadingTranscript: boolean;
  agentActivity?: ChatAgentActivity;
  queuedPrompts?: readonly ChatQueuedPrompt[];
  onSteerQueuedPrompt?: (id: string, body: string) => void;
  onRemoveQueuedPrompt?: (id: string) => void;
  onInterrupt?: () => void;
  composerValue: string;
  onComposerChange: (next: string) => void;
  onSend: (finalText: string) => void;
  onAnswerQuestion: (
    messageId: string,
    qIndex: number,
    optionLabel: string,
  ) => void;
  /** Called when the user clicks a `file://` link inside a chat message. */
  onOpenFileLink?: (filePath: string, machineId: string) => void;
  /** Called when the user clicks a `#N` Hub work-item reference inside chat. */
  onOpenWorkItem?: (itemNumber: number) => void;
  answeredQuestions: Record<string, string>;
}

export function PrecisionChatPane({
  activeThread,
  displayRef,
  activeBotName,
  transcriptMessages,
  fallbackMessages,
  isLoadingTranscript,
  agentActivity,
  queuedPrompts = [],
  onSteerQueuedPrompt,
  onRemoveQueuedPrompt,
  onInterrupt,
  composerValue,
  onComposerChange,
  onSend,
  onAnswerQuestion,
  onOpenFileLink,
  onOpenWorkItem,
  answeredQuestions,
}: PrecisionChatPaneProps) {
  const { locale, t } = useI18n();
  const isZh = locale === "zh-CN";

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const composerShellRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastScrolledThreadIdRef = useRef<string | null>(null);
  const forceScrollBottomRef = useRef<boolean>(false);
  const pinnedToBottomRef = useRef<boolean>(true);
  const isComposingRef = useRef<boolean>(false);
  const lastCompositionEndAtRef = useRef<number>(0);

  const [expandedToolGroups, setExpandedToolGroups] = useState<
    Record<string, boolean>
  >({});
  const [showJumpLatest, setShowJumpLatest] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [previewAttachmentId, setPreviewAttachmentId] = useState<string | null>(
    null,
  );
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!agentActivity?.busy) return;
    setNowTick(Date.now());
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [agentActivity?.busy]);

  // Staged attachments scoped per thread and persisted across nav switches
  const threadKey = activeThread?.id ?? "__new__";
  const attachmentsByThread = useSyncExternalStore(
    subscribePersistedAttachments,
    getPersistedAttachmentsSnapshot,
    getPersistedAttachmentsSnapshot,
  );
  const attachments = attachmentsByThread[threadKey] ?? [];
  const previewAttachment = useMemo(
    () => attachments.find((a) => a.id === previewAttachmentId) ?? null,
    [attachments, previewAttachmentId],
  );
  const updateAttachmentsForThread = useCallback(
    (
      targetKey: string,
      updater:
        | StagedChatAttachment[]
        | ((prev: StagedChatAttachment[]) => StagedChatAttachment[]),
    ) => {
      updatePersistedAttachmentsForThread(targetKey, updater);
    },
    [],
  );
  const [attachNotice, setAttachNotice] = useState<string | null>(null);
  const uploadMapRef = useRef(persistedUploadMap);

  const machineId = activeThread?.machineId || "";

  const patchAttachment = useCallback(
    (
      targetKey: string,
      id: string,
      patch: Partial<StagedChatAttachment>,
    ) => {
      updateAttachmentsForThread(targetKey, (prev) =>
        prev.map((item) => (item.id === id ? { ...item, ...patch } : item)),
      );
    },
    [updateAttachmentsForThread],
  );

  const uploadOne = useCallback(
    async (targetKey: string, id: string, targetMachineId: string) => {
      const entry = uploadMapRef.current.get(id);
      if (!entry) return;
      if (!targetMachineId) {
        patchAttachment(targetKey, id, {
          state: "error",
          error: isZh ? "未连接机器" : "No machine connected",
        });
        return;
      }
      entry.abort = new AbortController();
      patchAttachment(targetKey, id, { state: "uploading", error: undefined });
      try {
        const res = await uploadToDirectory({
          machineId: targetMachineId,
          destDir: ASSISTANT_UPLOAD_DIR,
          file: entry.file,
          onConflict: "keep_both",
          signal: entry.abort.signal,
          api: { uploadBegin, uploadChunk, uploadEnd, uploadAbort },
        });
        if (uploadMapRef.current.has(id)) {
          patchAttachment(targetKey, id, { state: "done", remotePath: res.path });
        }
      } catch (err) {
        if (isAbortError(err)) return;
        const detail =
          err instanceof Error && err.message ? err.message : "";
        const msg = detail
          ? isZh
            ? `上传失败：${detail}`
            : `Upload failed: ${detail}`
          : isZh
            ? "上传失败，点击重试"
            : "Upload failed, retry";
        patchAttachment(targetKey, id, {
          state: "error",
          error: msg,
        });
        setAttachNotice(msg);
      }
    },
    [isZh, patchAttachment],
  );

  const addFiles = useCallback(
    (picked: File[]) => {
      if (picked.length === 0) return;
      if (!machineId) {
        setAttachNotice(
          isZh ? "当前会话未连接机器，无法上传附件" : "Connect a machine to attach files",
        );
        return;
      }
      const targetKey = threadKey;
      const room = MAX_ATTACHMENTS - attachments.length;
      if (room <= 0) {
        setAttachNotice(
          isZh
            ? `单次最多附加 ${MAX_ATTACHMENTS} 个文件`
            : `Up to ${MAX_ATTACHMENTS} attachments per message`,
        );
        return;
      }

      const nextItems: StagedChatAttachment[] = [];
      let warning: string | null = null;

      for (const file of picked.slice(0, room)) {
        if (file.size <= 0) {
          warning = isZh ? "跳过空文件" : "Skipped empty file";
          continue;
        }
        if (file.size > MAX_ATTACHMENT_BYTES) {
          warning = isZh ? "单个附件不能超过 25 MB" : "Attachments must be under 25 MB";
          continue;
        }
        const safeName = sanitizeAttachFilename(
          file.name,
          attachments.length + nextItems.length + 1,
        );
        const isImage = (file.type || "").toLowerCase().startsWith("image/");
        const id = `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const renamed = new File([file], safeName, {
          type: file.type || "application/octet-stream",
        });
        uploadMapRef.current.set(id, {
          file: renamed,
          abort: new AbortController(),
        });
        nextItems.push({
          id,
          name: file.name || safeName,
          size: file.size,
          isImage,
          previewUrl: isImage ? URL.createObjectURL(file) : undefined,
          state: "uploading",
        });
      }

      setAttachNotice(warning);
      if (nextItems.length === 0) return;
      updateAttachmentsForThread(targetKey, (prev) => [...prev, ...nextItems]);
      for (const item of nextItems) {
        void uploadOne(targetKey, item.id, machineId);
      }
    },
    [attachments.length, isZh, machineId, threadKey, updateAttachmentsForThread, uploadOne],
  );

  const removeAttachment = useCallback(
    (id: string) => {
      const entry = uploadMapRef.current.get(id);
      entry?.abort.abort();
      uploadMapRef.current.delete(id);
      updateAttachmentsForThread(threadKey, (prev) => {
        const target = prev.find((a) => a.id === id);
        if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
        return prev.filter((a) => a.id !== id);
      });
    },
    [threadKey, updateAttachmentsForThread],
  );

  // Auto-resize textarea height without disturbing chat scroll position
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    const prevHeight = el.style.height;
    el.style.height = "auto";
    const nextHeight = `${Math.min(Math.max(el.scrollHeight, 44), 180)}px`;
    el.style.height = nextHeight;
    if (nextHeight !== prevHeight && pinnedToBottomRef.current && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [composerValue]);

  // Keep chat stream pinned to bottom whenever composer grows/shrinks (e.g. multiline typing, attachment tray, queue strip)
  useEffect(() => {
    const shell = composerShellRef.current;
    if (!shell || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (pinnedToBottomRef.current && scrollRef.current) {
        scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
        setShowJumpLatest(false);
      }
    });
    observer.observe(shell);
    return () => observer.disconnect();
  }, []);

  const blocks = useMemo(
    () => groupTranscriptBlocks(transcriptMessages),
    [transcriptMessages],
  );

  // Always jump straight to the bottom when opening a thread (once its messages load),
  // or when the user just sent a message, or when already pinned near the bottom.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const threadId = activeThread?.id ?? null;
    const hasMessages =
      transcriptMessages.length > 0 || fallbackMessages.length > 0;
    const isNewThread =
      threadId !== null && threadId !== lastScrolledThreadIdRef.current;

    if (isNewThread && hasMessages) {
      lastScrolledThreadIdRef.current = threadId;
      forceScrollBottomRef.current = false;
      pinnedToBottomRef.current = true;
      requestAnimationFrame(() => {
        if (scrollRef.current) {
          scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
        }
        setShowJumpLatest(false);
      });
      return;
    }

    if (forceScrollBottomRef.current) {
      forceScrollBottomRef.current = false;
      pinnedToBottomRef.current = true;
      requestAnimationFrame(() => {
        if (scrollRef.current) {
          scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
        }
        setShowJumpLatest(false);
      });
      return;
    }

    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (pinnedToBottomRef.current || distFromBottom < 160) {
      pinnedToBottomRef.current = true;
      el.scrollTop = el.scrollHeight;
      setShowJumpLatest(false);
    }
  }, [activeThread?.id, transcriptMessages.length, fallbackMessages.length]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    pinnedToBottomRef.current = distFromBottom <= 80;
    setShowJumpLatest(distFromBottom > 180);
  }, []);

  const hasUploading = attachments.some((a) => a.state === "uploading");
  const doneAttachments = attachments.filter((a) => a.state === "done");
  const canSend =
    !hasUploading &&
    (composerValue.trim().length > 0 || doneAttachments.length > 0);

  const handleSubmit = useCallback(() => {
    if (!canSend) return;
    const finalText = composeMessageWithAttachments(
      composerValue,
      doneAttachments,
      isZh,
    );
    if (!finalText) return;
    for (const att of attachments) {
      if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
      uploadMapRef.current.delete(att.id);
    }
    updateAttachmentsForThread(threadKey, []);
    setAttachNotice(null);
    forceScrollBottomRef.current = true;
    onSend(finalText);
  }, [
    attachments,
    canSend,
    composerValue,
    doneAttachments,
    isZh,
    onSend,
    threadKey,
    updateAttachmentsForThread,
  ]);

  useReloadBlocker("precision-chat-composer", composerValue.trim().length > 0);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      // Guard against macOS WKWebView IME confirmation firing Enter right after compositionend
      const recentlyEndedIme =
        Date.now() - lastCompositionEndAtRef.current < 120;
      if (
        e.nativeEvent.isComposing ||
        e.keyCode === 229 ||
        isComposingRef.current ||
        recentlyEndedIme
      ) {
        return;
      }
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        handleSubmit();
      }
    },
    [handleSubmit],
  );

  const handlePaste = useCallback(
    (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      const pastedImages = extractClipboardImageFiles(e.clipboardData);
      if (pastedImages.length > 0) {
        e.preventDefault();
        addFiles(pastedImages);
      }
    },
    [addFiles],
  );

  const onOpenFileLinkRef = useRef(onOpenFileLink);
  onOpenFileLinkRef.current = onOpenFileLink;
  const onOpenWorkItemRef = useRef(onOpenWorkItem);
  onOpenWorkItemRef.current = onOpenWorkItem;
  const onAnswerQuestionRef = useRef(onAnswerQuestion);
  onAnswerQuestionRef.current = onAnswerQuestion;
  const activeThreadCwdRef = useRef(activeThread?.cwd);
  activeThreadCwdRef.current = activeThread?.cwd;

  const handleAnswerQuestionStable = useCallback(
    (messageId: string, qIndex: number, optionLabel: string) => {
      onAnswerQuestionRef.current(messageId, qIndex, optionLabel);
    },
    [],
  );

  const handleProseClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      const anchor = target?.closest("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      const href = anchor.getAttribute("href")?.trim() ?? "";
      if (!href) return;

      e.preventDefault();
      e.stopPropagation();

      const workItemNum = parseWorkItemHref(href);
      if (workItemNum !== null) {
        onOpenWorkItemRef.current?.(workItemNum);
        return;
      }

      if (isExternalNavigableUrl(href)) {
        openExternalUrl(href);
        return;
      }

      const filePath = parseFileHrefPath(href);
      if (filePath && machineId) {
        if (onOpenFileLinkRef.current) {
          onOpenFileLinkRef.current(filePath, machineId);
          return;
        }
        const name = pathBasename(filePath);
        setAttachNotice(
          isZh ? `正在获取远端文件 ${name}…` : `Fetching remote file ${name}…`,
        );
        void fetchRemoteFile({
          machineId,
          path: filePath,
          cwd: activeThreadCwdRef.current,
        }).finally(() => {
          window.setTimeout(() => setAttachNotice(null), 2500);
        });
      }
    },
    [isZh, machineId],
  );

  const renderedMessages = useMemo(
    () =>
      isLoadingTranscript && blocks.length === 0 ? (
        <div className="px-0.5 py-4 text-[13.5px] text-foreground-muted">
          {isZh ? "正在同步终端对话记录…" : "Syncing terminal conversation…"}
        </div>
      ) : blocks.length > 0 ? (
        blocks.map((block) => {
          if (block.kind === "tool-group") {
            const open = Boolean(expandedToolGroups[block.id]);
            const uniqueNames = Array.from(
              new Set(
                block.tools
                  .map((tItem) => tItem.tool_name)
                  .filter(Boolean),
              ),
            );
            return (
                  <div
                    key={block.id}
                    className="flex flex-col overflow-hidden rounded-[10px] border border-border-outline bg-background"
                  >
                    <UnstyledAction
                      className="flex w-full items-center justify-between gap-2 px-3 py-[7px] text-left text-[13px] font-medium text-foreground-muted transition-colors duration-150 hover:bg-surface-hover/45 hover:text-foreground"
                      onClick={() =>
                        setExpandedToolGroups((prev) => ({
                          ...prev,
                          [block.id]: !prev[block.id],
                        }))
                      }
                    >
                      <span className="inline-flex min-w-0 items-center gap-2">
                        <span
                          className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-foreground-muted/70"
                          aria-hidden="true"
                        />
                        <span>
                          {isZh
                            ? `${block.tools.length} 次工具调用`
                            : `${block.tools.length} tool calls`}
                        </span>
                        {uniqueNames.length > 0 ? (
                          <span className="truncate font-mono text-[11.5px] text-foreground-muted">
                            {uniqueNames.slice(0, 3).join(", ")}
                          </span>
                        ) : null}
                      </span>
                      {open ? (
                        <ChevronDown size={14} strokeWidth={1.75} />
                      ) : (
                        <ChevronRight size={14} strokeWidth={1.75} />
                      )}
                    </UnstyledAction>
                    {open ? (
                      <div className="flex flex-col border-t border-border-outline bg-surface">
                        {block.tools.map((toolMsg) => {
                          const arg = cleanToolDisplayText(
                            toolMsg.tool_name,
                            toolMsg.text,
                          );
                          return (
                            <div
                              key={toolMsg.id}
                              className="flex min-w-0 items-center gap-2 border-b border-border-outline px-3 py-1.5 font-mono text-xs text-foreground-muted last:border-b-0"
                            >
                              <span
                                className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-foreground-muted/70"
                                aria-hidden="true"
                              />
                              {toolMsg.tool_name ? (
                                <span className="shrink-0 font-semibold text-foreground-secondary">
                                  {toolMsg.tool_name}
                                </span>
                              ) : null}
                              <span className="min-w-0 truncate">{arg}</span>
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              }

              const msg = block.message;
              const timeStr = formatClock(msg.at_ms);

              if (msg.role === "user") {
                if (isCompactionSummaryMessage(msg.text)) {
                  const open = Boolean(expandedToolGroups[msg.id]);
                  return (
                    <div
                      key={msg.id}
                      className="flex flex-col overflow-hidden rounded-[10px] border border-border-outline bg-background"
                    >
                      <UnstyledAction
                        className="flex w-full items-center justify-between gap-2 px-3 py-[7px] text-left text-[13px] font-medium text-foreground-muted transition-colors duration-150 hover:bg-surface-hover/45 hover:text-foreground"
                        onClick={() =>
                          setExpandedToolGroups((prev) => ({
                            ...prev,
                            [msg.id]: !prev[msg.id],
                          }))
                        }
                      >
                        <span className="inline-flex min-w-0 items-center gap-2">
                          <span
                            className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-foreground-muted/70"
                            aria-hidden="true"
                          />
                          <span>
                            {isZh
                              ? "上下文已压缩 · 已续接前序对话"
                              : "Context compacted · continued from earlier session"}
                          </span>
                          {timeStr ? (
                            <span className="font-mono text-[11px] text-foreground-muted">
                              {timeStr}
                            </span>
                          ) : null}
                        </span>
                        {open ? (
                          <ChevronDown size={14} strokeWidth={1.75} />
                        ) : (
                          <ChevronRight size={14} strokeWidth={1.75} />
                        )}
                      </UnstyledAction>
                      {open ? (
                        <div className="max-h-[280px] overflow-y-auto whitespace-pre-wrap break-words border-t border-border-outline bg-surface px-3 py-2.5 text-[12.5px] leading-[1.55] text-foreground-muted">
                          {msg.text}
                        </div>
                      ) : null}
                    </div>
                  );
                }

                const { text: cleanText, paths } = extractAllAttachments(
                  msg.text,
                );
                return (
                  <div key={msg.id} className="flex flex-col items-end gap-1">
                    {paths.length > 0 ? (
                      <div className="mb-1 flex flex-wrap justify-end gap-1.5">
                        {paths.map((p) => (
                          <span
                            key={p}
                            className="inline-flex h-[26px] max-w-[240px] items-center gap-1.5 rounded-lg border border-border-outline bg-surface px-[9px] text-xs font-medium text-foreground-secondary"
                            title={p}
                          >
                            <Paperclip size={12} strokeWidth={1.8} />
                            <span className="truncate">{pathBasename(p)}</span>
                          </span>
                        ))}
                      </div>
                    ) : null}
                    {cleanText ? (
                      <div className="max-w-[min(82%,600px)] whitespace-pre-wrap break-words rounded-[16px_6px_16px_16px] bg-surface-hover/65 px-3.5 py-2.5 text-sm leading-[1.55] text-foreground">
                        {cleanText
                          .split(/((?:odk:\/\/item\/|odk-item:\/\/)\d{1,6})(?![\w-])/gi)
                          .map((part, idx) => {
                            const num = parseWorkItemHref(part);
                            if (num === null) {
                              return <React.Fragment key={idx}>{part}</React.Fragment>;
                            }
                            return (
                              <UnstyledAction
                                key={idx}
                                onClick={() => onOpenWorkItemRef.current?.(num)}
                                className="mx-0.5 inline-flex items-center rounded border border-border-outline bg-surface px-1.5 py-0 font-mono text-xs font-semibold text-brand align-baseline transition-colors hover:border-brand/50 hover:bg-brand-soft"
                                title={isZh ? `查看任务 #${num} 详情` : `Open work item #${num}`}
                              >
                                #{num}
                              </UnstyledAction>
                            );
                          })}
                      </div>
                    ) : null}
                    {timeStr ? (
                      <span className="px-0.5 font-mono text-[11px] text-foreground-muted">
                        {timeStr}
                      </span>
                    ) : null}
                  </div>
                );
              }

              if (msg.role === "tool") {
                const arg = cleanToolDisplayText(msg.tool_name, msg.text);
                return (
                  <div key={msg.id} className="flex flex-col gap-2">
                    {arg || msg.tool_name ? (
                      <div className="flex flex-col overflow-hidden rounded-[10px] border border-border-outline bg-background">
                        <div className="flex min-w-0 items-center gap-2 px-3 py-1.5 font-mono text-xs text-foreground-muted">
                          <span
                            className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-foreground-muted/70"
                            aria-hidden="true"
                          />
                          {msg.tool_name ? (
                            <span className="shrink-0 font-semibold text-foreground-secondary">
                              {msg.tool_name}
                            </span>
                          ) : null}
                          <span className="min-w-0 truncate">{arg}</span>
                        </div>
                      </div>
                    ) : null}

                    {msg.plan && msg.plan.length > 0 ? (
                      <div className="flex flex-col gap-1.5 rounded-xl border border-border-outline bg-background px-3.5 py-2.5">
                        {msg.plan.map((step, sIdx) => (
                          <div
                            key={sIdx}
                            className={cn(
                              "flex items-center gap-2 text-[13.5px]",
                              step.status === "completed"
                                ? "text-foreground-muted line-through"
                                : "text-foreground",
                            )}
                          >
                            <span
                              className={cn(
                                "inline-block h-1.5 w-1.5 shrink-0 rounded-full",
                                step.status === "completed"
                                  ? "bg-success"
                                  : step.status === "in_progress"
                                    ? "bg-brand"
                                    : "bg-foreground-muted/70",
                              )}
                            />
                            <span>{step.title}</span>
                          </div>
                        ))}
                      </div>
                    ) : null}

                    {msg.questions && msg.questions.length > 0 ? (
                      <div className="flex flex-col gap-2.5 rounded-xl border border-border-outline bg-background px-3.5 py-3">
                        {msg.questions.map((q, qIdx) => {
                          const qKey = `${msg.id}:${qIdx}`;
                          const chosen = answeredQuestions[qKey];
                          return (
                            <div key={qKey} className="flex flex-col gap-2">
                              <div className="text-sm font-medium text-foreground">
                                {q.question}
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {q.options.map((opt) => {
                                  const isSelected = chosen === opt.label;
                                  return (
                                    <Button
                                      key={opt.label}
                                      variant={isSelected ? "default" : "outline"}
                                      size="sm"
                                      disabled={Boolean(chosen)}
                                      onClick={() =>
                                        handleAnswerQuestionStable(
                                          msg.id,
                                          qIdx,
                                          opt.label,
                                        )
                                      }
                                    >
                                      {opt.label}
                                    </Button>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              }

              // Agent Markdown prose
              return (
                <div
                  key={msg.id}
                  className="flex w-full flex-col items-start gap-1"
                >
                  <div
                    className="coss-chat-prose"
                    onClick={handleProseClick}
                    dangerouslySetInnerHTML={{
                      __html: renderSafeMarkdownHtml(msg.text),
                    }}
                  />
                  {timeStr ? (
                    <span className="px-0.5 font-mono text-[11px] text-foreground-muted">
                      {timeStr}
                    </span>
                  ) : null}
                </div>
              );
            })
          ) : fallbackMessages.length > 0 ? (
            fallbackMessages.map((msg) =>
              msg.role === "user" ? (
                <div key={msg.id} className="flex flex-col items-end gap-1">
                  <div className="max-w-[min(82%,600px)] whitespace-pre-wrap break-words rounded-[16px_6px_16px_16px] bg-surface-hover/65 px-3.5 py-2.5 text-sm leading-[1.55] text-foreground">
                    {msg.text}
                  </div>
                  <span className="px-0.5 font-mono text-[11px] text-foreground-muted">
                    {msg.timestamp}
                  </span>
                </div>
              ) : (
                <div
                  key={msg.id}
                  className="flex w-full flex-col items-start gap-1"
                >
                  <div
                    className="coss-chat-prose"
                    onClick={handleProseClick}
                    dangerouslySetInnerHTML={{
                      __html: renderSafeMarkdownHtml(msg.text),
                    }}
                  />
                  <span className="px-0.5 font-mono text-[11px] text-foreground-muted">
                    {msg.timestamp}
                  </span>
                </div>
              ),
            )
          ) : (
            <div className="px-0.5 py-4 text-sm leading-[22px] text-foreground-muted">
              {t("tasks.defaultRefHint")}
            </div>
          ),
    [
      answeredQuestions,
      blocks,
      expandedToolGroups,
      fallbackMessages,
      handleAnswerQuestionStable,
      handleProseClick,
      isLoadingTranscript,
      isZh,
      t,
    ],
  );

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface font-sans text-foreground">
      {/* Scrollable conversation stream */}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <div
          ref={scrollRef}
          className="relative min-h-0 flex-1 overflow-y-auto px-3.5 pt-4 pb-5 sm:px-5 sm:pt-5 sm:pb-7 [overflow-anchor:none]"
          style={{ overflowAnchor: "none" }}
          onScroll={handleScroll}
        >
          <div className="mx-auto flex w-full max-w-[780px] flex-col gap-4">
            {renderedMessages}

            {agentActivity?.busy ? (
              <div
                className="inline-flex w-fit items-center gap-2.5 rounded-xl border border-border-outline bg-background px-3 py-2 text-[13px] font-medium text-foreground-muted"
                data-testid="coss-agent-thinking"
              >
                <span
                  className="inline-flex items-center gap-1"
                  aria-hidden="true"
                >
                  <span className="h-[5px] w-[5px] rounded-full bg-brand animate-[coss-thinking-pulse_1.3s_infinite_ease-in-out]" />
                  <span className="h-[5px] w-[5px] rounded-full bg-brand animate-[coss-thinking-pulse_1.3s_infinite_ease-in-out] [animation-delay:0.16s]" />
                  <span className="h-[5px] w-[5px] rounded-full bg-brand animate-[coss-thinking-pulse_1.3s_infinite_ease-in-out] [animation-delay:0.32s]" />
                </span>
                <span>
                  {agentActivity.phase === "tooling"
                    ? isZh
                      ? `${activeBotName ? `${activeBotName} ` : ""}正在执行工具…`
                      : `${activeBotName ? `${activeBotName} is running` : "Running"} tools…`
                    : isZh
                      ? `${activeBotName ? `${activeBotName} ` : ""}正在思考…`
                      : `${activeBotName ? `${activeBotName} is thinking…` : "Thinking…"}`}
                </span>
                {agentActivity.startedAtMs ? (
                  <span className="font-mono text-[11.5px] text-foreground-muted">
                    {Math.max(1, Math.floor((nowTick - agentActivity.startedAtMs) / 1000))}s
                  </span>
                ) : null}
              </div>
            ) : null}

            <div ref={endRef} />
          </div>
        </div>

        {showJumpLatest ? (
          <div className="pointer-events-none absolute right-0 bottom-3 left-0 z-10 flex justify-center">
            <Button
              variant="outline"
              size="xs"
              className="pointer-events-auto h-[30px] rounded-full px-3 text-xs shadow-sm/5 transition-transform hover:-translate-y-px"
              onClick={() => {
                pinnedToBottomRef.current = true;
                setShowJumpLatest(false);
                if (scrollRef.current) {
                  scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
                }
              }}
            >
              <ArrowDown size={13} strokeWidth={2} />
              <span>{isZh ? "跳至最新" : "Jump to latest"}</span>
            </Button>
          </div>
        ) : null}
      </div>

      {/* Coss UI Floating Multi-line Composer with Queued Strip & Attachments */}
      <div ref={composerShellRef} className="shrink-0 bg-surface px-3 pt-2 pb-2.5 sm:px-5 sm:pt-2.5 sm:pb-3.5">
        <div className="mx-auto flex w-full max-w-[780px] flex-col gap-1.5">
          {queuedPrompts.length > 0 ? (
            <div
              className="mb-1 flex flex-col overflow-hidden rounded-xl border border-border-outline bg-background"
              data-testid="coss-queue-strip"
            >
              <div className="flex items-center justify-between gap-2 border-b border-border-outline px-3 py-1.5 text-xs font-medium text-foreground-muted">
                <span className="inline-flex items-center gap-[7px]">
                  <span
                    className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-brand"
                    aria-hidden="true"
                  />
                  <span>
                    {isZh
                      ? `队列中 (${queuedPrompts.length}) · 当前步骤完成后自动发送`
                      : `Queued (${queuedPrompts.length}) · will send automatically`}
                  </span>
                </span>
              </div>
              {queuedPrompts.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 border-b border-border-outline bg-surface px-3 py-[7px] text-[13px] text-foreground last:border-b-0"
                >
                  <span className="min-w-0 flex-1 truncate" title={item.body}>
                    {item.body}
                  </span>
                  <div className="inline-flex shrink-0 items-center gap-1">
                    {onSteerQueuedPrompt ? (
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => onSteerQueuedPrompt(item.id, item.body)}
                        title={isZh ? "立即插队发送" : "Send immediately"}
                      >
                        {isZh ? "立即发送" : "Send now"}
                      </Button>
                    ) : null}
                    {onRemoveQueuedPrompt ? (
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        className="h-5 w-5 rounded-full text-foreground-muted hover:bg-surface-hover hover:text-foreground"
                        onClick={() => {
                          onRemoveQueuedPrompt(item.id);
                          onComposerChange(
                            composerValue.trim()
                              ? `${item.body}\n${composerValue}`
                              : item.body,
                          );
                          window.setTimeout(() => textareaRef.current?.focus(), 0);
                        }}
                        aria-label={isZh ? "撤回并重新编辑" : "Recall to edit"}
                        title={isZh ? "撤回并重新编辑" : "Recall to edit"}
                        data-testid="coss-queue-recall-btn"
                      >
                        <Undo2 size={12} />
                      </Button>
                    ) : null}
                    {onRemoveQueuedPrompt ? (
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        className="h-5 w-5 rounded-full text-foreground-muted hover:bg-surface-hover hover:text-foreground"
                        onClick={() => onRemoveQueuedPrompt(item.id)}
                        aria-label={isZh ? "取消排队" : "Cancel queued prompt"}
                        title={isZh ? "取消排队" : "Cancel"}
                      >
                        <X size={13} />
                      </Button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          <div
            className={cn(
              "flex flex-col rounded-2xl border bg-clip-padding shadow-sm transition-all duration-150 focus-within:border-foreground/30 focus-within:ring-[3px] focus-within:ring-foreground/[0.08]",
              isDragging
                ? "border-brand bg-brand-soft"
                : "border-border bg-surface",
            )}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const dropped = Array.from(e.dataTransfer.files ?? []);
              if (dropped.length > 0) addFiles(dropped);
            }}
          >
            {/* Staged Attachment Tray — crisp 56×56 squares, click to zoom with filename & size */}
            {attachments.length > 0 ? (
              <div
                className="flex flex-wrap gap-2.5 px-3 pt-3 pb-1"
                data-testid="coss-composer-attachments"
              >
                {attachments.map((att) => {
                  const ext = att.name.includes(".")
                    ? att.name.split(".").pop()?.slice(0, 5).toUpperCase() ?? "FILE"
                    : "FILE";
                  return (
                    <div
                      key={att.id}
                      className="group relative h-14 w-14 shrink-0"
                    >
                      <UnstyledAction
                        onClick={() => setPreviewAttachmentId(att.id)}
                        data-testid={`coss-attachment-tile-${att.id}`}
                        title={isZh ? "点击查看大图与文件信息" : "Click to preview"}
                        aria-label={att.name}
                        className={cn(
                          "relative flex h-14 w-14 flex-col items-center justify-center overflow-hidden rounded-xl border bg-background p-0 transition-all duration-150 hover:border-foreground/30",
                          att.state === "error"
                            ? "border-danger/60"
                            : "border-border-outline",
                        )}
                      >
                        {att.isImage && att.previewUrl ? (
                          <img
                            src={att.previewUrl}
                            alt={att.name}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex flex-col items-center justify-center gap-0.5 text-foreground-muted">
                            {att.isImage ? (
                              <ImageIcon size={18} strokeWidth={1.7} />
                            ) : (
                              <FileText size={18} strokeWidth={1.7} />
                            )}
                            <span className="font-mono text-[9.5px] font-semibold tracking-tight text-foreground-secondary">
                              {ext}
                            </span>
                          </div>
                        )}
                        {att.state === "uploading" ? (
                          <span className="absolute inset-0 flex items-center justify-center bg-background/70">
                            <Loader2
                              size={16}
                              className="animate-spin text-foreground"
                            />
                          </span>
                        ) : att.state === "error" ? (
                          <span className="absolute inset-0 flex items-center justify-center bg-danger/15 text-danger">
                            <RotateCcw size={15} />
                          </span>
                        ) : null}
                      </UnstyledAction>

                      <UnstyledAction
                        onClick={(e) => {
                          e.stopPropagation();
                          if (previewAttachmentId === att.id) {
                            setPreviewAttachmentId(null);
                          }
                          removeAttachment(att.id);
                        }}
                        aria-label={isZh ? "移除附件" : "Remove attachment"}
                        className="absolute -top-1.5 -right-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full border border-border-outline bg-surface text-foreground-muted shadow-xs transition-colors hover:bg-surface-hover hover:text-foreground"
                      >
                        <X size={11} strokeWidth={2.2} />
                      </UnstyledAction>
                    </div>
                  );
                })}
              </div>
            ) : null}

            {/* Hidden file input */}
            <FileInput
              inputRef={fileInputRef}
              multiple
              onChange={(e) => {
                const picked = Array.from(e.target.files ?? []);
                if (picked.length > 0) addFiles(picked);
                e.target.value = "";
              }}
            />

            {/* Multi-line adaptive textarea */}
            <Textarea
              ref={textareaRef}
              data-testid="precision-chat-composer"
              unstyled
              rows={1}
              className="w-full [&_textarea]:box-border [&_textarea]:max-h-[180px] [&_textarea]:min-h-[44px] [&_textarea]:max-sm:min-h-[44px] [&_textarea]:w-full [&_textarea]:resize-none [&_textarea]:border-0 [&_textarea]:bg-transparent [&_textarea]:px-3.5 [&_textarea]:pt-3 [&_textarea]:pb-1.5 [&_textarea]:font-sans [&_textarea]:text-sm [&_textarea]:leading-normal [&_textarea]:text-foreground [&_textarea]:outline-none [&_textarea]:placeholder:text-foreground-muted"
              value={composerValue}
              onChange={(e) => onComposerChange(e.target.value)}
              onCompositionStart={() => {
                isComposingRef.current = true;
              }}
              onCompositionEnd={() => {
                isComposingRef.current = false;
                lastCompositionEndAtRef.current = Date.now();
              }}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              placeholder={
                agentActivity?.busy
                  ? isZh
                    ? `排队发送给 ${displayRef}…`
                    : `Queue message for ${displayRef}…`
                  : isZh
                    ? `给 ${displayRef} 发消息…`
                    : `Message ${displayRef}…`
              }
              aria-label={isZh ? "发送消息" : "Send message"}
            />

            {/* Bottom action bar (Coss UI ComposerActions) */}
            <div className="flex items-center justify-between gap-2 px-2.5 pt-1.5 pb-2">
              <div className="inline-flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-[30px] gap-[5px] px-[9px] text-[13px] text-foreground-muted hover:bg-surface-hover/65 hover:text-foreground"
                  data-testid="coss-composer-attach-btn"
                  onClick={() => fileInputRef.current?.click()}
                  title={
                    isZh
                      ? "添加图片或文件附件"
                      : "Attach images or files"
                  }
                >
                  <Paperclip size={15} strokeWidth={1.8} />
                  <span>{isZh ? "附件" : "Attach"}</span>
                </Button>
              </div>

              <div className="inline-flex items-center gap-1.5">
                {agentActivity?.busy && onInterrupt ? (
                  <Button
                    variant="outline"
                    size={canSend ? "icon-sm" : "sm"}
                    className={cn(
                      "rounded-full border-danger/35 bg-danger/10 text-danger hover:bg-danger/15 hover:text-danger",
                      !canSend && "h-8 gap-1.5 px-3 text-xs font-medium",
                    )}
                    data-testid="coss-composer-stop-btn"
                    onClick={onInterrupt}
                    aria-label={isZh ? "停止生成" : "Stop generating"}
                    title={isZh ? "停止生成 (发送 Esc 中断)" : "Stop generating (Esc)"}
                  >
                    <Square size={11} className="fill-current" />
                    {!canSend ? (
                      <span>{isZh ? "停止" : "Stop"}</span>
                    ) : null}
                  </Button>
                ) : null}
                {!(agentActivity?.busy && onInterrupt && !canSend) ? (
                  <Button
                    variant="default"
                    size="icon-sm"
                    className="rounded-full shadow-sm disabled:opacity-40 disabled:shadow-none"
                    data-testid="coss-composer-send-btn"
                    disabled={!canSend}
                    onClick={handleSubmit}
                    aria-label={isZh ? "发送" : "Send"}
                    title={isZh ? "发送 (Enter)" : "Send (Enter)"}
                  >
                    <ArrowUp size={16} strokeWidth={2.2} />
                  </Button>
                ) : null}
              </div>
            </div>
          </div>

          <div
            className={cn(
              "items-center justify-between px-1 text-xs text-foreground-muted",
              attachNotice ? "flex" : "hidden md:flex",
            )}
          >
            <span>{attachNotice ?? ""}</span>
            <span className="hidden md:inline">
              {isZh
                ? "Enter 发送 · Shift + Enter 换行 · ⌘V 粘贴截图"
                : "Enter to send · Shift + Enter for new line · ⌘V paste screenshot"}
            </span>
          </div>
        </div>
      </div>

      {/* Zoomed Attachment Preview Modal (shows full image + filename & file size) */}
      <Dialog
        open={Boolean(previewAttachment)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setPreviewAttachmentId(null);
        }}
        className="max-w-xl"
      >
        {previewAttachment ? (
          <>
            <DialogHeader>
              <DialogTitle className="break-all pr-6 text-sm">
                {previewAttachment.name}
              </DialogTitle>
            </DialogHeader>
            <DialogBody className="flex flex-col items-center gap-3">
              {previewAttachment.isImage && previewAttachment.previewUrl ? (
                <img
                  src={previewAttachment.previewUrl}
                  alt={previewAttachment.name}
                  className="max-h-[65vh] w-full rounded-xl border border-border-outline bg-background object-contain"
                />
              ) : (
                <div className="flex w-full flex-col items-center justify-center gap-2 rounded-xl border border-border-outline bg-background py-10 text-foreground-muted">
                  <FileText size={32} strokeWidth={1.5} />
                  <span className="break-all px-4 text-center text-sm font-medium text-foreground">
                    {previewAttachment.name}
                  </span>
                </div>
              )}
              <div className="flex w-full items-center justify-between gap-2 text-xs text-foreground-muted">
                <span className="font-mono">
                  {formatAttachmentSize(previewAttachment.size)}
                </span>
                <span>
                  {previewAttachment.state === "uploading"
                    ? isZh
                      ? "正在上传…"
                      : "Uploading…"
                    : previewAttachment.state === "error"
                      ? previewAttachment.error ??
                        (isZh ? "上传失败" : "Upload failed")
                      : isZh
                        ? "已就绪"
                        : "Ready"}
                </span>
              </div>
            </DialogBody>
            <DialogFooter>
              {previewAttachment.state === "error" ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    void uploadOne(threadKey, previewAttachment.id, machineId)
                  }
                >
                  <RotateCcw size={13} />
                  <span>{isZh ? "重试上传" : "Retry"}</span>
                </Button>
              ) : null}
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const id = previewAttachment.id;
                  setPreviewAttachmentId(null);
                  removeAttachment(id);
                }}
              >
                {isZh ? "移除附件" : "Remove"}
              </Button>
              <Button
                variant="default"
                size="sm"
                onClick={() => setPreviewAttachmentId(null)}
              >
                {isZh ? "关闭" : "Close"}
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </Dialog>
    </div>
  );
}
