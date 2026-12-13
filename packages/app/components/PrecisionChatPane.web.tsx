import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowDown,
  ChevronDown,
  ChevronRight,
  Paperclip,
} from "lucide-react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { pathBasename } from "@/lib/assistantAttach";
import { fetchRemoteFile } from "@/lib/fetchRemoteFile";
import { useI18n } from "@/lib/i18n";
import {
  isCompactionSummaryMessage,
  linkifyTaskRefsInMarkdown,
  parseFileHrefPath,
  parseWorkItemHref,
  renderSafeMarkdownHtml,
} from "@/lib/precisionChatMarkdown";

export {
  isCompactionSummaryMessage,
  linkifyTaskRefsInMarkdown,
  parseFileHrefPath,
  parseWorkItemHref,
  renderSafeMarkdownHtml,
};
import {
  isExternalNavigableUrl,
  openExternalUrl,
} from "@/lib/openExternalUrl";
import { cn } from "@/lib/cn";
import type {
  TerminalPlanStep,
  TerminalTranscriptMessage,
} from "@/lib/terminalTranscriptApi";
import type { HubChatMessage } from "@/lib/usePrecisionHubChat";
import { ActionChip, Badge, Button, UnstyledAction } from "@/components/odk-ui";
import {
  ConversationAgentLogo,
  resolveConversationAgent,
} from "./PrecisionAgentIcon.web";
import {
  PrecisionChatComposer,
  type ChatAgentActivity,
  type ChatQueuedPrompt,
} from "./PrecisionChatComposer.web";
import { deriveThreadRecap } from "@/lib/threadTitleAndRecap";
import { PrecisionChatStepsPanel } from "./PrecisionChatStepsPanel.web";
import { PrecisionQuestionCard } from "./PrecisionQuestionCard.web";
import "./PrecisionChatPane.css";

// ── Pure helpers (exported & unit-tested) ──────────────────────────────────

import {
  composeMessageWithAttachments,
  extractAllAttachments,
  formatAttachmentSize,
  sanitizeAttachFilename,
  type StagedChatAttachment,
} from "@/lib/precisionChatAttachments";

export {
  composeMessageWithAttachments,
  extractAllAttachments,
  formatAttachmentSize,
  sanitizeAttachFilename,
  type ChatAgentActivity,
  type ChatQueuedPrompt,
  type StagedChatAttachment,
};

export type ChatStreamBlock =
  | { kind: "message"; message: TerminalTranscriptMessage }
  | { kind: "tool-group"; id: string; tools: TerminalTranscriptMessage[] };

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

function isPlanOnlyToolMessage(msg: TerminalTranscriptMessage): boolean {
  return (
    msg.role === "tool" &&
    Boolean(msg.plan && msg.plan.length > 0) &&
    (!msg.questions || msg.questions.length === 0)
  );
}

/**
 * Extract the latest `update_steps` / `TodoWrite` plan snapshot for the active
 * conversation so it can be docked in the live Steps rail instead of repeated
 * inline in the chat transcript.
 */
export function extractLatestPlanSteps(
  messages: readonly TerminalTranscriptMessage[],
): readonly TerminalPlanStep[] {
  for (let i = messages.length - 1; i >= 0; i--) {
    const plan = messages[i]?.plan;
    if (plan && plan.length > 0) {
      return plan;
    }
  }
  return [];
}

