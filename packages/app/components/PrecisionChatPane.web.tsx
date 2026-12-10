import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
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
import {
  isExternalNavigableUrl,
  openExternalUrl,
} from "@/lib/openExternalUrl";
import type { TerminalTranscriptMessage } from "@/lib/terminalTranscriptApi";
import type { HubChatMessage } from "@/lib/usePrecisionHubChat";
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
 * Render Agent Markdown safely into HTML using `marked` (escaping raw HTML blocks
 * without double-escaping characters inside inline/fenced code spans).
 */
export function renderSafeMarkdownHtml(markdown: string): string {
  if (!markdown.trim()) return "";
  const renderer = new marked.Renderer();
  renderer.html = ({ text }: { text: string }) => escapeHtml(text);
  const rendered = marked.parse(markdown, {
    gfm: true,
    breaks: true,
    async: false,
    renderer,
  });
  return typeof rendered === "string" ? rendered : escapeHtml(markdown);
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

export interface PrecisionChatPaneProps {
  activeThread: LocalAgentTaskRecord | null;
  displayRef: string;
  transcriptMessages: readonly TerminalTranscriptMessage[];
  fallbackMessages: readonly HubChatMessage[];
  isLoadingTranscript: boolean;
  agentActivity?: ChatAgentActivity;
  queuedPrompts?: readonly ChatQueuedPrompt[];
  onSteerQueuedPrompt?: (id: string, body: string) => void;
  onRemoveQueuedPrompt?: (id: string) => void;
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
  answeredQuestions: Record<string, string>;
}

export function PrecisionChatPane({
  activeThread,
  displayRef,
  transcriptMessages,
  fallbackMessages,
  isLoadingTranscript,
  agentActivity,
  queuedPrompts = [],
  onSteerQueuedPrompt,
  onRemoveQueuedPrompt,
  composerValue,
  onComposerChange,
  onSend,
  onAnswerQuestion,
  onOpenFileLink,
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
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!agentActivity?.busy) return;
    setNowTick(Date.now());
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [agentActivity?.busy]);

  // Staged attachments scoped per thread so switching conversations never leaks drafts
  const threadKey = activeThread?.id ?? "__new__";
  const [attachmentsByThread, setAttachmentsByThread] = useState<
    Record<string, StagedChatAttachment[]>
  >({});
  const attachments = attachmentsByThread[threadKey] ?? [];
  const updateAttachmentsForThread = useCallback(
    (
      targetKey: string,
      updater:
        | StagedChatAttachment[]
        | ((prev: StagedChatAttachment[]) => StagedChatAttachment[]),
    ) => {
      setAttachmentsByThread((prevMap) => {
        const current = prevMap[targetKey] ?? [];
        const next =
          typeof updater === "function" ? updater(current) : updater;
        if (next === current) return prevMap;
        return { ...prevMap, [targetKey]: next };
      });
    },
    [],
  );
  const [attachNotice, setAttachNotice] = useState<string | null>(null);
  const uploadMapRef = useRef(
    new Map<string, { file: File; abort: AbortController }>(),
  );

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
        patchAttachment(targetKey, id, {
          state: "error",
          error: isZh ? "上传失败，点击重试" : "Upload failed, retry",
        });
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
        <div
          style={{
            padding: "16px 2px",
            fontSize: 13.5,
            color: "rgb(var(--color-fg-3))",
          }}
        >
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
                  <div key={block.id} className="coss-tool-group">
                    <button
                      type="button"
                      className="coss-tool-group-trigger"
                      onClick={() =>
                        setExpandedToolGroups((prev) => ({
                          ...prev,
                          [block.id]: !prev[block.id],
                        }))
                      }
                    >
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 8,
                          minWidth: 0,
                        }}
                      >
                        <span className="odk-dot" aria-hidden="true" />
                        <span>
                          {isZh
                            ? `${block.tools.length} 次工具调用`
                            : `${block.tools.length} tool calls`}
                        </span>
                        {uniqueNames.length > 0 ? (
                          <span
                            style={{
                              fontFamily: "var(--font-mono)",
                              fontSize: 11.5,
                              color: "rgb(var(--color-fg-3))",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {uniqueNames.slice(0, 3).join(", ")}
                          </span>
                        ) : null}
                      </span>
                      {open ? (
                        <ChevronDown size={14} strokeWidth={1.75} />
                      ) : (
                        <ChevronRight size={14} strokeWidth={1.75} />
                      )}
                    </button>
                    {open ? (
                      <div className="coss-tool-list">
                        {block.tools.map((toolMsg) => {
                          const arg = cleanToolDisplayText(
                            toolMsg.tool_name,
                            toolMsg.text,
                          );
                          return (
                            <div key={toolMsg.id} className="coss-tool-row">
                              <span className="odk-dot" aria-hidden="true" />
                              {toolMsg.tool_name ? (
                                <span className="coss-tool-name">
                                  {toolMsg.tool_name}
                                </span>
                              ) : null}
                              <span className="coss-tool-arg">{arg}</span>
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
                    <div key={msg.id} className="coss-tool-group">
                      <button
                        type="button"
                        className="coss-tool-group-trigger"
                        onClick={() =>
                          setExpandedToolGroups((prev) => ({
                            ...prev,
                            [msg.id]: !prev[msg.id],
                          }))
                        }
                      >
                        <span
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 8,
                            minWidth: 0,
                          }}
                        >
                          <span className="odk-dot" aria-hidden="true" />
                          <span>
                            {isZh
                              ? "上下文已压缩 · 已续接前序对话"
                              : "Context compacted · continued from earlier session"}
                          </span>
                          {timeStr ? (
                            <span
                              style={{
                                fontFamily: "var(--font-mono)",
                                fontSize: 11,
                                color: "rgb(var(--color-fg-3))",
                              }}
                            >
                              {timeStr}
                            </span>
                          ) : null}
                        </span>
                        {open ? (
                          <ChevronDown size={14} strokeWidth={1.75} />
                        ) : (
                          <ChevronRight size={14} strokeWidth={1.75} />
                        )}
                      </button>
                      {open ? (
                        <div
                          style={{
                            padding: "10px 12px",
                            borderTop: "1px solid rgb(var(--color-line-soft))",
                            background: "rgb(var(--color-bg-2))",
                            fontSize: 12.5,
                            lineHeight: 1.55,
                            color: "rgb(var(--color-fg-2))",
                            whiteSpace: "pre-wrap",
                            wordBreak: "break-word",
                            maxHeight: 280,
                            overflowY: "auto",
                          }}
                        >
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
                  <div key={msg.id} className="coss-chat-user-row">
                    {paths.length > 0 ? (
                      <div className="coss-chat-user-attachments">
                        {paths.map((p) => (
                          <span key={p} className="coss-chat-att-pill" title={p}>
                            <Paperclip size={12} strokeWidth={1.8} />
                            <span
                              style={{
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                              }}
                            >
                              {pathBasename(p)}
                            </span>
                          </span>
                        ))}
                      </div>
                    ) : null}
                    {cleanText ? (
                      <div className="coss-chat-user-bubble">{cleanText}</div>
                    ) : null}
                    {timeStr ? (
                      <span className="coss-chat-meta">{timeStr}</span>
                    ) : null}
                  </div>
                );
              }

              if (msg.role === "tool") {
                const arg = cleanToolDisplayText(msg.tool_name, msg.text);
                return (
                  <div
                    key={msg.id}
                    style={{ display: "flex", flexDirection: "column", gap: 8 }}
                  >
                    {arg || msg.tool_name ? (
                      <div className="coss-tool-group">
                        <div className="coss-tool-row">
                          <span className="odk-dot" aria-hidden="true" />
                          {msg.tool_name ? (
                            <span className="coss-tool-name">
                              {msg.tool_name}
                            </span>
                          ) : null}
                          <span className="coss-tool-arg">{arg}</span>
                        </div>
                      </div>
                    ) : null}

                    {msg.plan && msg.plan.length > 0 ? (
                      <div
                        style={{
                          padding: "10px 14px",
                          borderRadius: 12,
                          border: "1px solid rgb(var(--color-line-soft))",
                          background: "rgb(var(--color-bg-0))",
                          display: "flex",
                          flexDirection: "column",
                          gap: 6,
                        }}
                      >
                        {msg.plan.map((step, sIdx) => (
                          <div
                            key={sIdx}
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: 8,
                              fontSize: 13.5,
                              color:
                                step.status === "completed"
                                  ? "rgb(var(--color-fg-3))"
                                  : "rgb(var(--color-fg-0))",
                              textDecoration:
                                step.status === "completed"
                                  ? "line-through"
                                  : "none",
                            }}
                          >
                            <span
                              className={
                                step.status === "completed"
                                  ? "odk-dot ok"
                                  : step.status === "in_progress"
                                    ? "odk-dot run"
                                    : "odk-dot"
                              }
                            />
                            <span>{step.title}</span>
                          </div>
                        ))}
                      </div>
                    ) : null}

                    {msg.questions && msg.questions.length > 0 ? (
                      <div
                        style={{
                          padding: "12px 14px",
                          borderRadius: 12,
                          border: "1px solid rgb(var(--color-line-soft))",
                          background: "rgb(var(--color-bg-0))",
                          display: "flex",
                          flexDirection: "column",
                          gap: 10,
                        }}
                      >
                        {msg.questions.map((q, qIdx) => {
                          const qKey = `${msg.id}:${qIdx}`;
                          const chosen = answeredQuestions[qKey];
                          return (
                            <div
                              key={qKey}
                              style={{
                                display: "flex",
                                flexDirection: "column",
                                gap: 8,
                              }}
                            >
                              <div
                                style={{
                                  fontSize: 14,
                                  fontWeight: 500,
                                  color: "rgb(var(--color-fg-0))",
                                }}
                              >
                                {q.question}
                              </div>
                              <div
                                style={{
                                  display: "flex",
                                  flexWrap: "wrap",
                                  gap: 6,
                                }}
                              >
                                {q.options.map((opt) => {
                                  const isSelected = chosen === opt.label;
                                  return (
                                    <button
                                      key={opt.label}
                                      type="button"
                                      className={
                                        isSelected
                                          ? "odk-btn odk-btn--sm odk-btn--primary"
                                          : "odk-btn odk-btn--sm"
                                      }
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
                                    </button>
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
                <div key={msg.id} className="coss-chat-agent-row">
                  <div
                    className="coss-chat-prose"
                    onClick={handleProseClick}
                    dangerouslySetInnerHTML={{
                      __html: renderSafeMarkdownHtml(msg.text),
                    }}
                  />
                  {timeStr ? (
                    <span className="coss-chat-meta">{timeStr}</span>
                  ) : null}
                </div>
              );
            })
          ) : fallbackMessages.length > 0 ? (
            fallbackMessages.map((msg) =>
              msg.role === "user" ? (
                <div key={msg.id} className="coss-chat-user-row">
                  <div className="coss-chat-user-bubble">{msg.text}</div>
                  <span className="coss-chat-meta">{msg.timestamp}</span>
                </div>
              ) : (
                <div key={msg.id} className="coss-chat-agent-row">
                  <div
                    className="coss-chat-prose"
                    onClick={handleProseClick}
                    dangerouslySetInnerHTML={{
                      __html: renderSafeMarkdownHtml(msg.text),
                    }}
                  />
                  <span className="coss-chat-meta">{msg.timestamp}</span>
                </div>
              ),
            )
          ) : (
            <div
              style={{
                padding: "16px 2px",
                fontSize: 14,
                lineHeight: "22px",
                color: "rgb(var(--color-fg-3))",
              }}
            >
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
    <div className="coss-chat-root">
      {/* Scrollable conversation stream */}
      <div className="coss-chat-stream-wrap">
        <div
          ref={scrollRef}
          className="coss-chat-scroll"
          onScroll={handleScroll}
        >
          <div className="coss-chat-column">
            {renderedMessages}

            {agentActivity?.busy ? (
              <div className="coss-thinking-row" data-testid="coss-agent-thinking">
                <span className="coss-thinking-dots" aria-hidden="true">
                  <span className="coss-thinking-dot" />
                  <span className="coss-thinking-dot" />
                  <span className="coss-thinking-dot" />
                </span>
                <span>
                  {agentActivity.phase === "tooling"
                    ? isZh
                      ? "Agent 正在执行工具…"
                      : "Agent is running tools…"
                    : isZh
                      ? "Agent 正在思考…"
                      : "Agent is thinking…"}
                </span>
                {agentActivity.startedAtMs ? (
                  <span className="coss-thinking-elapsed">
                    {Math.max(1, Math.floor((nowTick - agentActivity.startedAtMs) / 1000))}s
                  </span>
                ) : null}
              </div>
            ) : null}

            <div ref={endRef} />
          </div>
        </div>

        {showJumpLatest ? (
          <div className="coss-jump-latest-wrap">
            <button
              type="button"
              className="coss-jump-latest-btn"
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
            </button>
          </div>
        ) : null}
      </div>

      {/* Coss UI Floating Multi-line Composer with Queued Strip & Attachments */}
      <div ref={composerShellRef} className="coss-composer-shell">
        <div className="coss-composer-inner">
          {queuedPrompts.length > 0 ? (
            <div className="coss-queue-strip" data-testid="coss-queue-strip">
              <div className="coss-queue-header">
                <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                  <span className="odk-dot run" aria-hidden="true" />
                  <span>
                    {isZh
                      ? `队列中 (${queuedPrompts.length}) · Agent 完成当前步骤后自动发送`
                      : `Queued (${queuedPrompts.length}) · will send when Agent finishes`}
                  </span>
                </span>
              </div>
              {queuedPrompts.map((item) => (
                <div key={item.id} className="coss-queue-item">
                  <span className="coss-queue-item-text" title={item.body}>
                    {item.body}
                  </span>
                  <div className="coss-queue-item-actions">
                    {onSteerQueuedPrompt ? (
                      <button
                        type="button"
                        className="odk-btn odk-btn--xs"
                        onClick={() => onSteerQueuedPrompt(item.id, item.body)}
                        title={isZh ? "立即插队发送" : "Send immediately"}
                      >
                        {isZh ? "立即发送" : "Send now"}
                      </button>
                    ) : null}
                    {onRemoveQueuedPrompt ? (
                      <button
                        type="button"
                        className="coss-composer-att-remove"
                        onClick={() => onRemoveQueuedPrompt(item.id)}
                        aria-label={isZh ? "取消排队" : "Cancel queued prompt"}
                        title={isZh ? "取消排队" : "Cancel"}
                      >
                        <X size={13} />
                      </button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          <div
            className={
              isDragging
                ? "coss-composer-card coss-composer-card--dragging"
                : "coss-composer-card"
            }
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
            {/* Staged Attachment Tray */}
            {attachments.length > 0 ? (
              <div
                className="coss-composer-attachments"
                data-testid="coss-composer-attachments"
              >
                {attachments.map((att) => (
                  <div key={att.id} className="coss-composer-att-chip">
                    {att.isImage && att.previewUrl ? (
                      <img
                        src={att.previewUrl}
                        alt={att.name}
                        className="coss-composer-att-thumb"
                      />
                    ) : (
                      <span className="coss-composer-att-icon">
                        {att.isImage ? (
                          <ImageIcon size={15} strokeWidth={1.75} />
                        ) : (
                          <FileText size={15} strokeWidth={1.75} />
                        )}
                      </span>
                    )}
                    <div className="coss-composer-att-info">
                      <span className="coss-composer-att-name" title={att.name}>
                        {att.name}
                      </span>
                      <span className="coss-composer-att-sub">
                        {att.state === "uploading"
                          ? isZh
                            ? "上传中…"
                            : "Uploading…"
                          : att.state === "error"
                            ? att.error ?? (isZh ? "上传失败" : "Failed")
                            : formatAttachmentSize(att.size)}
                      </span>
                    </div>
                    {att.state === "uploading" ? (
                      <Loader2
                        size={14}
                        className="animate-spin"
                        style={{ color: "rgb(var(--color-fg-3))", flexShrink: 0 }}
                      />
                    ) : att.state === "error" ? (
                      <button
                        type="button"
                        className="coss-composer-att-remove"
                        onClick={() => void uploadOne(threadKey, att.id, machineId)}
                        title={isZh ? "重试上传" : "Retry upload"}
                      >
                        <RotateCcw size={13} />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="coss-composer-att-remove"
                      onClick={() => removeAttachment(att.id)}
                      aria-label={isZh ? "移除附件" : "Remove attachment"}
                    >
                      <X size={13} />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}

            {/* Hidden file input */}
            <input
              ref={fileInputRef}
              type="file"
              multiple
              style={{ display: "none" }}
              onChange={(e) => {
                const picked = Array.from(e.target.files ?? []);
                if (picked.length > 0) addFiles(picked);
                e.target.value = "";
              }}
            />

            {/* Multi-line adaptive textarea */}
            <textarea
              ref={textareaRef}
              rows={1}
              className="coss-composer-textarea"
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
                    ? `Agent 正在思考，向 ${displayRef} 发送将自动加入队列…`
                    : `Agent is thinking — message ${displayRef} to queue…`
                  : isZh
                    ? `向 ${displayRef} 发送指令，支持粘贴截图或拖入文件…`
                    : `Message ${displayRef} — paste screenshots or drop files…`
              }
              aria-label={isZh ? "发送消息" : "Send message"}
            />

            {/* Bottom action bar (Coss UI ComposerActions) */}
            <div className="coss-composer-actions">
              <div className="coss-composer-action-group">
                <button
                  type="button"
                  className="coss-composer-icon-btn"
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
                </button>
              </div>

              <div className="coss-composer-action-group">
                <button
                  type="button"
                  className="coss-composer-send-btn"
                  data-testid="coss-composer-send-btn"
                  disabled={!canSend}
                  onClick={handleSubmit}
                  aria-label={isZh ? "发送" : "Send"}
                  title={isZh ? "发送 (Enter)" : "Send (Enter)"}
                >
                  <ArrowUp size={16} strokeWidth={2.2} />
                </button>
              </div>
            </div>
          </div>

          <div className="coss-composer-hint-row">
            <span>{attachNotice ?? ""}</span>
            <span>
              {isZh
                ? "Enter 发送 · Shift + Enter 换行 · ⌘V 粘贴截图"
                : "Enter to send · Shift + Enter for new line · ⌘V paste screenshot"}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