/**
 * Group consecutive pure-tool calls (without plan or interactive questions)
 * into collapsible blocks so long Bash/Read chains stay calm and scannable.
 * Pure step/plan updates are omitted from the inline stream because they are
 * rendered live in `PrecisionChatStepsPanel`.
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
    if (isPlanOnlyToolMessage(msg)) {
      continue;
    }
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

function formatClock(ms?: number): string {
  if (!ms) return "";
  return new Date(ms).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

// ── Component ──────────────────────────────────────────────────────────────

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
  const contentRef = useRef<HTMLDivElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const lastScrolledThreadIdRef = useRef<string | null>(null);
  const forceScrollBottomRef = useRef<boolean>(false);
  const pinnedToBottomRef = useRef<boolean>(true);
  const lastScrollHeightRef = useRef<number>(0);
  const lastClientHeightRef = useRef<number>(0);
  const isUserTouchingRef = useRef<boolean>(false);
  const lastUserScrollGestureAtRef = useRef<number>(0);
  const programmaticScrollUntilRef = useRef<number>(0);

  const [expandedToolGroups, setExpandedToolGroups] = useState<
    Record<string, boolean>
  >({});
  const [showJumpLatest, setShowJumpLatest] = useState(false);
  const [attachNotice, setAttachNotice] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!agentActivity?.busy) return;
    setNowTick(Date.now());
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [agentActivity?.busy]);

  const threadKey = activeThread?.id ?? "__new__";
  const machineId = activeThread?.machineId || "";

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    programmaticScrollUntilRef.current = Date.now() + 180;
    el.scrollTop = el.scrollHeight;
    lastScrollHeightRef.current = el.scrollHeight;
    lastClientHeightRef.current = el.clientHeight;
    setShowJumpLatest(false);
  }, []);

  const handleComposerResize = useCallback(() => {
    if (pinnedToBottomRef.current && !isUserTouchingRef.current) {
      scrollToBottom();
    }
  }, [scrollToBottom]);

  const blocks = useMemo(
    () => groupTranscriptBlocks(transcriptMessages),
    [transcriptMessages],
  );
  const latestPlanSteps = useMemo(
    () => extractLatestPlanSteps(transcriptMessages),
    [transcriptMessages],
  );
  const threadRecap = useMemo(
    () =>
      deriveThreadRecap(
        transcriptMessages,
        fallbackMessages,
        latestPlanSteps,
        isZh,
      ),
    [fallbackMessages, isZh, latestPlanSteps, transcriptMessages],
  );
  const showStepsOrRecap = latestPlanSteps.length > 0 || Boolean(threadRecap);

  // Keep pinned to bottom whenever message content grows (streaming text,
  // markdown/image decode, transcript hydration) OR viewport resizes (iOS
  // keyboard, native tabbar show/hide, orientation change), as long as the
  // user is not actively touching/dragging the list.
  useEffect(() => {
    const scrollEl = scrollRef.current;
    const contentEl = contentRef.current;
    if (!scrollEl || !contentEl || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() => {
      if (pinnedToBottomRef.current && !isUserTouchingRef.current) {
        scrollToBottom();
      } else {
        lastScrollHeightRef.current = scrollEl.scrollHeight;
        lastClientHeightRef.current = scrollEl.clientHeight;
      }
    });
    observer.observe(scrollEl);
    observer.observe(contentEl);
    return () => observer.disconnect();
  }, [scrollToBottom]);

  // On iOS WKWebView foreground resume or soft-keyboard viewport animation,
  // keep bottom pin intact once the keyboard finishes sliding in/out.
  useEffect(() => {
    const timers: number[] = [];
    const scheduleSnap = () => {
      if (!pinnedToBottomRef.current || isUserTouchingRef.current) return;
      requestAnimationFrame(() => scrollToBottom());
      timers.push(window.setTimeout(() => {
        if (pinnedToBottomRef.current && !isUserTouchingRef.current) {
          scrollToBottom();
        }
      }, 120));
      timers.push(window.setTimeout(() => {
        if (pinnedToBottomRef.current && !isUserTouchingRef.current) {
          scrollToBottom();
        }
      }, 320));
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        scheduleSnap();
      }
    };
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("offdesk:keyboard-visibility", scheduleSnap);
    vv?.addEventListener("resize", scheduleSnap);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("offdesk:keyboard-visibility", scheduleSnap);
      vv?.removeEventListener("resize", scheduleSnap);
      for (const t of timers) window.clearTimeout(t);
    };
  }, [scrollToBottom]);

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
        scrollToBottom();
      });
      return;
    }

    if (forceScrollBottomRef.current) {
      forceScrollBottomRef.current = false;
      pinnedToBottomRef.current = true;
      requestAnimationFrame(() => {
        scrollToBottom();
      });
      return;
    }

    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (
      !isUserTouchingRef.current &&
      (pinnedToBottomRef.current || distFromBottom < 160)
    ) {
      pinnedToBottomRef.current = true;
      scrollToBottom();
    }
  }, [
    activeThread?.id,
    transcriptMessages.length,
    fallbackMessages.length,
    scrollToBottom,
  ]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;

    // Never fight user scroll — only observe. Ignore programmatic snaps and
    // layout-induced scroll events where scrollHeight/clientHeight changed
    // without the user touching the list.
    if (Date.now() < programmaticScrollUntilRef.current) {
      lastScrollHeightRef.current = el.scrollHeight;
      lastClientHeightRef.current = el.clientHeight;
      return;
    }

    const dimensionsChanged =
      el.scrollHeight !== lastScrollHeightRef.current ||
      el.clientHeight !== lastClientHeightRef.current;
    lastScrollHeightRef.current = el.scrollHeight;
    lastClientHeightRef.current = el.clientHeight;

    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distFromBottom <= 80) {
      pinnedToBottomRef.current = true;
      setShowJumpLatest(false);
      return;
    }

    // Only unpin if the user genuinely interacted with the scroll container
    // recently (touch, pointer, or wheel). Synthetic WKWebView scroll events
    // after keyboard dismiss or DOM updates must NEVER unpin a pinned chat.
    const recentUserGesture =
      isUserTouchingRef.current ||
      Date.now() - lastUserScrollGestureAtRef.current < 1200;
    if (dimensionsChanged && !isUserTouchingRef.current) {
      return;
    }
    if (pinnedToBottomRef.current && !recentUserGesture) {
      return;
    }

    pinnedToBottomRef.current = false;
    setShowJumpLatest(distFromBottom > 180);
  }, []);

  const handleComposerSend = useCallback(
    (finalText: string) => {
      forceScrollBottomRef.current = true;
      pinnedToBottomRef.current = true;
      lastUserScrollGestureAtRef.current = 0;
      scrollToBottom();
      onSend(finalText);
    },
    [onSend, scrollToBottom],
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

                    {msg.questions && msg.questions.length > 0 ? (
                      <PrecisionQuestionCard
                        messageId={msg.id}
                        questions={msg.questions}
                        answeredQuestions={answeredQuestions}
                        onAnswerQuestion={handleAnswerQuestionStable}
                      />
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
            <div
              className="flex min-h-[46vh] flex-col items-center justify-center gap-4 px-4 py-10 text-center"
              data-testid="precision-chat-empty-state"
            >
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-border-outline bg-background shadow-xs">
                {activeBotName ? (
                  <span className="text-base font-semibold text-foreground">
                    {(activeBotName.trim()[0] ?? "B").toUpperCase()}
                  </span>
                ) : (
                  <ConversationAgentLogo
                    agent={resolveConversationAgent({
                      agentKind: activeThread?.agentKind,
                      title: activeThread?.title,
                    })}
                    size={22}
                  />
                )}
              </div>

              <div className="flex max-w-[360px] flex-col items-center gap-1.5">
                <h3 className="text-[15px] font-semibold tracking-tight text-foreground">
                  {activeBotName
                    ? isZh
                      ? `向 ${activeBotName} 发起对话`
                      : `Message ${activeBotName}`
                    : isZh
                      ? "开始新对话"
                      : "Start a new chat"}
                </h3>
                <div className="flex flex-wrap items-center justify-center gap-1.5">
                  <Badge variant="outline" size="sm" className="font-mono">
                    {displayRef}
                  </Badge>
                  {activeThread?.cwd ? (
                    <span className="max-w-[240px] truncate rounded-md border border-border-outline bg-background px-2 py-0.5 font-mono text-[11px] text-foreground-muted">
                      {activeThread.cwd.replace(/^\/Users\/[^/]+/, "~")}
                    </span>
                  ) : null}
                </div>
              </div>

              <div className="flex max-w-[440px] flex-wrap items-center justify-center gap-2 pt-1">
                {(activeBotName
                  ? isZh
                    ? [
                        "汇报一下当前进展",
                        "梳理接下来的待办",
                        "帮我起草一份方案",
                      ]
                    : [
                        "Give me a status update",
                        "Review open tasks",
                        "Draft a plan",
                      ]
                  : isZh
                    ? [
                        "概览当前目录结构",
                        "查看最近代码改动",
                        "帮我排查一个问题",
                      ]
                    : [
                        "Explore this workspace",
                        "Review recent git changes",
                        "Help me debug an issue",
                      ]
                ).map((prompt) => (
                  <ActionChip
                    key={prompt}
                    onClick={() => handleComposerSend(prompt)}
                    className="h-auto rounded-full px-3 py-1.5 text-xs font-normal text-foreground-secondary hover:text-foreground"
                  >
                    {prompt}
                  </ActionChip>
                ))}
              </div>
            </div>
          ),
    [
      activeBotName,
      activeThread?.agentKind,
      activeThread?.cwd,
      activeThread?.title,
      answeredQuestions,
      blocks,
      displayRef,
      expandedToolGroups,
      fallbackMessages,
      handleAnswerQuestionStable,
      handleComposerSend,
      handleProseClick,
      isLoadingTranscript,
      isZh,
    ],
  );

  return (
    <div className="@container flex h-full min-h-0 flex-row bg-surface font-sans text-foreground">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {showStepsOrRecap ? (
          <PrecisionChatStepsPanel
            steps={latestPlanSteps}
            recap={threadRecap}
            isZh={isZh}
            variant="bar"
          />
        ) : null}

        {/* Scrollable conversation stream */}
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <div
          ref={scrollRef}
          className="relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-3.5 pt-4 pb-5 sm:px-5 sm:pt-5 sm:pb-7 [overflow-anchor:none]"
          style={{ overflowAnchor: "none" }}
          onTouchStart={() => {
            isUserTouchingRef.current = true;
            lastUserScrollGestureAtRef.current = Date.now();
          }}
          onTouchMove={() => {
            lastUserScrollGestureAtRef.current = Date.now();
          }}
          onTouchEnd={() => {
            isUserTouchingRef.current = false;
            lastUserScrollGestureAtRef.current = Date.now();
          }}
          onTouchCancel={() => {
            isUserTouchingRef.current = false;
          }}
          onPointerDown={() => {
            isUserTouchingRef.current = true;
            lastUserScrollGestureAtRef.current = Date.now();
          }}
          onPointerUp={() => {
            isUserTouchingRef.current = false;
            lastUserScrollGestureAtRef.current = Date.now();
          }}
          onPointerCancel={() => {
            isUserTouchingRef.current = false;
          }}
          onWheel={() => {
            lastUserScrollGestureAtRef.current = Date.now();
          }}
          onScroll={handleScroll}
        >
          <div
            ref={contentRef}
            className="mx-auto flex w-full min-w-0 max-w-[780px] flex-col gap-4"
          >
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
                  <span
                    className={cn(
                      "h-[5px] w-[5px] rounded-full animate-[coss-thinking-pulse_1.3s_infinite_ease-in-out]",
                      agentActivity.stopping ? "bg-danger" : "bg-brand",
                    )}
                  />
                  <span
                    className={cn(
                      "h-[5px] w-[5px] rounded-full animate-[coss-thinking-pulse_1.3s_infinite_ease-in-out] [animation-delay:0.16s]",
                      agentActivity.stopping ? "bg-danger" : "bg-brand",
                    )}
                  />
                  <span
                    className={cn(
                      "h-[5px] w-[5px] rounded-full animate-[coss-thinking-pulse_1.3s_infinite_ease-in-out] [animation-delay:0.32s]",
                      agentActivity.stopping ? "bg-danger" : "bg-brand",
                    )}
                  />
                </span>
                <span>
                  {agentActivity.stopping
                    ? isZh
                      ? "正在发送停止信号…"
                      : "Stopping…"
                    : agentActivity.phase === "tooling"
                      ? isZh
                        ? `${activeBotName ? `${activeBotName} ` : ""}正在执行工具…`
                        : `${activeBotName ? `${activeBotName} is running` : "Running"} tools…`
                      : isZh
                        ? `${activeBotName ? `${activeBotName} ` : ""}正在思考…`
                        : `${activeBotName ? `${activeBotName} is thinking…` : "Thinking…"}`}
                </span>
                {!agentActivity.stopping && agentActivity.startedAtMs ? (
                  <span className="font-mono text-[11.5px] text-foreground-muted">
                    {Math.max(1, Math.floor((nowTick - agentActivity.startedAtMs) / 1000))}s
                  </span>
                ) : null}
              </div>
            ) : agentActivity?.interruptedAtMs ? (
              <div
                className="inline-flex w-fit items-center gap-2 rounded-xl border border-border-outline bg-background px-3 py-1.5 text-xs font-medium text-foreground-muted"
                data-testid="coss-agent-stopped"
              >
                <span
                  className="inline-block h-2 w-2 shrink-0 rounded-[2px] bg-foreground-muted/70"
                  aria-hidden="true"
                />
                <span>
                  {isZh ? "已发送停止信号，回复已中断" : "Stopped generating"}
                </span>
                <span className="font-mono text-[11px] text-foreground-muted/80">
                  {formatClock(agentActivity.interruptedAtMs)}
                </span>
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
              className="pointer-events-auto h-[30px] rounded-full bg-surface/95 px-3 text-xs shadow-md backdrop-blur-md transition-transform hover:-translate-y-px"
              onMouseDown={(e) => e.preventDefault()}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => {
                pinnedToBottomRef.current = true;
                scrollToBottom();
              }}
            >
              <ArrowDown size={13} strokeWidth={2} />
              <span>{isZh ? "跳至最新" : "Jump to latest"}</span>
            </Button>
          </div>
        ) : null}
      </div>

      <PrecisionChatComposer
        threadKey={threadKey}
        machineId={machineId}
        displayRef={displayRef}
        isZh={isZh}
        agentActivity={agentActivity}
        queuedPrompts={queuedPrompts}
        onSteerQueuedPrompt={onSteerQueuedPrompt}
        onRemoveQueuedPrompt={onRemoveQueuedPrompt}
        onInterrupt={onInterrupt}
        composerValue={composerValue}
        onComposerChange={onComposerChange}
        onSend={handleComposerSend}
        attachNotice={attachNotice}
        onAttachNoticeChange={setAttachNotice}
        onResize={handleComposerResize}
      />
      </div>

      {showStepsOrRecap ? (
        <PrecisionChatStepsPanel
          steps={latestPlanSteps}
          recap={threadRecap}
          isZh={isZh}
          variant="rail"
        />
      ) : null}
    </div>
  );
}
