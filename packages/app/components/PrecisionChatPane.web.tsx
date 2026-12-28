import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { EarlierMessagesStatus } from "@/lib/usePrecisionTranscripts";
import {
  AlertTriangle,
  ArrowDown,
  Bell,
  Check,
  Download,
  FileText,
  Flag,
  Image as ImageIcon,
  Layers,
  Loader2,
  Paperclip,
  RefreshCw,
  RotateCcw,
  Send,
  SquareTerminal,
  WifiOff,
  Wrench,
  Globe,
  FilePenLine,
  FileSearch,
  Sparkles,
  Table2,
  X,
} from "lucide-react";
import type {
  AgentRunInfo,
  AgentRunRequest,
  BotSleepState,
  LocalAgentTaskRecord,
} from "@offdesk/shared";
import { pathBasename } from "@/lib/assistantAttach";
import { PrecisionChatLetter, isLetter } from "./PrecisionChatLetter.web";
import { parseMessageSenderPrefix } from "@/lib/chatSenderAttribution";
import {
  createDraftDatabase,
  readFile,
  readRange as apiReadRange,
  RemoteFileError,
  upsertDraft,
  type DraftDatabase,
  type DraftInfo,
} from "@/lib/api";
import { describeFetchError } from "@/lib/fetchRemoteFile";
import { blobToBase64, downloadRemote } from "@/lib/fileManager";
import {
  inferMimeFromFilename,
  saveDownloadedFile,
  type SavedDownload,
} from "@/lib/saveDownload";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";
import {
  createOpenArtifact,
  getOpenArtifactTypeMeta,
  type OpenArtifactInfo,
  type OpenArtifactType,
} from "@/lib/openArtifactsApi";
import {
  chatArtifactKey,
  type ChatArtifactItem,
} from "@/lib/chatArtifacts";
import {
  EMPTY_UNIFIED_VIEWER_STATE,
  classifyRemoteFileKind,
  closeUnifiedViewerTab,
  makeDatabaseTabKey,
  makeDraftTabKey,
  makeFileTabKey,
  makeOpenArtifactTabKey,
  openUnifiedViewerTab,
  resolveChatFileOpenMode,
  selectUnifiedViewerTab,
  type UnifiedViewerTab,
  type UnifiedViewerTabsState,
} from "@/lib/unifiedContentTabs";
import { ORG_OVERVIEW_SCOPE_ID } from "@/lib/unifiedSpaces";
import { showNotice } from "@/lib/workspaceToast";
import type { CloudAttachmentItem } from "@/lib/cloudClient";
import { DocumentReaderModal } from "./DocumentReaderModal.web";
import { MediaLightbox, type MediaLightboxItem } from "./MediaLightbox.web";
import { OpenArtifactTypeIcon } from "./OpenArtifactTypeIcon.web";
import { TaskAttachmentPreviewDialog } from "./TaskAttachmentPreviewDialog.web";
import { UnifiedContentViewerBar } from "./UnifiedContentViewerBar.web";
import { lazyComponent } from "@/lib/lazyWithReload";
const PrecisionRemoteFilePreview = lazyComponent(() =>
  import("./PrecisionRemoteFilePreview.web").then((m) => ({
    default: m.PrecisionRemoteFilePreview,
  })),
);
const OpenArtifactStage = lazyComponent(() =>
  import("./OpenArtifactStage.web").then((m) => ({
    default: m.OpenArtifactStage,
  })),
);
const DraftArtifactStage = lazyComponent(() =>
  import("./DraftArtifactStage.web").then((m) => ({
    default: m.DraftArtifactStage,
  })),
);
const DatabaseView = lazyComponent(() =>
  import("./draftdb/DatabaseView.web").then((m) => ({
    default: m.DatabaseView,
  })),
);
import { useI18n } from "@/lib/i18n";
import { ChatFileMediaStrip } from "./ChatFileMediaStrip.web";
import {
  isCompactionSummaryMessage,
  linkifyTaskRefsInMarkdown,
  parseAgentHref,
  parseDraftHref,
  parseFileHrefMachineId,
  parseFileHrefPath,
  parseOpenArtifactHref,
  renderSafeMarkdownHtml,
  type KnownAgentRef,
  type KnownDraftRef,
  type LocalMediaRef,
} from "@/lib/precisionChatMarkdown";

import { hasStageableArtifact } from "@/lib/artifactStage";
import { useHidePhoneDock } from "@/lib/useHidePhoneDock";
import { useOdkUiStore } from "@/lib/odkUiStore";
import { useMobileBackHandler } from "@/lib/mobileBackNavigation";

export {
  isCompactionSummaryMessage,
  linkifyTaskRefsInMarkdown,
  parseFileHrefPath,
  renderSafeMarkdownHtml,
};
import {
  isExternalNavigableUrl,
  openExternalUrl,
} from "@/lib/openExternalUrl";
import { tryOpenInAppCloudLink } from "@/lib/cloudDeepLinks";
import { parseWorkItemHref, type WorkItemLink } from "@/lib/workItemLinks";
import { cn } from "@/lib/cn";
import {
  parseBotAskDeliveryMessage,
  type BackgroundWorkItem,
  type SwarmMemberInfo,
  type SwarmOverview,
  type TerminalTranscriptMessage,
  type TerminalTranscriptQuestion,
} from "@/lib/terminalTranscriptApi";
import {
  parseOffdeskSystemNotice,
  type OffdeskSystemNotice,
} from "@/lib/offdeskSystemMessages";
import type { QuestionAnswerSelection } from "@/lib/questionKeystrokes";
import type { HubChatMessage } from "@/lib/usePrecisionHubChat";
import type {
  BotAskInfo,
  FulfillBotAskSecretPayload,
} from "@/lib/botAsksApi";
import {
  ActionChip,
  Badge,
  Button,
  ComposerAsk,
  ComposerAskOption,
  ComposerAskOptions,
  IconButton,
  Input,
  Menu,
  MenuItem,
  MenuPopup,
  MenuTrigger,
  NoticeBanner,
  PaneLoading,
  Radio,
  RadioGroup,
  StatusDot,
  UnstyledAction,
  HtmlContent,
  ChatEventCard,
  ChatEventDisclosure,
  ChatEventRow,
  DetailBarAction,
  DetailPanel,
  useDetailFrame,
} from "@/components/odk-ui";
import type { SessionUsageSummary } from "@/lib/composerEngineControls";
import {
  ConversationAgentLogo,
  resolveConversationAgent,
} from "./PrecisionAgentIcon.web";
import { PrecisionMcpErrorCard } from "./PrecisionMcpErrorCard.web";
import { ConsultStatusPill } from "./ConsultStatusPill.web";
import { workingHelpers } from "./PrecisionChatHelpers.web";
import {
  PrecisionBackgroundWorkTrigger,
  SwarmBoardDrawer,
  SwarmLiveTicker,
  hasBackgroundWorkContent,
  hasSwarmTickerContent,
} from "./PrecisionSwarmLive.web";
import { BotAskCard } from "./BotAskCard.web";
import { BotImproveDialog } from "./BotImproveDialog.web";
import {
  PrecisionChatComposer,
  type ChatAgentActivity,
  type ChatQueuedPrompt,
} from "./PrecisionChatComposer.web";
import { useChatArtifacts } from "@/lib/useChatArtifacts";
import {
  detectMcpDisconnectError,
  resolveApprovalPromptPreview,
} from "@/lib/chatApprovalAndMcp";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";
import { PrecisionChatSeat, type ChatSeatState } from "./PrecisionChatSeat.web";
import { PrecisionQuestionCard } from "./PrecisionQuestionCard.web";
import { PrecisionRunAsk } from "./PrecisionRunAsk.web";
import { chatBubbleFullTime, chatBubbleTimeLabel } from "@/lib/chatTimeLabel";
import { computeToolGroupDurationMs, formatToolGroupDuration } from "@/lib/toolDurationSummary";
import { summarizeTools, toolKind } from "@/lib/toolSummary";
import { extractLatestPlanSteps } from "@/lib/planSteps";
import { chatTimeBreaks } from "@/lib/chatTimeBreaks";
import { mentionedArtifactsByMessage } from "@/lib/mentionedArtifacts";
import { plainLiveSummary } from "@/lib/imInboxModel";
import {
  ChatArtifactCards,
  ChatMessage,
  ChatSendingLine,
  ChatStoppedLine,
  ChatTimeBreak,
} from "./PrecisionChatMessageParts.web";
import "./PrecisionChatPane.css";

// ── Pure helpers (exported & unit-tested) ──────────────────────────────────

import {
  composeMessageWithAttachments,
  extractAllAttachments,
  formatAttachmentSize,
  isImageAttachmentPath,
  remoteFileBlobUrl,
  sanitizeAttachFilename,
  sentAttachmentName,
  sentAttachmentPreviewItems,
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

function compactToolPreviewArg(rawArg: string): string {
  const single = rawArg.replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim();
  if (!single) return "";
  if (single.startsWith("{") && single.endsWith("}")) {
    try {
      const parsed = JSON.parse(single) as Record<string, unknown>;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const key of [
          "toolSummary",
          "description",
          "Description",
          "CommandLine",
          "command",
          "cmd",
          "Path",
          "file_path",
          "path",
          "TargetFile",
          "Query",
          "query",
          "pattern",
          "Pattern",
        ]) {
          const val = parsed[key];
          if (typeof val === "string" && val.trim()) {
            const clean = val.replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim();
            return clean.length > 64 ? `${clean.slice(0, 64)}…` : clean;
          }
        }
      }
    } catch {
      // Fall back to plain single-line text
    }
  }
  return single.length > 64 ? `${single.slice(0, 64)}…` : single;
}

/**
 * Single-line preview of the most recent tool action in a multi-tool group
 * (`tools.length >= 2`), shown while collapsed so long runs stay legible.
 */
export function formatLatestToolPreview(
  tools: readonly TerminalTranscriptMessage[],
  isZh: boolean,
): string | null {
  if (tools.length < 2) return null;
  const latest = tools[tools.length - 1];
  if (!latest) return null;
  const name = (latest.tool_name ?? "").trim();
  const arg = compactToolPreviewArg(cleanToolDisplayText(latest.tool_name, latest.text));
  const detail = name && arg ? `${name}: ${arg}` : arg || name;
  if (!detail) return null;
  const clamped = detail.length > 76 ? `${detail.slice(0, 76)}…` : detail;
  return isZh ? `最新：${clamped}` : `Latest: ${clamped}`;
}

function isPlanOnlyToolMessage(msg: TerminalTranscriptMessage): boolean {
  return (
    msg.role === "tool" &&
    Boolean(msg.plan && msg.plan.length > 0) &&
    (!msg.questions || msg.questions.length === 0)
  );
}

/**
 * Group consecutive pure-tool calls (without plan or interactive questions)
 * into collapsible blocks so long Bash/Read chains stay calm and scannable.
 * Pure step/plan updates are omitted from the inline stream because they are
 * listed in the chat's 摘要 tab.
 */
export function groupTranscriptBlocks(
  messages: readonly TerminalTranscriptMessage[],
): ChatStreamBlock[] {
  const blocks: ChatStreamBlock[] = [];
  let pendingTools: TerminalTranscriptMessage[] = [];

  const flushTools = () => {
    if (pendingTools.length === 0) return;
    blocks.push({
      kind: "tool-group",
      id: `tg-${pendingTools[0].id}`,
      tools: pendingTools,
    });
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

/**
 * A transcript question card is settled once anything but the user's own
 * optimistic reply follows it: the agent moved on.
 */
export function isQuestionBlockResolved(
  blocks: readonly ChatStreamBlock[],
  index: number,
): boolean {
  return blocks.slice(index + 1).some((later) => {
    if (later.kind === "tool-group") return true;
    if (later.message.role !== "user") return true;
    return !later.message.id.startsWith("optimistic-send-");
  });
}

/**
 * Whether the transcript already shows an unsettled `AskUserQuestion` card.
 * The hub detects the same prompt on the terminal; its bottom card is then a
 * duplicate, kept only as a fallback when the transcript has no card (OFF-181).
 */
export function hasOpenTranscriptQuestion(
  blocks: readonly ChatStreamBlock[],
): boolean {
  return openTranscriptQuestion(blocks) !== null;
}

/** The transcript's message with that card. */
export function openTranscriptQuestion(
  blocks: readonly ChatStreamBlock[],
): TerminalTranscriptMessage | null {
  for (let i = blocks.length - 1; i >= 0; i--) {
    const block = blocks[i];
    if (
      block.kind === "message" &&
      block.message.role === "tool" &&
      (block.message.questions?.length ?? 0) > 0
    ) {
      return isQuestionBlockResolved(blocks, i) ? null : block.message;
    }
  }
  return null;
}

/**
 * The hub's request to show in the bottom card: one that is still open and
 * that the transcript isn't already showing. A question the transcript has a
 * card for is left to that card, which carries the option descriptions and
 * multi-question asks (OFF-181); approvals and other requests always show.
 */
export function bottomWaitingRequest(
  request: AgentRunRequest | null | undefined,
  blocks: readonly ChatStreamBlock[],
): AgentRunRequest | null {
  if (!request || request.answer_sent_at_ms) return null;
  if (request.kind === "question" && hasOpenTranscriptQuestion(blocks)) {
    return null;
  }
  return request;
}

export const INITIAL_VISIBLE_TURNS = 40;
export const VISIBLE_TURNS_STEP = 60;
const AUTO_LOAD_EARLIER_SCROLL_TOP_PX = 120;

export interface VisibleMessageWindow {
  startIndex: number;
  visibleCount: number;
  hiddenCount: number;
}

/**
 * Compute the trailing visible window slice for progressive message rendering.
 * Always keeps the latest `visibleLimit` turns mounted while deferring older
 * turns until the user scrolls near the top or clicks "Show earlier messages".
 * `keepFromIndex` (the first mounted turn while the user reads older messages)
 * keeps turns arriving at the end from unmounting the ones being read.
 */
export function computeVisibleMessageWindow(
  totalCount: number,
  visibleLimit: number,
  keepFromIndex = -1,
): VisibleMessageWindow {
  const safeTotal = Math.max(0, Math.floor(totalCount));
  const safeLimit = Math.max(0, Math.floor(visibleLimit));
  if (safeTotal === 0 || safeLimit >= safeTotal) {
    return {
      startIndex: 0,
      visibleCount: safeTotal,
      hiddenCount: 0,
    };
  }
  const tailStart = safeTotal - safeLimit;
  const startIndex =
    keepFromIndex >= 0 ? Math.min(keepFromIndex, tailStart) : tailStart;
  return {
    startIndex,
    visibleCount: safeTotal - startIndex,
    hiddenCount: startIndex,
  };
}

/** A block's first message: a tool group's own id changes when earlier tools join it. */
function blockFirstMessageId(block: ChatStreamBlock): string {
  return block.kind === "tool-group" ? block.tools[0].id : block.message.id;
}

function blockHasMessage(block: ChatStreamBlock, id: string): boolean {
  return block.kind === "tool-group"
    ? block.tools.some((tool) => tool.id === id)
    : block.message.id === id;
}

interface ChatScrollAnchorProps {
  scrollRef: React.RefObject<HTMLDivElement | null>;
  /** The mounted turns: the position is kept whenever this changes. */
  rows: unknown;
  /** Someone sits on the composer, which takes room from the messages. */
  seated: boolean;
  /** What is asked at the composer; it goes among the messages once settled. */
  askedId: string | null;
  children: React.ReactNode;
}

/** Closer to the end than this, the latest message is what is being read. */
const NEAR_LATEST_PX = 240;

function earlierButtonLabel(
  hiddenCount: number,
  status: EarlierMessagesStatus,
  isZh: boolean,
): string {
  if (hiddenCount > 0) {
    return isZh ? `显示更早的 ${hiddenCount} 条消息` : `Show ${hiddenCount} earlier messages`;
  }
  if (status === "loading") return isZh ? "正在加载…" : "Loading…";
  if (status === "failed") {
    return isZh ? "加载失败，点击重试" : "Couldn't load. Try again";
  }
  return isZh ? "加载更早的消息" : "Load earlier messages";
}

type ChatScrollSnapshot = {
  /** Null when no row changed. */
  rows: { el: Element; top: number }[] | null;
  height: number;
  nearLatest: boolean;
} | null;

/**
 * Keeps the turn being read where it is when turns above it mount or unmount
 * (earlier pages, history arriving after the first paint, the window moving), and
 * the latest message in view when the composer takes more room for a seat or a question.
 * A class because only getSnapshotBeforeUpdate can measure right before the DOM
 * changes. This is the one place that corrects the position: the scroller has
 * `overflow-anchor: none` and WebKit has no scroll anchoring, so rows must have
 * their real height from the start (no `content-visibility`, OFF-223).
 */
class ChatScrollAnchor extends React.Component<ChatScrollAnchorProps> {
  private listRef = React.createRef<HTMLDivElement>();

  getSnapshotBeforeUpdate(prev: ChatScrollAnchorProps): ChatScrollSnapshot {
    const scroller = this.props.scrollRef.current;
    const list = this.listRef.current;
    const { rows, seated, askedId } = this.props;
    if (!scroller || !list) return null;
    if (prev.rows === rows && prev.seated === seated && prev.askedId === askedId) return null;
    const height = scroller.clientHeight;
    const nearLatest = scroller.scrollHeight - scroller.scrollTop - height <= NEAR_LATEST_PX;
    if (prev.rows === rows) return { rows: null, height, nearLatest };
    const viewTop = scroller.getBoundingClientRect().top;
    const inView: { el: Element; top: number }[] = [];
    for (const el of Array.from(list.children)) {
      const rect = el.getBoundingClientRect();
      // Later rows are the fallback for a first row that React replaces
      if (rect.bottom > viewTop) inView.push({ el, top: rect.top });
    }
    return { rows: inView, height, nearLatest };
  }

  componentDidUpdate(
    prev: ChatScrollAnchorProps,
    _prevState: unknown,
    snapshot: ChatScrollSnapshot,
  ) {
    const scroller = this.props.scrollRef.current;
    if (!scroller || !snapshot) return;
    // Settled: the question they just had in front of them is back above the reply
    if (snapshot.nearLatest && prev.askedId && prev.askedId !== this.props.askedId) {
      scroller.scrollTop = scroller.scrollHeight;
      return;
    }
    const anchor = snapshot.rows?.find(({ el }) => el.isConnected);
    const moved = anchor ? anchor.el.getBoundingClientRect().top - anchor.top : 0;
    if (Math.abs(moved) >= 1) scroller.scrollTop += moved;
    const taken = snapshot.height - scroller.clientHeight;
    if (snapshot.nearLatest && taken > 0) scroller.scrollTop += taken;
  }

  render() {
    return (
      <div ref={this.listRef} className="flex w-full min-w-0 flex-col gap-5">
        {this.props.children}
      </div>
    );
  }
}

const MarkdownBubble = React.memo(function MarkdownBubble({
  text,
  knownDrafts,
  knownAgents,
  onClick,
  className,
}: {
  text: string;
  knownDrafts?: readonly KnownDraftRef[];
  knownAgents?: readonly KnownAgentRef[];
  onClick: (e: React.MouseEvent<HTMLDivElement>) => void;
  className?: string;
}) {
  // Files a message names render as inline links (`odk-file-link`) that open
  // in the file panel; no thumbnails under the text (OFF-195).
  const html = useMemo(
    () =>
      renderSafeMarkdownHtml(text, {
        linkifyFilePaths: true,
        knownDrafts,
        knownAgents,
      }),
    [knownAgents, knownDrafts, text],
  );
  return (
    <HtmlContent
      className={cn("coss-chat-prose", className)}
      onClick={onClick}
      html={html}
    />
  );
});

interface ToolGroupRowProps {
  id: string;
  tools: readonly TerminalTranscriptMessage[];
  nextAssistantAtMs?: number;
  /** Show single-line latest-action preview while collapsed (in-progress trailing tool group). */
  showLatestPreview?: boolean;
  open: boolean;
  isZh: boolean;
  onToggle: (id: string) => void;
}

function areToolGroupRowPropsEqual(
  prev: ToolGroupRowProps,
  next: ToolGroupRowProps,
): boolean {
  if (
    prev.id !== next.id ||
    prev.open !== next.open ||
    prev.isZh !== next.isZh ||
    prev.nextAssistantAtMs !== next.nextAssistantAtMs ||
    prev.showLatestPreview !== next.showLatestPreview ||
    prev.onToggle !== next.onToggle ||
    prev.tools.length !== next.tools.length
  ) {
    return false;
  }
  for (let i = 0; i < prev.tools.length; i++) {
    const a = prev.tools[i];
    const b = next.tools[i];
    if (
      a !== b &&
      (a.id !== b.id ||
        a.tool_name !== b.tool_name ||
        a.text !== b.text ||
        a.at_ms !== b.at_ms)
    ) {
      return false;
    }
  }
  return true;
}

const ToolGroupRow = React.memo(function ToolGroupRow({
  id,
  tools,
  nextAssistantAtMs,
  showLatestPreview = false,
  open,
  isZh,
  onToggle,
}: ToolGroupRowProps) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const summary = useMemo(() => summarizeTools(tools, isZh), [tools, isZh]);
  const latestPreview = useMemo(
    () => (showLatestPreview ? formatLatestToolPreview(tools, isZh) : null),
    [showLatestPreview, tools, isZh],
  );
  // A short run says enough without its duration
  const durationMs = useMemo(
    () => computeToolGroupDurationMs(tools, nextAssistantAtMs),
    [tools, nextAssistantAtMs],
  );
  const duration =
    durationMs !== null && durationMs >= 60_000 ? formatToolGroupDuration(durationMs, isZh) : null;
  const handleToggle = useCallback(() => onToggle(id), [id, onToggle]);
  const only = tools.length === 1 ? tools[0] : null;
  const hasMultiple = tools.length > 1;
  const onlyText = only ? cleanToolDisplayText(only.tool_name, only.text) : "";
  const labelText = duration ? `${summary} · ${duration}` : summary;

  // Auto-scroll the inner tool list to the latest (bottom) item when opened,
  // without ever touching the outer chat scroll container.
  useEffect(() => {
    if (!open || !hasMultiple) return;
    const el = listRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [open, hasMultiple]);

  const kinds = new Set(tools.map((tool) => toolKind(tool.tool_name)));
  const Icon = kinds.has("command")
    ? SquareTerminal
    : kinds.has("edit")
      ? FilePenLine
      : kinds.has("read")
        ? FileSearch
        : kinds.has("web")
          ? Globe
          : Wrench;
  return (
    <ChatEventDisclosure
      data-testid="precision-tool-line"
      open={open}
      onToggle={handleToggle}
      icon={<Icon size={15} strokeWidth={1.7} />}
      label={labelText}
      detail={
        !open && latestPreview ? (
          <span data-testid="precision-tool-latest-preview">{latestPreview}</span>
        ) : undefined
      }
      title={!open && latestPreview ? `${labelText} · ${latestPreview}` : undefined}
    >
      {only ? (
        <div className="max-h-[280px] overflow-y-auto whitespace-pre-wrap break-words px-3 py-2 font-mono text-xs leading-[1.6] text-foreground-secondary [overflow-wrap:anywhere]">
          {only.tool_name ? (
            <span className="font-semibold text-foreground">{only.tool_name} </span>
          ) : null}
          {onlyText}
        </div>
      ) : (
        <div ref={listRef} className="flex max-h-[320px] flex-col overflow-y-auto">
          {tools.map((toolMsg) => {
            const arg = cleanToolDisplayText(toolMsg.tool_name, toolMsg.text);
            return (
              <ChatEventRow
                key={toolMsg.id}
                mono
                className="shrink-0 border-b border-border-outline last:border-b-0"
                label={toolMsg.tool_name || undefined}
                detail={arg}
                detailTitle={arg}
              />
            );
          })}
        </div>
      )}
    </ChatEventDisclosure>
  );
}, areToolGroupRowPropsEqual);

interface TranscriptMessageRowProps {
  msg: TerminalTranscriptMessage;
  /** Outputs this message names, shown as cards under it. */
  artifacts?: readonly ChatArtifactItem[];
  onOpenArtifact: (item: ChatArtifactItem) => void;
  isZh: boolean;
  machineId: string;
  activeThreadCwd?: string;
  knownDraftRefs: readonly KnownDraftRef[];
  knownAgentRefs: readonly KnownAgentRef[];
  onProseClick: (e: React.MouseEvent<HTMLDivElement>) => void;
  compactionOpen: boolean;
  onToggleCompaction: (id: string) => void;
  hasRecallHandler: boolean;
  recallDisabled: boolean;
  isRecalling: boolean;
  onRecallMessage: (msg: TerminalTranscriptMessage) => void;
  onOpenSentPreview: (paths: string[], index: number) => void;
  onOpenMedia: (item: LocalMediaRef, gallery: readonly LocalMediaRef[]) => void;
  answeredQuestions?: Record<string, string>;
  answeredAt?: number;
  deliveryError?: string | null;
  questionResolved: boolean;
  onSubmitQuestions: (
    messageId: string,
    questions: readonly TerminalTranscriptQuestion[],
    answers: QuestionAnswerSelection[],
  ) => Promise<void> | void;
  hasNudgeQuestionConfirm: boolean;
  onNudgeQuestionConfirm: () => Promise<void> | void;
  canImproveMessage: boolean;
  onImproveMessage: (messageId: string, messageText: string) => void;
}

/** The list is rebuilt on every poll: what matters is whether its cards look the same. */
function sameArtifacts(
  a: readonly ChatArtifactItem[] = [],
  b: readonly ChatArtifactItem[] = [],
): boolean {
  return (
    a.length === b.length &&
    a.every((item, i) => {
      const other = b[i];
      return (
        item.kind === other.kind &&
        item.id === other.id &&
        item.title === other.title &&
        item.updatedAt === other.updatedAt
      );
    })
  );
}

function areTranscriptMessageRowPropsEqual(
  prev: TranscriptMessageRowProps,
  next: TranscriptMessageRowProps,
): boolean {
  if (
    prev.isZh !== next.isZh ||
    !sameArtifacts(prev.artifacts, next.artifacts) ||
    prev.onOpenArtifact !== next.onOpenArtifact ||
    prev.machineId !== next.machineId ||
    prev.activeThreadCwd !== next.activeThreadCwd ||
    prev.knownDraftRefs !== next.knownDraftRefs ||
    prev.knownAgentRefs !== next.knownAgentRefs ||
    prev.onProseClick !== next.onProseClick ||
    prev.compactionOpen !== next.compactionOpen ||
    prev.onToggleCompaction !== next.onToggleCompaction ||
    prev.hasRecallHandler !== next.hasRecallHandler ||
    prev.recallDisabled !== next.recallDisabled ||
    prev.isRecalling !== next.isRecalling ||
    prev.onRecallMessage !== next.onRecallMessage ||
    prev.onOpenSentPreview !== next.onOpenSentPreview ||
    prev.onOpenMedia !== next.onOpenMedia ||
    prev.answeredQuestions !== next.answeredQuestions ||
    prev.answeredAt !== next.answeredAt ||
    prev.deliveryError !== next.deliveryError ||
    prev.questionResolved !== next.questionResolved ||
    prev.onSubmitQuestions !== next.onSubmitQuestions ||
    prev.hasNudgeQuestionConfirm !== next.hasNudgeQuestionConfirm ||
    prev.onNudgeQuestionConfirm !== next.onNudgeQuestionConfirm ||
    prev.canImproveMessage !== next.canImproveMessage ||
    prev.onImproveMessage !== next.onImproveMessage
  ) {
    return false;
  }
  if (prev.msg === next.msg) return true;
  return (
    prev.msg.id === next.msg.id &&
    prev.msg.role === next.msg.role &&
    prev.msg.text === next.msg.text &&
    prev.msg.at_ms === next.msg.at_ms &&
    prev.msg.tool_name === next.msg.tool_name &&
    prev.msg.questions === next.msg.questions
  );
}

function formatBatchItemSummary(
  item: { text: string; notice: OffdeskSystemNotice | null },
  isZh: boolean,
): { badge?: string; ref?: string; text: string } {
  const n = item.notice;
  if (!n) return { text: item.text };
  switch (n.kind) {
    case "question":
      return {
        badge: isZh ? `${n.from} 提问` : `From ${n.from}`,
        ref: n.messageId ? `#${n.messageId}` : undefined,
        text: n.body,
      };
    case "handoff":
      return {
        badge: isZh ? `${n.from} 移交` : `Handoff ${n.from}`,
        ref: n.itemRef,
        text: n.doneMeans
          ? `${n.title} (${isZh ? "验收" : "Done"}: ${n.doneMeans})`
          : n.title,
      };
    case "reply":
      return {
        badge: isZh ? `${n.from} 回复` : `Reply ${n.from}`,
        text: n.body,
      };
    case "remind":
      return {
        badge: isZh ? `提醒 · ${n.title}` : `Reminder · ${n.title}`,
        text: n.body,
      };
    case "mail":
      return { badge: n.from, text: n.body };
    case "notice":
      return {
        badge: n.from ? `${n.from} · ${n.title}` : n.title,
        ref: n.itemRef,
        text: n.body,
      };
    case "dossier":
      return {
        badge: isZh ? "档案同步" : "Dossier",
        ref: n.version !== null ? `v${n.version}` : undefined,
        text: n.botName,
      };
    case "batch":
      return { text: item.text };
  }
}

const OffdeskSystemNoticeCard = React.memo(function OffdeskSystemNoticeCard({
  notice,
  isZh,
  timeStr,
  timeTitle,
  knownDraftRefs,
  knownAgentRefs,
  onProseClick,
}: {
  notice: OffdeskSystemNotice;
  isZh: boolean;
  timeStr?: string;
  timeTitle?: string;
  knownDraftRefs: readonly KnownDraftRef[];
  knownAgentRefs: readonly KnownAgentRef[];
  onProseClick: (e: React.MouseEvent<HTMLDivElement>) => void;
}) {
  if (isLetter(notice)) {
    return (
      <PrecisionChatLetter
        letter={notice}
        isZh={isZh}
        time={timeStr}
        timeTitle={timeTitle}
        renderText={(text) => (
          <MarkdownBubble
            text={text}
            knownDrafts={knownDraftRefs}
            knownAgents={knownAgentRefs}
            onClick={onProseClick}
            className="!w-auto !leading-[1.55]"
          />
        )}
      />
    );
  }
  if (notice.kind === "dossier") {
    return (
      <div
        className="flex w-full justify-center py-0.5"
        data-testid="precision-offdesk-system-card"
        data-notice-kind="dossier"
      >
        <ChatEventCard className="max-w-[min(92%,560px)] rounded-full bg-surface/65">
          <div className="flex flex-wrap items-center justify-center gap-1.5 px-3 py-1 text-xs text-foreground-muted">
            <Sparkles size={12} strokeWidth={1.8} className="shrink-0 text-brand" />
            <span className="font-medium text-foreground-secondary">
              {isZh ? "档案已同步" : "Dossier synced"}
            </span>
            <span className="truncate text-foreground-muted">
              「{notice.botName}」
            </span>
            {notice.version !== null ? (
              <Badge variant="mono" size="sm">
                v{notice.version}
              </Badge>
            ) : null}
            {timeStr ? (
              <span
                className="ml-0.5 font-mono text-[10.5px] tabular-nums text-foreground-muted"
                title={timeTitle}
              >
                {timeStr}
              </span>
            ) : null}
          </div>
        </ChatEventCard>
      </div>
    );
  }

  let icon: React.ReactNode;
  let badgeVariant: "brand" | "neutral" | "secondary" | "warning" | "info" | "success" =
    "neutral";
  let headerLabel = "";
  let headerRef: string | undefined;

  switch (notice.kind) {
    case "remind":
      icon = <Bell size={12} strokeWidth={1.8} className="shrink-0 text-foreground-secondary" />;
      badgeVariant = "secondary";
      headerLabel = isZh
        ? `定时提醒 · ${notice.title}`
        : `Reminder · ${notice.title}`;
      break;
    case "batch":
      icon = <Layers size={12} strokeWidth={1.8} className="shrink-0 text-brand" />;
      badgeVariant = "brand";
      headerLabel = isZh
        ? `收到 ${notice.count} 条合并通知`
        : `${notice.count} coalesced notices`;
      break;
    case "notice":
      icon = <Bell size={12} strokeWidth={1.8} className="shrink-0 text-foreground-secondary" />;
      badgeVariant = "neutral";
      headerLabel = notice.title;
      headerRef = notice.itemRef;
      break;
  }

  return (
    <div
      className="flex w-full justify-center py-0.5"
      data-testid="precision-offdesk-system-card"
      data-notice-kind={notice.kind}
    >
      <ChatEventCard className="w-full max-w-[min(92%,560px)] bg-surface/40">
        <div className="flex items-center justify-between gap-2 border-b border-border-outline/70 bg-surface/70 px-3 py-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            {icon}
            <Badge variant={badgeVariant} size="sm" className="max-w-full truncate">
              {headerLabel}
            </Badge>
            {headerRef ? (
              <Badge variant="mono" size="sm" className="shrink-0">
                {headerRef}
              </Badge>
            ) : null}
          </div>
          {timeStr ? (
            <span
              className="shrink-0 font-mono text-[10.5px] tabular-nums text-foreground-muted"
              title={timeTitle}
            >
              {timeStr}
            </span>
          ) : null}
        </div>

        <div className="px-3 py-2 text-[13px] leading-[1.55] text-foreground">
          {notice.kind === "batch" ? (
            <div className="flex flex-col divide-y divide-border-outline/60">
              {notice.items.map((item, idx) => {
                const summary = formatBatchItemSummary(item, isZh);
                return (
                  <div
                    key={`${idx}-${item.text.slice(0, 24)}`}
                    className="flex items-start gap-2 py-1.5 first:pt-0 last:pb-0"
                  >
                    <span className="mt-0.5 shrink-0 font-mono text-[11px] text-foreground-muted">
                      {idx + 1}.
                    </span>
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      {summary.badge || summary.ref ? (
                        <div className="flex flex-wrap items-center gap-1">
                          {summary.badge ? (
                            <Badge variant="neutral" size="sm">
                              {summary.badge}
                            </Badge>
                          ) : null}
                          {summary.ref ? (
                            <Badge variant="mono" size="sm">
                              {summary.ref}
                            </Badge>
                          ) : null}
                        </div>
                      ) : null}
                      <span className="break-words text-[12.5px] leading-[1.5] text-foreground">
                        {summary.text}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <MarkdownBubble
              text={notice.body}
              knownDrafts={knownDraftRefs}
              knownAgents={knownAgentRefs}
              onClick={onProseClick}
              className="!w-auto !text-[13px] !leading-[1.55]"
            />
          )}
        </div>
      </ChatEventCard>
    </div>
  );
});

const TranscriptMessageRow = React.memo(function TranscriptMessageRow({
  msg,
  artifacts,
  onOpenArtifact,
  isZh,
  machineId,
  activeThreadCwd,
  knownDraftRefs,
  knownAgentRefs,
  onProseClick,
  compactionOpen,
  onToggleCompaction,
  hasRecallHandler,
  recallDisabled,
  isRecalling,
  onRecallMessage,
  onOpenSentPreview,
  onOpenMedia,
  answeredQuestions,
  answeredAt,
  deliveryError,
  questionResolved,
  onSubmitQuestions,
  hasNudgeQuestionConfirm,
  onNudgeQuestionConfirm,
  canImproveMessage,
  onImproveMessage,
}: TranscriptMessageRowProps) {
  const timeStr = chatBubbleTimeLabel(msg.at_ms, isZh);
  const timeTitle = chatBubbleFullTime(msg.at_ms, isZh);

  if (msg.role === "user") {
    if (isCompactionSummaryMessage(msg.text)) {
      return (
        <div>
          <ChatEventDisclosure
            data-testid="precision-compaction-card"
            open={compactionOpen}
            onToggle={() => onToggleCompaction(msg.id)}
            icon={<Layers size={15} strokeWidth={1.7} />}
            title={timeTitle}
            label={isZh ? "上下文已压缩，接着之前的对话" : "Context compacted, continued from before"}
          >
            <div className="max-h-[280px] overflow-y-auto whitespace-pre-wrap break-words px-3 py-2.5 text-[12.5px] leading-[1.55] text-foreground-muted">
              {msg.text}
            </div>
          </ChatEventDisclosure>
        </div>
      );
    }

    const { text: rawCleanText, paths } = extractAllAttachments(msg.text);
    const { sender: senderName, body: cleanText } =
      parseMessageSenderPrefix(rawCleanText);
    const userImageMedia = machineId
      ? paths
          .filter((p) => isImageAttachmentPath(p))
          .map((path) => ({
            kind: "image" as const,
            path,
            machineId,
          }))
      : [];
    const chipPaths = machineId
      ? paths.filter((p) => !isImageAttachmentPath(p))
      : paths;
    const parsedAskDelivery = cleanText
      ? parseBotAskDeliveryMessage(cleanText)
      : null;
    const parsedSystemNotice =
      !parsedAskDelivery && paths.length === 0 && cleanText
        ? parseOffdeskSystemNotice(cleanText)
        : null;
    if (parsedSystemNotice) {
      return (
        <OffdeskSystemNoticeCard
          notice={parsedSystemNotice}
          isZh={isZh}
          timeStr={timeStr || undefined}
          timeTitle={timeTitle}
          knownDraftRefs={knownDraftRefs}
          knownAgentRefs={knownAgentRefs}
          onProseClick={onProseClick}
        />
      );
    }
    const canRecall =
      hasRecallHandler &&
      !msg.id.startsWith("optimistic-") &&
      !parsedAskDelivery &&
      !parsedSystemNotice &&
      Boolean(cleanText || paths.length > 0);

    return (
      <ChatMessage
        align="end"
        time={timeStr || undefined}
        timeTitle={timeTitle}
        pinned={isRecalling}
        actions={
          canRecall ? (
            <Button
              variant="ghost"
              size="xs"
              data-testid="precision-recall-message"
              disabled={recallDisabled}
              className="h-5 gap-1 px-1.5 text-[11.5px] font-normal text-foreground-muted pointer-coarse:h-9 pointer-coarse:px-2.5 pointer-coarse:text-xs"
              title={
                isZh
                  ? "撤回这条消息和之后的对话，文字放回输入框"
                  : "Rewind to this message and place its text back in the composer"
              }
              onClick={() => onRecallMessage(msg)}
            >
              <RotateCcw size={11} strokeWidth={1.8} />
              {isRecalling
                ? isZh
                  ? "撤回中…"
                  : "Rewinding…"
                : isZh
                  ? "撤回"
                  : "Rewind"}
            </Button>
          ) : null
        }
      >
        {senderName ? (
          <div
            className="flex items-center gap-1.5 px-1 text-[11px] font-medium text-foreground-muted"
            data-testid="precision-user-sender-badge"
          >
            <span className="inline-flex size-4 items-center justify-center rounded-full bg-brand/15 text-[9.5px] font-semibold text-brand">
              {senderName.slice(0, 1).toUpperCase()}
            </span>
            <span>{senderName}</span>
          </div>
        ) : null}
        {userImageMedia.length > 0 ? (
          <div className="mb-1 flex max-w-[min(82%,600px)] justify-end">
            <ChatFileMediaStrip
              items={userImageMedia}
              machineId={machineId}
              cwd={activeThreadCwd}
              isZh={isZh}
              align="end"
              onOpenMedia={onOpenMedia}
            />
          </div>
        ) : null}
        {chipPaths.length > 0 ? (
          <div className="mb-1 flex flex-wrap justify-end gap-1.5">
            {chipPaths.map((p) => {
              const index = paths.indexOf(p);
              return (
                <UnstyledAction
                  key={p}
                  className="inline-flex h-[26px] max-w-[240px] items-center gap-1.5 rounded-lg border border-border-outline bg-surface px-[9px] text-xs font-medium text-foreground-secondary hover:bg-surface-hover hover:text-foreground"
                  title={p}
                  aria-label={
                    isZh
                      ? `查看附件 ${sentAttachmentName(p)}`
                      : `View attachment ${sentAttachmentName(p)}`
                  }
                  data-testid="precision-sent-attachment"
                  onClick={() => onOpenSentPreview(paths, index)}
                >
                  {isImageAttachmentPath(p) ? (
                    <ImageIcon size={12} strokeWidth={1.8} />
                  ) : (
                    <Paperclip size={12} strokeWidth={1.8} />
                  )}
                  <span className="truncate">{sentAttachmentName(p)}</span>
                </UnstyledAction>
              );
            })}
          </div>
        ) : null}
        {parsedAskDelivery ? (
          <div
            className="flex max-w-[min(82%,600px)] flex-col gap-1.5 rounded-[16px_16px_5px_16px] bg-surface-hover px-3.5 py-2.5 text-[length:var(--odk-text-body)] leading-[1.55] text-foreground"
            data-testid="precision-bot-ask-reply-bubble"
          >
            <div className="border-l-2 border-brand/50 pl-2 text-xs text-foreground-muted">
              {parsedAskDelivery.kind === "skipped"
                ? isZh
                  ? `已跳过：${parsedAskDelivery.question}`
                  : `Skipped: ${parsedAskDelivery.question}`
                : isZh
                  ? `已答复：${parsedAskDelivery.question}`
                  : `Replied: ${parsedAskDelivery.question}`}
            </div>
            {parsedAskDelivery.answer ? (
              <MarkdownBubble
                text={parsedAskDelivery.answer}
                knownDrafts={knownDraftRefs}
                knownAgents={knownAgentRefs}
                onClick={onProseClick}
                className="!w-auto !leading-[1.55]"
              />
            ) : null}
          </div>
        ) : cleanText ? (
          <div className="max-w-[min(82%,600px)] rounded-[16px_16px_5px_16px] bg-surface-hover px-3.5 py-2.5 text-[length:var(--odk-text-body)] leading-[1.55] text-foreground">
            <MarkdownBubble
              text={cleanText}
              knownDrafts={knownDraftRefs}
              knownAgents={knownAgentRefs}
              onClick={onProseClick}
              className="!w-auto !leading-[1.55]"
            />
          </div>
        ) : null}
      </ChatMessage>
    );
  }

  if (msg.role === "tool") {
    return (
      <div className="flex flex-col gap-2">
        {msg.questions && msg.questions.length > 0 ? (
          <PrecisionQuestionCard
            messageId={msg.id}
            questions={msg.questions}
            answeredQuestions={answeredQuestions ?? {}}
            answeredAt={answeredAt}
            deliveryError={deliveryError ?? null}
            resolved={questionResolved}
            onSubmitQuestions={onSubmitQuestions}
            onNudgeConfirm={
              hasNudgeQuestionConfirm ? onNudgeQuestionConfirm : undefined
            }
          />
        ) : null}
      </div>
    );
  }

  // Agent Markdown prose
  const showImprove = canImproveMessage && Boolean(msg.text.trim());
  return (
    <ChatMessage
      align="start"
      time={timeStr || undefined}
      timeTitle={timeTitle}
      actions={
        showImprove ? (
          <Button
            variant="ghost"
            size="xs"
            data-testid="chat-msg-improve-btn"
            aria-label={isZh ? "这里需要改进" : "Needs improvement"}
            title={isZh ? "这里需要改进" : "Needs improvement"}
            className="h-5 gap-1 px-1.5 text-[11.5px] font-normal text-foreground-muted hover:text-foreground pointer-coarse:h-9 pointer-coarse:px-2.5 pointer-coarse:text-xs"
            onClick={() => onImproveMessage(msg.id, msg.text)}
          >
            <Flag size={11} strokeWidth={1.8} />
            <span>{isZh ? "需要改进" : "Improve"}</span>
          </Button>
        ) : null
      }
    >
      <MarkdownBubble
        text={msg.text}
        knownDrafts={knownDraftRefs}
        knownAgents={knownAgentRefs}
        onClick={onProseClick}
      />
      {artifacts && artifacts.length > 0 ? (
        <ChatArtifactCards items={artifacts} onOpen={onOpenArtifact} isZh={isZh} />
      ) : null}
    </ChatMessage>
  );
}, areTranscriptMessageRowPropsEqual);

interface FallbackMessageRowProps {
  msg: HubChatMessage;
  isZh: boolean;
  knownDraftRefs: readonly KnownDraftRef[];
  knownAgentRefs: readonly KnownAgentRef[];
  onProseClick: (e: React.MouseEvent<HTMLDivElement>) => void;
  canImproveMessage: boolean;
  onImproveMessage: (messageId: string, messageText: string) => void;
}

function areFallbackMessageRowPropsEqual(
  prev: FallbackMessageRowProps,
  next: FallbackMessageRowProps,
): boolean {
  if (
    prev.isZh !== next.isZh ||
    prev.knownDraftRefs !== next.knownDraftRefs ||
    prev.knownAgentRefs !== next.knownAgentRefs ||
    prev.onProseClick !== next.onProseClick ||
    prev.canImproveMessage !== next.canImproveMessage ||
    prev.onImproveMessage !== next.onImproveMessage
  ) {
    return false;
  }
  if (prev.msg === next.msg) return true;
  return (
    prev.msg.id === next.msg.id &&
    prev.msg.role === next.msg.role &&
    prev.msg.text === next.msg.text &&
    prev.msg.timestamp === next.msg.timestamp
  );
}

const FallbackMessageRow = React.memo(function FallbackMessageRow({
  msg,
  isZh,
  knownDraftRefs,
  knownAgentRefs,
  onProseClick,
  canImproveMessage,
  onImproveMessage,
}: FallbackMessageRowProps) {
  const rawTimestamp = msg.timestamp?.trim() || "";
  const parsedFallbackMs =
    rawTimestamp && rawTimestamp.includes("T") ? Date.parse(rawTimestamp) : NaN;
  const fallbackTimeStr = Number.isFinite(parsedFallbackMs)
    ? chatBubbleTimeLabel(parsedFallbackMs, isZh)
    : rawTimestamp || undefined;
  const fallbackTimeTitle = Number.isFinite(parsedFallbackMs)
    ? chatBubbleFullTime(parsedFallbackMs, isZh)
    : undefined;

  if (msg.role === "user") {
    const { sender: senderName, body: cleanBody } = parseMessageSenderPrefix(
      msg.text,
    );
    const parsedSystemNotice = cleanBody
      ? parseOffdeskSystemNotice(cleanBody)
      : null;
    if (parsedSystemNotice) {
      return (
        <OffdeskSystemNoticeCard
          notice={parsedSystemNotice}
          isZh={isZh}
          timeStr={fallbackTimeStr}
          timeTitle={fallbackTimeTitle}
          knownDraftRefs={knownDraftRefs}
          knownAgentRefs={knownAgentRefs}
          onProseClick={onProseClick}
        />
      );
    }
    return (
      <ChatMessage align="end" time={fallbackTimeStr} timeTitle={fallbackTimeTitle}>
        {senderName ? (
          <div
            className="flex items-center gap-1.5 px-1 text-[11px] font-medium text-foreground-muted"
            data-testid="precision-user-sender-badge"
          >
            <span className="inline-flex size-4 items-center justify-center rounded-full bg-brand/15 text-[9.5px] font-semibold text-brand">
              {senderName.slice(0, 1).toUpperCase()}
            </span>
            <span>{senderName}</span>
          </div>
        ) : null}
        <div className="max-w-[min(82%,600px)] rounded-[16px_16px_5px_16px] bg-surface-hover px-3.5 py-2.5 text-[length:var(--odk-text-body)] leading-[1.55] text-foreground">
          <MarkdownBubble
            text={cleanBody}
            knownDrafts={knownDraftRefs}
            knownAgents={knownAgentRefs}
            onClick={onProseClick}
            className="!w-auto !leading-[1.55]"
          />
        </div>
      </ChatMessage>
    );
  }
  const showImprove = canImproveMessage && Boolean(msg.text.trim());
  return (
    <ChatMessage
      align="start"
      time={fallbackTimeStr}
      timeTitle={fallbackTimeTitle}
      actions={
        showImprove ? (
          <Button
            variant="ghost"
            size="xs"
            data-testid="chat-msg-improve-btn"
            aria-label={isZh ? "这里需要改进" : "Needs improvement"}
            title={isZh ? "这里需要改进" : "Needs improvement"}
            className="h-5 gap-1 px-1.5 text-[11.5px] font-normal text-foreground-muted hover:text-foreground pointer-coarse:h-9 pointer-coarse:px-2.5 pointer-coarse:text-xs"
            onClick={() => onImproveMessage(msg.id, msg.text)}
          >
            <Flag size={11} strokeWidth={1.8} />
            <span>{isZh ? "需要改进" : "Improve"}</span>
          </Button>
        ) : null
      }
    >
      <MarkdownBubble
        text={msg.text}
        knownDrafts={knownDraftRefs}
        knownAgents={knownAgentRefs}
        onClick={onProseClick}
      />
    </ChatMessage>
  );
}, areFallbackMessageRowPropsEqual);

// ── Component ──────────────────────────────────────────────────────────────

/**
 * Whether the turn that was watched here has just ended by itself. Not for a chat that was opened
 * after it, and over as soon as the person goes on.
 */
function useJustFinished(chat: string, busy: boolean, over: boolean): boolean {
  const [finishedIn, setFinishedIn] = useState<string | null>(null);
  const busyInRef = useRef<string | null>(null);
  useEffect(() => {
    if (busy) busyInRef.current = chat;
    if (busy || over) {
      setFinishedIn(null);
      if (over) busyInRef.current = null;
      return;
    }
    if (busyInRef.current !== chat) return;
    // Between two steps it can look idle for a moment
    const timer = window.setTimeout(() => {
      busyInRef.current = null;
      setFinishedIn(chat);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [busy, chat, over]);
  return finishedIn === chat && !busy && !over;
}

export interface PendingStructuredQuestionOption {
  id: string;
  label: string;
  detail?: string;
}

export interface PendingStructuredQuestion {
  requestId: string;
  prompt: string;
  options: readonly PendingStructuredQuestionOption[];
  receivedAtMs: number;
}

export interface StructuredQuestionCardViewProps {
  question: PendingStructuredQuestion;
  isZh: boolean;
  customText: string;
  submitting: boolean;
  submitError: string | null;
  disabled?: boolean;
  onCustomTextChange: (next: string) => void;
  onChooseOption: (optionId: string) => void;
  onSubmitCustomText: () => void;
}

export function StructuredQuestionCardView({
  question,
  isZh,
  customText,
  submitting,
  submitError,
  disabled = false,
  onCustomTextChange,
  onChooseOption,
  onSubmitCustomText,
}: StructuredQuestionCardViewProps) {
  const controlsDisabled = disabled || submitting;
  const trimmedCustom = customText.trim();
  const title =
    question.prompt.trim() ||
    (isZh ? "智能体正在等待你的回复" : "Agent is waiting for your reply");

  return (
    <ComposerAsk
      testId={`chat-structured-question-${question.requestId}`}
      title={title}
    >
      {question.options.length > 0 ? (
        <ComposerAskOptions>
          {question.options.map((opt) => (
            <ComposerAskOption
              key={opt.id}
              testId={`structured-question-option-${opt.id}`}
              label={opt.label}
              detail={opt.detail}
              disabled={controlsDisabled}
              onChoose={() => onChooseOption(opt.id)}
            />
          ))}
        </ComposerAskOptions>
      ) : null}

      <div className="flex min-w-0 items-center gap-2">
        <Input
          size="sm"
          className="min-w-0 flex-1"
          data-testid={`structured-question-input-${question.requestId}`}
          aria-label={
            question.options.length === 0
              ? isZh
                ? "回复内容"
                : "Reply"
              : isZh
                ? "自定义回复"
                : "Custom answer"
          }
          placeholder={
            question.options.length === 0
              ? isZh
                ? "输入你的回复…"
                : "Type your reply…"
              : isZh
                ? "或输入自定义回复…"
                : "Or type a custom answer…"
          }
          value={customText}
          disabled={controlsDisabled}
          onChange={(e) => onCustomTextChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (!controlsDisabled && trimmedCustom.length > 0) {
                onSubmitCustomText();
              }
            }
          }}
        />
        <Button
          variant="default"
          size="sm"
          className="shrink-0"
          data-testid={`structured-question-submit-${question.requestId}`}
          disabled={controlsDisabled || trimmedCustom.length === 0}
          onClick={onSubmitCustomText}
        >
          {submitting ? (
            <Loader2 size={13} className="animate-spin" />
          ) : (
            <Send size={13} />
          )}
          <span>
            {submitting
              ? isZh
                ? "提交中…"
                : "Submitting…"
              : isZh
                ? "发送"
                : "Submit"}
          </span>
        </Button>
      </div>

      {submitError ? (
        <NoticeBanner
          tone="danger"
          data-testid="structured-question-error-banner"
          title={submitError}
        />
      ) : null}
    </ComposerAsk>
  );
}

export async function dispatchStructuredQuestionAnswer(params: {
  requestId: string;
  optionId?: string;
  text?: string;
  isZh: boolean;
  inFlightRef: { current: boolean };
  onAnswer?: (
    requestId: string,
    optionId?: string,
    text?: string,
  ) => Promise<void> | void;
  setSubmitting: (submitting: boolean) => void;
  setSubmitError: (error: string | null) => void;
  onSuccess?: () => void;
}): Promise<boolean> {
  if (!params.onAnswer || params.inFlightRef.current) return false;
  params.inFlightRef.current = true;
  params.setSubmitting(true);
  params.setSubmitError(null);
  try {
    await params.onAnswer(params.requestId, params.optionId, params.text);
    params.onSuccess?.();
    return true;
  } catch (err) {
    const message =
      err instanceof Error && err.message.trim()
        ? err.message.trim()
        : params.isZh
          ? "提交回复失败，请重试"
          : "Failed to submit answer. Please try again.";
    params.setSubmitError(message);
    return false;
  } finally {
    params.inFlightRef.current = false;
    params.setSubmitting(false);
  }
}

export function StructuredQuestionCard({
  question,
  isZh,
  onAnswer,
}: {
  question: PendingStructuredQuestion;
  isZh: boolean;
  onAnswer?: (
    requestId: string,
    optionId?: string,
    text?: string,
  ) => Promise<void> | void;
}) {
  const [customText, setCustomText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const inFlightRef = useRef(false);

  const handleChooseOption = useCallback(
    (optionId: string) => {
      void dispatchStructuredQuestionAnswer({
        requestId: question.requestId,
        optionId,
        isZh,
        inFlightRef,
        onAnswer,
        setSubmitting,
        setSubmitError,
      });
    },
    [isZh, onAnswer, question.requestId],
  );

  const handleSubmitCustomText = useCallback(() => {
    const trimmed = customText.trim();
    if (!trimmed) return;
    void dispatchStructuredQuestionAnswer({
      requestId: question.requestId,
      text: trimmed,
      isZh,
      inFlightRef,
      onAnswer,
      setSubmitting,
      setSubmitError,
      onSuccess: () => setCustomText(""),
    });
  }, [customText, isZh, onAnswer, question.requestId]);

  return (
    <StructuredQuestionCardView
      question={question}
      isZh={isZh}
      customText={customText}
      submitting={submitting}
      submitError={submitError}
      disabled={!onAnswer}
      onCustomTextChange={setCustomText}
      onChooseOption={handleChooseOption}
      onSubmitCustomText={handleSubmitCustomText}
    />
  );
}

export interface PrecisionChatPaneProps {
  activeThread: LocalAgentTaskRecord | null;
  displayRef: string;
  /** Optional Bot display name when chatting with a pinned Bot (e.g. "销售"). */
  activeBotName?: string | null;
  /** Optional Bot hibernation lifecycle state when chatting with a pinned Bot. */
  botSleepState?: BotSleepState | null;
  transcriptMessages: readonly TerminalTranscriptMessage[];
  fallbackMessages: readonly HubChatMessage[];
  isLoadingTranscript: boolean;
  agentActivity?: ChatAgentActivity;
  sessionModels?: readonly { model_id: string; name: string }[] | null;
  sessionUsage?: SessionUsageSummary | null;
  swarmMembers?: readonly SwarmMemberInfo[];
  swarmOverview?: SwarmOverview | null;
  backgroundWork?: readonly BackgroundWorkItem[];
  queuedPrompts?: readonly ChatQueuedPrompt[];
  /** True when the prompt queue is paused (e.g. after Stop). */
  queuePaused?: boolean;
  /** Current live status for a structured `agent_session` (e.g. `disconnected`, `error`, `asked`). */
  structuredSessionStatus?: string | null;
  /** Pending structured `AgentEvent::Question` prompts awaiting user action. */
  pendingStructuredQuestions?: readonly PendingStructuredQuestion[];
  /** Submits an answer (optionId and/or free-text) for a pending structured question. */
  onAnswerStructuredQuestion?: (
    requestId: string,
    optionId?: string,
    text?: string,
  ) => Promise<void> | void;
  /** True while the client is reconciling session state with the node after reconnect. */
  reconciling?: boolean;
  /** Non-empty notice explaining that provider context was reset/reconstructed. */
  contextResetNotice?: string | null;
  /** Optional dismiss handler for `contextResetNotice`. */
  onDismissContextResetNotice?: () => void;
  onSteerQueuedPrompt?: (id: string, body: string) => void;
  onRemoveQueuedPrompt?: (id: string) => void;
  onInterrupt?: () => void;
  composerValue: string;
  onComposerChange: (next: string) => void;
  onSend: (finalText: string) => Promise<boolean> | boolean | void;
  onSteerSend?: (finalText: string) => Promise<boolean> | boolean | void;
  onRetrySend?: () => void;
  /**
   * Recall (撤回) one of the person's messages: shown on their own bubbles only when
   * given (Claude Code and Codex terminals on a node that supports it).
   */
  onRecallMessage?: (message: TerminalTranscriptMessage) => void;
  /** Whether messages older than the loaded ones can be read, and how that is going. */
  earlierMessages?: EarlierMessagesStatus;
  /** Reads them; resolves to whether there were any. */
  onLoadEarlierMessages?: () => Promise<boolean>;
  /** The message being recalled, while the request runs. */
  recallingMessageId?: string | null;
  onSwitchModel?: (
    modelId: string,
    command: string,
  ) => Promise<boolean> | boolean | void;
  onSwitchEffort?: (
    effortId: string,
    command: string,
  ) => Promise<boolean> | boolean | void;
  onRunSlashCommand?: (command: string) => Promise<boolean> | boolean | void;
  onSubmitQuestions: (
    messageId: string,
    questions: readonly TerminalTranscriptQuestion[],
    answers: QuestionAnswerSelection[],
  ) => Promise<void> | void;
  /** Sends a bare Enter keystroke when an answered question card appears stuck in the TUI. */
  onNudgeQuestionConfirm?: () => Promise<void> | void;
  /** Called when the user clicks a `file://` link inside a chat message. */
  onOpenFileLink?: (filePath: string, machineId: string) => void;
  /** Called when the user clicks a `#N` Hub work-item reference inside chat. */
  onOpenWorkItem?: (link: WorkItemLink) => void;
  /** All active Hub drafts/docs so `odk://draft/<id>` & 8-char doc IDs become clickable. */
  hubDrafts?: readonly DraftInfo[];
  /** Drafts/docs owned by this conversation or its Agent, surfaced in the right rail. */
  relatedDrafts?: readonly DraftInfo[];
  /** Called when the user clicks a draft/doc link in chat prose or the right-hand Artifacts panel. */
  onOpenDraft?: (draft: DraftInfo) => void;
  /** Called when a draft is created inside the chat Artifact panel so Hub state updates immediately. */
  onDraftCreated?: (draft: DraftInfo) => void;
  /** Called when a draft is edited/restored inside the chat Artifact Stage. */
  onDraftUpdated?: (draft: DraftInfo) => void;
  /** Called when a draft is deleted inside the chat Artifact Stage. */
  onDraftDeleted?: (id: string) => void;
  answeredQuestions: Record<string, string>;
  answeredQuestionAt?: Record<string, number>;
  questionErrorByMsgId?: Record<string, string | null>;
  /** Open agent run currently waiting on human approval/question/input in this terminal. */
  waitingRun?: AgentRunInfo | null;
  /** Request ID currently being answered (disables buttons while in flight). */
  answeringRequestId?: string | null;
  /** Inline error returned if answering the open request failed. */
  answerRequestError?: string | null;
  /** Called when the user approves, declines, or picks an option on a waiting run request. */
  onAnswerRunRequest?: (
    run: AgentRunInfo,
    answer: { approve?: boolean; option_id?: string },
  ) => void;
  /** Open `offdesk ask` decision cards sent by a Bot in this thread. */
  openBotAsks?: readonly BotAskInfo[];
  /** Bot ask ID currently being submitted. */
  answeringBotAskId?: string | null;
  /** Inline error returned if answering a Bot ask failed. */
  botAskError?: string | null;
  /** Called when the user picks an option or enters free text on a Bot ask card. */
  onAnswerBotAsk?: (
    ask: BotAskInfo,
    answer: { option_id?: string; text?: string },
  ) => void;
  /** Called when the user submits an encrypted secret for a Vault secret ask card. */
  onFulfillSecretBotAsk?: (
    ask: BotAskInfo,
    payload: FulfillBotAskSecretPayload,
  ) => Promise<void> | void;
  /** Called when the user skips an open Bot ask card. */
  onSkipBotAsk?: (ask: BotAskInfo) => void;
  /** Called when the user dismisses all open Bot ask cards in one click. */
  onSkipAllBotAsks?: (asks: readonly BotAskInfo[]) => void;
  /** Opens MCP 服务 (Settings) from an MCP error card, pointing at that server. */
  onManageMcp?: (serverName: string | null) => void;
  /** Called when the user wants to inspect the live terminal directly. */
  onOpenTerminal?: () => void;
  /** Available AI Agents for `@agent` composer mention & direct dispatch. */
  agents?: readonly PrecisionAgentMember[];
  /** Current thread's own Agent ID (so `@self` stays in current thread). */
  activeAgentId?: string | null;
  /** Active Space ID used to prioritize same-space agents in `@` picker. */
  currentSpaceId?: string | null;
  /** Map of spaceId -> display name for compact Space badges in `@` picker. */
  spaceNameById?: Readonly<Record<string, string>>;
  /** Called when a leading `@agent` message is dispatched directly to another Agent. */
  onDispatchToAgent?: (
    agent: PrecisionAgentMember,
    body: string,
  ) => Promise<void> | void;
  /** Called when the user clicks an inline `@agent` mention in a message to jump to that Agent. */
  onOpenAgent?: (
    agent: PrecisionAgentMember,
    opts?: { openBeside?: boolean },
  ) => void;
  /** Notifies the parent shell when the inline Unified Content Viewer opens or closes. */
  onUnifiedViewerOpenChange?: (open: boolean) => void;
  /** Incremented by the parent shell when the external Stage opens so the inline viewer closes cleanly. */
  closeUnifiedViewerNonce?: number;
}

/** From this pane width the artifact preview sits beside the chat; below it (phones) it covers it. */
const ARTIFACT_SPLIT_MIN_WIDTH = 640;
const ARTIFACT_SPLIT_CLASS =
  "flex min-h-0 flex-col bg-surface @max-[640px]:absolute @max-[640px]:inset-0 @max-[640px]:z-20 @min-[640px]:h-full @min-[640px]:shrink-0 @min-[640px]:border-l @min-[640px]:border-border-outline";

export function PrecisionChatPane({
  activeThread,
  displayRef,
  activeBotName,
  botSleepState = null,
  transcriptMessages,
  fallbackMessages,
  isLoadingTranscript,
  earlierMessages = "none",
  onLoadEarlierMessages,
  agentActivity,
  sessionModels,
  sessionUsage,
  swarmMembers,
  swarmOverview,
  backgroundWork,
  queuedPrompts = [],
  queuePaused = false,
  structuredSessionStatus = null,
  pendingStructuredQuestions = [],
  onAnswerStructuredQuestion,
  reconciling = false,
  contextResetNotice = null,
  onDismissContextResetNotice,
  onSteerQueuedPrompt,
  onRemoveQueuedPrompt,
  onInterrupt,
  composerValue,
  onComposerChange,
  onSend,
  onSteerSend,
  onRetrySend,
  onRecallMessage,
  recallingMessageId = null,
  onSwitchModel,
  onSwitchEffort,
  onRunSlashCommand,
  onSubmitQuestions,
  onNudgeQuestionConfirm,
  onOpenFileLink,
  onOpenWorkItem,
  hubDrafts = [],
  relatedDrafts = [],
  onOpenDraft,
  onDraftCreated,
  onDraftUpdated,
  onDraftDeleted,
  answeredQuestions,
  answeredQuestionAt,
  questionErrorByMsgId,
  waitingRun = null,
  answeringRequestId = null,
  answerRequestError = null,
  onAnswerRunRequest,
  openBotAsks = [],
  answeringBotAskId = null,
  botAskError = null,
  onAnswerBotAsk,
  onFulfillSecretBotAsk,
  onSkipBotAsk,
  onSkipAllBotAsks,
  onManageMcp,
  onOpenTerminal,
  agents = [],
  activeAgentId = null,
  currentSpaceId = null,
  spaceNameById,
  onDispatchToAgent,
  onOpenAgent,
  onUnifiedViewerOpenChange,
  closeUnifiedViewerNonce,
}: PrecisionChatPaneProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const queryClient = useQueryClient();

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const lastScrolledThreadIdRef = useRef<string | null>(null);
  const forceScrollBottomRef = useRef<boolean>(false);
  const pendingInitialScrollRef = useRef<boolean>(false);
  /** The first mounted turn, kept mounted while the user reads older messages. */
  const firstVisibleTurnRef = useRef<{ threadKey: string; id: string } | null>(null);

  const [expandedToolGroups, setExpandedToolGroups] = useState<
    Record<string, boolean>
  >({});
  const [showJumpLatest, setShowJumpLatest] = useState(false);
  const showJumpLatestRef = useRef(showJumpLatest);
  showJumpLatestRef.current = showJumpLatest;
  const [attachNotice, setAttachNotice] = useState<string | null>(null);
  const [botAsksExpanded, setBotAsksExpanded] = useState(false);
  const [botAsksUserCollapsed, setBotAsksUserCollapsed] = useState(false);
  const hasSecretBotAsk = useMemo(
    () => openBotAsks.some((ask) => Boolean(ask.secret_spec)),
    [openBotAsks],
  );
  const secretBotAskSignature = useMemo(
    () =>
      openBotAsks
        .filter((ask) => Boolean(ask.secret_spec))
        .map((ask) => ask.id)
        .join(","),
    [openBotAsks],
  );
  const effectiveBotAsksExpanded =
    botAsksExpanded || (hasSecretBotAsk && !botAsksUserCollapsed);
  const [waitingChoiceByRequestId, setWaitingChoiceByRequestId] = useState<
    Record<string, string>
  >({});
  const [improveTarget, setImproveTarget] = useState<{
    messageId: string;
    messagePreview: string;
  } | null>(null);

  const handleImproveMessage = useCallback(
    (messageId: string, messageText: string) => {
      setImproveTarget({ messageId, messagePreview: messageText });
    },
    [],
  );

  const canImproveTranscriptMessage = Boolean(activeAgentId || activeBotName);
  const resolvedImproveSpaceId =
    currentSpaceId &&
    currentSpaceId !== ORG_OVERVIEW_SCOPE_ID &&
    currentSpaceId !== "all" &&
    currentSpaceId !== "__all__"
      ? currentSpaceId
      : null;

  const threadKey = activeThread?.id ?? "__new__";
  const machineId = activeThread?.machineId || "";

  const [visibleTurnsState, setVisibleTurnsState] = useState<{
    threadKey: string;
    limit: number;
  }>(() => ({ threadKey, limit: INITIAL_VISIBLE_TURNS }));
  const visibleTurnLimit =
    visibleTurnsState.threadKey === threadKey
      ? visibleTurnsState.limit
      : INITIAL_VISIBLE_TURNS;

  useEffect(() => {
    setBotAsksExpanded(false);
    setBotAsksUserCollapsed(false);
  }, [threadKey]);

  useEffect(() => {
    if (secretBotAskSignature) {
      setBotAsksUserCollapsed(false);
    }
  }, [secretBotAskSignature]);

  useEffect(() => {
    if (openBotAsks.length === 0) {
      setBotAsksExpanded(false);
      setBotAsksUserCollapsed(false);
    }
  }, [openBotAsks.length]);

  /** How tall the messages' box was when last looked at, to tell how much the composer took. */
  const scrollerHeightRef = useRef<number | null>(null);
  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    scrollerHeightRef.current = el.clientHeight;
    setShowJumpLatest(false);
  }, []);

  // The composer grew (the first letter turns a phone's one row into a box, a second line, a
  // file): it takes that room from the messages. Whoever was reading the latest one keeps it
  // in view; whoever scrolled up stays where they are.
  const handleComposerResize = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const before = scrollerHeightRef.current;
    scrollerHeightRef.current = el.clientHeight;
    if (before === null) return;
    const taken = before - el.clientHeight;
    if (taken <= 0) return;
    const wasFromLatest = el.scrollHeight - el.scrollTop - el.clientHeight - taken;
    if (wasFromLatest <= NEAR_LATEST_PX) el.scrollTop += taken;
  }, []);

  const blocks = useMemo(
    () => groupTranscriptBlocks(transcriptMessages),
    [transcriptMessages],
  );
  // Reads refs on purpose: the window moves when messages change, never mid-scroll.
  const blockWindow = useMemo(() => {
    const first = firstVisibleTurnRef.current;
    const keepFromIndex =
      showJumpLatestRef.current && first?.threadKey === threadKey
        ? blocks.findIndex((block) => blockHasMessage(block, first.id))
        : -1;
    return computeVisibleMessageWindow(
      blocks.length,
      visibleTurnLimit,
      keepFromIndex,
    );
  }, [blocks, visibleTurnLimit, threadKey]);
  const visibleBlocks = useMemo(
    () =>
      blockWindow.startIndex === 0
        ? blocks
        : blocks.slice(blockWindow.startIndex),
    [blockWindow.startIndex, blocks],
  );
  const fallbackWindow = useMemo(
    () =>
      computeVisibleMessageWindow(fallbackMessages.length, visibleTurnLimit),
    [fallbackMessages.length, visibleTurnLimit],
  );
  const visibleFallbackMessages = useMemo(
    () =>
      fallbackWindow.startIndex === 0
        ? fallbackMessages
        : fallbackMessages.slice(fallbackWindow.startIndex),
    [fallbackMessages, fallbackWindow.startIndex],
  );
  const hiddenTurnCount =
    blocks.length > 0 ? blockWindow.hiddenCount : fallbackWindow.hiddenCount;
  const earlierMessagesRef = useRef(earlierMessages);
  earlierMessagesRef.current = earlierMessages;
  const onLoadEarlierMessagesRef = useRef(onLoadEarlierMessages);
  onLoadEarlierMessagesRef.current = onLoadEarlierMessages;
  const threadKeyRef = useRef(threadKey);
  threadKeyRef.current = threadKey;
  const hiddenTurnCountRef = useRef(hiddenTurnCount);
  hiddenTurnCountRef.current = hiddenTurnCount;
  const visibleTurnCountRef = useRef(0);
  visibleTurnCountRef.current =
    blocks.length > 0 ? blockWindow.visibleCount : fallbackWindow.visibleCount;
  useLayoutEffect(() => {
    firstVisibleTurnRef.current =
      visibleBlocks.length > 0
        ? { threadKey, id: blockFirstMessageId(visibleBlocks[0]) }
        : null;
  }, [threadKey, visibleBlocks]);
  const knownDraftRefs = useMemo<readonly KnownDraftRef[]>(
    () =>
      hubDrafts
        .filter((d) => !d.archived)
        .map((d) => ({ id: d.id, title: d.title })),
    [hubDrafts],
  );
  const knownAgentRefs = useMemo<readonly KnownAgentRef[]>(
    () =>
      agents.map((a) => ({
        id: a.id,
        name: a.name,
        handle: a.handle ?? null,
      })),
    [agents],
  );
  const agentsRef = useRef(agents);
  agentsRef.current = agents;
  const onOpenAgentRef = useRef(onOpenAgent);
  onOpenAgentRef.current = onOpenAgent;

  const {
    artifacts: unifiedArtifacts,
    openArtifactsQuery,
    databasesQuery,
  } = useChatArtifacts({
    threadId: activeThread?.id,
    agentId: activeAgentId,
    agents,
    spaceId: currentSpaceId,
    hubDrafts,
    relatedDrafts,
    transcriptMessages,
    fallbackMessages,
    isZh,
  });

  const [viewerState, setViewerState] = useState<UnifiedViewerTabsState>(
    EMPTY_UNIFIED_VIEWER_STATE,
  );
  const [openArtifactExpanded, setOpenArtifactExpanded] = useState(false);
  const [creatingArtifact, setCreatingArtifact] = useState(false);

  // Ephemeral overlays: WeChat/Feishu media lightbox, centered document/audio modal,
  // and direct binary download progress pill (never hijacking the split pane).
  const [lightboxState, setLightboxState] = useState<{
    items: MediaLightboxItem[];
    index: number;
    machineId: string;
    cwd?: string;
    galleryPaths: string[];
  } | null>(null);
  const [readerModalState, setReaderModalState] = useState<{
    machineId: string;
    filePath: string;
    cwd?: string;
    mode: "document" | "audio";
  } | null>(null);
  const [directDownload, setDirectDownload] = useState<{
    fileName: string;
    path: string;
    phase: "fetching" | "saving" | "done" | "error";
    progress: { done: number; total: number } | null;
    saved?: SavedDownload;
    error?: string;
  } | null>(null);
  const directDownloadSeqRef = useRef(0);

  const openArtifactsDataRef = useRef(openArtifactsQuery.data);
  openArtifactsDataRef.current = openArtifactsQuery.data;

  const resolvedViewerTabs = useMemo<readonly UnifiedViewerTab[]>(
    () =>
      viewerState.tabs.map((tab) => {
        if (tab.kind === "draft" && tab.entityId) {
          const d = hubDrafts.find((item) => item.id === tab.entityId);
          if (d?.title && d.title !== tab.title) {
            return { ...tab, title: d.title };
          }
        } else if (tab.kind === "open-artifact" && tab.entityId) {
          const oa = (openArtifactsQuery.data ?? []).find(
            (item) => item.id === tab.entityId,
          );
          if (oa?.title && oa.title !== tab.title) {
            return { ...tab, title: oa.title };
          }
        } else if (tab.kind === "database" && tab.entityId) {
          const db = (databasesQuery.data ?? []).find(
            (item) => item.id === tab.entityId,
          );
          if (db?.name && db.name !== tab.title) {
            return { ...tab, title: db.name };
          }
        }
        return tab;
      }),
    [databasesQuery.data, hubDrafts, openArtifactsQuery.data, viewerState.tabs],
  );

  const activeViewerTab = useMemo<UnifiedViewerTab | null>(
    () =>
      viewerState.activeKey
        ? (resolvedViewerTabs.find((t) => t.key === viewerState.activeKey) ??
            resolvedViewerTabs[0] ??
            null)
        : null,
    [resolvedViewerTabs, viewerState.activeKey],
  );

  const activeDraftStage = useMemo(
    () =>
      activeViewerTab?.kind === "draft" && activeViewerTab.entityId
        ? (hubDrafts.find((d) => d.id === activeViewerTab.entityId) ?? null)
        : null,
    [activeViewerTab, hubDrafts],
  );
  const activeArtifactKey =
    activeViewerTab && activeViewerTab.kind !== "file"
      ? activeViewerTab.key
      : null;
  const anySplitArtifactOpen =
    viewerState.tabs.length > 0 && Boolean(activeViewerTab);

  const onUnifiedViewerOpenChangeRef = useRef(onUnifiedViewerOpenChange);
  onUnifiedViewerOpenChangeRef.current = onUnifiedViewerOpenChange;
  const prevUnifiedViewerOpenRef = useRef<boolean>(false);
  useEffect(() => {
    if (prevUnifiedViewerOpenRef.current === anySplitArtifactOpen) return;
    prevUnifiedViewerOpenRef.current = anySplitArtifactOpen;
    onUnifiedViewerOpenChangeRef.current?.(anySplitArtifactOpen);
  }, [anySplitArtifactOpen]);

  const lastCloseNonceRef = useRef<number>(closeUnifiedViewerNonce ?? 0);
  useEffect(() => {
    const next = closeUnifiedViewerNonce ?? 0;
    if (next === lastCloseNonceRef.current) return;
    lastCloseNonceRef.current = next;
    setViewerState(EMPTY_UNIFIED_VIEWER_STATE);
    setOpenArtifactExpanded(false);
  }, [closeUnifiedViewerNonce]);

  const paneRef = useRef<HTMLDivElement>(null);
  const [previewCoversChat, setPreviewCoversChat] = useState(false);
  useLayoutEffect(() => {
    const el = paneRef.current;
    if (!el) return;
    const measure = () =>
      setPreviewCoversChat(el.clientWidth > 0 && el.clientWidth < ARTIFACT_SPLIT_MIN_WIDTH);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // On a phone the preview already covers the chat, so 全屏 also takes the top bar and dock
  useHidePhoneDock(anySplitArtifactOpen && openArtifactExpanded);
  // On a foldable, opening an inline artifact preview yields the left master list
  // so Chat and Artifact share the full unfolded width cleanly across the hinge.
  useEffect(() => {
    if (!anySplitArtifactOpen) return;
    return useOdkUiStore.getState().holdFoldableArtifactSplit();
  }, [anySplitArtifactOpen]);
  useMobileBackHandler(
    Boolean(lightboxState || readerModalState || anySplitArtifactOpen),
    () => {
      if (lightboxState) {
        setLightboxState(null);
        return;
      }
      if (readerModalState) {
        setReaderModalState(null);
        return;
      }
      if (openArtifactExpanded) {
        setOpenArtifactExpanded(false);
        return;
      }
      setViewerState(EMPTY_UNIFIED_VIEWER_STATE);
    },
  );

  // Reset split preview & modals when switching conversations so another chat's state doesn't linger.
  useEffect(() => {
    setViewerState(EMPTY_UNIFIED_VIEWER_STATE);
    setOpenArtifactExpanded(false);
    setLightboxState(null);
    setReaderModalState(null);
  }, [threadKey]);

  const handleSelectViewerTab = useCallback((key: string) => {
    setViewerState((prev) => selectUnifiedViewerTab(prev, key));
  }, []);

  const handleCloseViewerTab = useCallback((key: string) => {
    setViewerState((prev) => {
      const next = closeUnifiedViewerTab(prev, key);
      if (next.tabs.length === 0) {
        setOpenArtifactExpanded(false);
      }
      return next;
    });
  }, []);

  const handleCloseAllViewerTabs = useCallback(() => {
    setViewerState(EMPTY_UNIFIED_VIEWER_STATE);
    setOpenArtifactExpanded(false);
  }, []);

  const openFileInUnifiedViewer = useCallback(
    (params: {
      machineId: string;
      filePath: string;
      cwd?: string;
      galleryPaths?: readonly string[];
    }) => {
      const key = makeFileTabKey(params.machineId, params.filePath);
      const title = pathBasename(params.filePath) || params.filePath;
      setViewerState((prev) =>
        openUnifiedViewerTab(prev, {
          key,
          kind: "file",
          title,
          filePath: params.filePath,
          machineId: params.machineId,
          cwd: params.cwd,
          galleryPaths:
            params.galleryPaths && params.galleryPaths.length > 0
              ? params.galleryPaths
              : undefined,
        }),
      );
    },
    [],
  );

  const triggerDirectBinaryDownload = useCallback(
    (params: { machineId: string; filePath: string; cwd?: string }) => {
      const fileName = pathBasename(params.filePath) || params.filePath;
      const seq = (directDownloadSeqRef.current += 1);
      setDirectDownload({
        fileName,
        path: params.filePath,
        phase: "fetching",
        progress: null,
      });

      const run = async (): Promise<SavedDownload> => {
        const mime = inferMimeFromFilename(fileName) || "application/octet-stream";
        try {
          const blob = await downloadRemote({
            machineId: params.machineId,
            path: params.filePath,
            size: 0,
            api: { readRange: apiReadRange },
            onProgress: (done, total) => {
              if (directDownloadSeqRef.current === seq) {
                setDirectDownload((prev) =>
                  prev ? { ...prev, progress: { done, total } } : prev,
                );
              }
            },
          });
          if (directDownloadSeqRef.current === seq) {
            setDirectDownload((prev) =>
              prev ? { ...prev, phase: "saving" } : prev,
            );
          }
          const dataBase64 = await blobToBase64(blob);
          return await saveDownloadedFile({
            filename: fileName,
            mime,
            dataBase64,
          });
        } catch (rangeErr) {
          const msg =
            rangeErr instanceof Error ? rangeErr.message : String(rangeErr);
          const canFallback = /404|501|outdated|not supported|unknown/i.test(
            msg,
          );
          if (!canFallback) throw rangeErr;
          const file = await readFile(
            params.machineId,
            params.filePath,
            params.cwd,
          );
          if (directDownloadSeqRef.current === seq) {
            setDirectDownload((prev) =>
              prev ? { ...prev, phase: "saving" } : prev,
            );
          }
          return await saveDownloadedFile({
            filename: file.name || fileName,
            mime: file.mime || mime,
            dataBase64: file.data_base64,
          });
        }
      };

      void run()
        .then((saved) => {
          if (directDownloadSeqRef.current !== seq) return;
          setDirectDownload({
            fileName,
            path: params.filePath,
            phase: "done",
            progress: null,
            saved,
          });
        })
        .catch((err) => {
          if (directDownloadSeqRef.current !== seq) return;
          setDirectDownload({
            fileName,
            path: params.filePath,
            phase: "error",
            progress: null,
            error: describeFetchError(err, params.filePath),
          });
        });
    },
    [],
  );

  const blocksRef = useRef(blocks);
  blocksRef.current = blocks;

  const openMediaInLightbox = useCallback(
    (params: {
      machineId: string;
      filePath: string;
      cwd?: string;
      gallery?: readonly { path: string; machineId?: string; kind?: "image" | "video" }[];
    }) => {
      const targetKind =
        classifyRemoteFileKind(params.filePath) === "video" ? "video" : "image";
      const rawGallery =
        params.gallery && params.gallery.length > 0
          ? params.gallery
          : [{ path: params.filePath, machineId: params.machineId, kind: targetKind }];
      let normalized = rawGallery
        .map((entry) => {
          const entryKind =
            entry.kind ??
            (classifyRemoteFileKind(entry.path) === "video"
              ? ("video" as const)
              : classifyRemoteFileKind(entry.path) === "image"
                ? ("image" as const)
                : null);
          if (!entryKind) return null;
          const entryMachineId = entry.machineId || params.machineId;
          return {
            path: entry.path,
            machineId: entryMachineId,
            kind: entryKind,
          };
        })
        .filter((e): e is { path: string; machineId: string; kind: "image" | "video" } =>
          Boolean(e && e.path && e.machineId),
        );

      // WeChat/Feishu-style cross-message gallery: when clicking a single image
      // attached in this conversation, allow flipping through all images in the thread.
      if (normalized.length <= 1) {
        const seen = new Set<string>();
        const threadMedia: Array<{ path: string; machineId: string; kind: "image" | "video" }> = [];
        for (const block of blocksRef.current) {
          if (block.kind !== "message" || block.message.role !== "user") continue;
          const { paths } = extractAllAttachments(block.message.text);
          for (const p of paths) {
            if (!p || seen.has(p)) continue;
            const kind = classifyRemoteFileKind(p);
            if (kind === "image" || kind === "video") {
              seen.add(p);
              threadMedia.push({ path: p, machineId: params.machineId, kind });
            }
          }
        }
        if (threadMedia.length > 1 && seen.has(params.filePath)) {
          normalized = threadMedia;
        }
      }

      if (!normalized.some((e) => e.path === params.filePath)) {
        normalized.unshift({
          path: params.filePath,
          machineId: params.machineId,
          kind: targetKind,
        });
      }

      const items: MediaLightboxItem[] = normalized.map((entry) => {
        const name = sentAttachmentName(entry.path) || pathBasename(entry.path) || entry.path;
        const cachedBlobUrl = odkQueryClient.getQueryData<string>(
          odkQueryKeys.remoteFileBlob(entry.machineId, entry.path),
        );
        const mime = inferMimeFromFilename(name) || undefined;
        return {
          id: entry.path,
          name,
          subtitle: entry.path,
          kind: entry.kind,
          mime,
          src: cachedBlobUrl,
          thumbSrc: entry.kind === "image" ? cachedBlobUrl : undefined,
          resolveUrl: async () => {
            const hit = odkQueryClient.getQueryData<string>(
              odkQueryKeys.remoteFileBlob(entry.machineId, entry.path),
            );
            if (hit) return hit;
            return await odkQueryClient.fetchQuery({
              queryKey: odkQueryKeys.remoteFileBlob(entry.machineId, entry.path),
              queryFn: async () => {
                if (entry.kind === "video") {
                  try {
                    const blob = await downloadRemote({
                      machineId: entry.machineId,
                      path: entry.path,
                      size: 0,
                      api: { readRange: apiReadRange },
                    });
                    const typed = mime
                      ? new Blob([blob], { type: mime })
                      : blob;
                    return URL.createObjectURL(typed);
                  } catch {
                    // Fall back to readFile for older nodes
                  }
                }
                try {
                  return remoteFileBlobUrl(
                    await readFile(entry.machineId, entry.path, params.cwd),
                  );
                } catch (err) {
                  if (err instanceof RemoteFileError && err.code === "not_found") {
                    throw new Error(
                      isZh
                        ? "这个文件已经不在电脑上了"
                        : "This file is no longer on the computer",
                    );
                  }
                  throw err;
                }
              },
              staleTime: Infinity,
              gcTime: 10 * 60_000,
            });
          },
        };
      });

      const activeIdx = Math.max(
        0,
        normalized.findIndex((e) => e.path === params.filePath),
      );
      setLightboxState({
        items,
        index: activeIdx,
        machineId: params.machineId,
        cwd: params.cwd,
        galleryPaths: normalized.map((e) => e.path),
      });
    },
    [isZh],
  );

  const openChatFileByMode = useCallback(
    (params: {
      machineId: string;
      filePath: string;
      cwd?: string;
      galleryPaths?: readonly string[];
    }) => {
      const mode = resolveChatFileOpenMode(params.filePath);
      if (mode === "lightbox") {
        const gallery = params.galleryPaths
          ?.filter((p) => resolveChatFileOpenMode(p) === "lightbox")
          .map((p) => ({ path: p, machineId: params.machineId }));
        openMediaInLightbox({
          machineId: params.machineId,
          filePath: params.filePath,
          cwd: params.cwd,
          gallery: gallery && gallery.length > 0 ? gallery : undefined,
        });
        return;
      }
      if (mode === "document-modal" || mode === "audio-modal") {
        setReaderModalState({
          machineId: params.machineId,
          filePath: params.filePath,
          cwd: params.cwd,
          mode: mode === "audio-modal" ? "audio" : "document",
        });
        return;
      }
      if (mode === "download") {
        triggerDirectBinaryDownload(params);
        return;
      }
      openFileInUnifiedViewer(params);
    },
    [
      openFileInUnifiedViewer,
      openMediaInLightbox,
      triggerDirectBinaryDownload,
    ],
  );

  const handleSelectGalleryPath = useCallback(
    (tab: UnifiedViewerTab, nextPath: string) => {
      const tabMachineId = tab.machineId || machineId;
      if (!tabMachineId || !nextPath) return;
      const nextKey = makeFileTabKey(tabMachineId, nextPath);
      const nextTitle = pathBasename(nextPath) || nextPath;
      setViewerState((prev) => {
        const existing = prev.tabs.find((t) => t.key === nextKey);
        if (existing) {
          return openUnifiedViewerTab(prev, {
            ...existing,
            galleryPaths: tab.galleryPaths,
          });
        }
        return {
          tabs: prev.tabs.map((t) =>
            t.key === tab.key
              ? {
                  ...t,
                  key: nextKey,
                  title: nextTitle,
                  filePath: nextPath,
                }
              : t,
          ),
          activeKey: nextKey,
        };
      });
    },
    [machineId],
  );

  const composerValueRef = useRef(composerValue);
  composerValueRef.current = composerValue;
  const handleReferenceFileInChat = useCallback(
    (filePath: string) => {
      const prev = composerValueRef.current;
      const prefix = prev.trim().length > 0 ? `${prev.trim()} ` : "";
      onComposerChange(`${prefix}@${filePath} `);
    },
    [onComposerChange],
  );

  const scopedSpaceIdForCreate =
    currentSpaceId &&
    currentSpaceId !== ORG_OVERVIEW_SCOPE_ID &&
    currentSpaceId !== "all" &&
    currentSpaceId !== "__all__"
      ? currentSpaceId
      : null;

  const openChatArtifact = useCallback((item: Pick<ChatArtifactItem, "kind" | "id" | "title">) => {
    if (item.kind === "open-artifact") {
      setViewerState((prev) =>
        openUnifiedViewerTab(prev, {
          key: makeOpenArtifactTabKey(item.id),
          kind: "open-artifact",
          title: item.title,
          entityId: item.id,
        }),
      );
    } else if (item.kind === "database") {
      setViewerState((prev) =>
        openUnifiedViewerTab(prev, {
          key: makeDatabaseTabKey(item.id),
          kind: "database",
          title: item.title,
          entityId: item.id,
        }),
      );
    } else {
      setViewerState((prev) =>
        openUnifiedViewerTab(prev, {
          key: makeDraftTabKey(item.id),
          kind: "draft",
          title: item.title,
          entityId: item.id,
          initialView: "preview",
        }),
      );
    }
  }, []);

  const handleCreateDoc = useCallback(async () => {
    if (creatingArtifact || !activeThread?.id) return;
    setCreatingArtifact(true);
    try {
      const created = await upsertDraft({
        title: isZh ? "未命名文档" : "Untitled Doc",
        content: "",
        source_terminal_id: activeThread.id,
        source_machine_id: machineId || null,
        space_id: scopedSpaceIdForCreate,
        force_new: true,
      });
      onDraftCreated?.(created);
      setViewerState((prev) =>
        openUnifiedViewerTab(prev, {
          key: makeDraftTabKey(created.id),
          kind: "draft",
          title: created.title || (isZh ? "未命名文档" : "Untitled Doc"),
          entityId: created.id,
          initialView: "edit",
        }),
      );
    } catch {
      showNotice(isZh ? "新建文档失败" : "Failed to create document");
    } finally {
      setCreatingArtifact(false);
    }
  }, [
    activeThread?.id,
    creatingArtifact,
    isZh,
    machineId,
    onDraftCreated,
    scopedSpaceIdForCreate,
  ]);

  const handleCreateOpenArtifact = useCallback(
    async (type: OpenArtifactType) => {
      if (creatingArtifact || !activeThread?.id) return;
      setCreatingArtifact(true);
      try {
        const meta = getOpenArtifactTypeMeta(type);
        const title = isZh ? `未命名${meta.labelZh}` : `Untitled ${meta.labelEn}`;
        const created = await createOpenArtifact({
          artifact_type: type,
          title,
          space_id: scopedSpaceIdForCreate || undefined,
          terminal_id: activeThread.id,
          bot_id: activeAgentId || undefined,
        });
        queryClient.setQueryData<OpenArtifactInfo[]>(
          ["odk", "open-artifacts"],
          (prev) => [created, ...(prev ?? []).filter((a) => a.id !== created.id)],
        );
        setViewerState((prev) =>
          openUnifiedViewerTab(prev, {
            key: makeOpenArtifactTabKey(created.id),
            kind: "open-artifact",
            title: created.title || title,
            entityId: created.id,
          }),
        );
      } catch {
        showNotice(isZh ? "新建产物失败" : "Failed to create artifact");
      } finally {
        setCreatingArtifact(false);
      }
    },
    [
      activeAgentId,
      activeThread?.id,
      creatingArtifact,
      isZh,
      queryClient,
      scopedSpaceIdForCreate,
    ],
  );

  const handleCreateDatabase = useCallback(async () => {
    if (creatingArtifact || !activeThread?.id) return;
    setCreatingArtifact(true);
    try {
      const created = await createDraftDatabase({
        name: isZh ? "未命名数据表" : "Untitled Table",
        space_id: scopedSpaceIdForCreate,
      });
      queryClient.setQueryData<DraftDatabase[]>(
        ["odk", "draft-databases"],
        (prev) => [created, ...(prev ?? []).filter((db) => db.id !== created.id)],
      );
      setViewerState((prev) =>
        openUnifiedViewerTab(prev, {
          key: makeDatabaseTabKey(created.id),
          kind: "database",
          title: created.name || (isZh ? "未命名数据表" : "Untitled Table"),
          entityId: created.id,
        }),
      );
    } catch {
      showNotice(isZh ? "新建数据表失败" : "Failed to create table");
    } finally {
      setCreatingArtifact(false);
    }
  }, [activeThread?.id, creatingArtifact, isZh, queryClient, scopedSpaceIdForCreate]);

  // Asked for from the chat's title or its 摘要 tab
  const artifactRequest = useOdkUiStore((s) => s.chatArtifactRequest);
  useEffect(() => {
    if (!artifactRequest || artifactRequest.threadId !== activeThread?.id) return;
    useOdkUiStore.getState().setChatArtifactRequest(null);
    const { open, create } = artifactRequest;
    if (open) openChatArtifact(open);
    else if (create === "doc") void handleCreateDoc();
    else if (create === "database") void handleCreateDatabase();
    else if (create) void handleCreateOpenArtifact(create);
  }, [
    activeThread?.id,
    artifactRequest,
    handleCreateDatabase,
    handleCreateDoc,
    handleCreateOpenArtifact,
    openChatArtifact,
  ]);

  // One preview needs no row of tabs: its own bar says what it is, widens and closes it. (A
  // file has no bar of its own.) Whichever row is on top has the only buttons to widen and close.
  const viewerHasTabs = !(viewerState.tabs.length === 1 && activeViewerTab?.kind !== "file");
  // As large as the rest of the screen: for a finger on a phone or a foldable
  const viewerDensity = useDetailFrame().density;
  const viewerControls =
    viewerHasTabs || !activeViewerTab
      ? {}
      : {
          onToggleExpanded: () => setOpenArtifactExpanded((v) => !v),
          onClose: () => handleCloseViewerTab(activeViewerTab.key),
        };

  const switchArtifactLabel = isZh
    ? `切换产物 (${unifiedArtifacts.length})`
    : `Switch artifact (${unifiedArtifacts.length})`;
  /** The chat's other outputs: before the title in a preview's own bar, or before the tabs. */
  const artifactSwitcher = (inBar: boolean) =>
    unifiedArtifacts.length > 1 ? (
      <Menu>
        <MenuTrigger
          render={
            inBar ? (
              <DetailBarAction label={switchArtifactLabel} data-testid="chat-artifact-stage-switcher">
                <Layers />
              </DetailBarAction>
            ) : (
              <IconButton
                variant="ghost"
                size="icon-xs"
                aria-label={switchArtifactLabel}
                title={switchArtifactLabel}
                data-testid="chat-artifact-stage-switcher"
              >
                <Layers size={13} />
              </IconButton>
            )
          }
        />
        <MenuPopup align="start" className="max-h-[320px] min-w-[240px] max-w-[320px] overflow-y-auto">
          {unifiedArtifacts.map((item) => {
            const key = chatArtifactKey(item);
            const selected = key === activeArtifactKey;
            return (
              <MenuItem key={key} onClick={() => openChatArtifact(item)}>
                {item.kind === "open-artifact" ? (
                  <OpenArtifactTypeIcon
                    type={item.artifactType}
                    size={13}
                    className="shrink-0 text-brand"
                  />
                ) : item.kind === "database" ? (
                  <Table2 size={13} className="shrink-0 text-brand" />
                ) : item.isInteractive ? (
                  <Sparkles size={13} className="shrink-0 text-brand" />
                ) : (
                  <FileText size={13} className="shrink-0 text-brand" />
                )}
                <span className="min-w-0 flex-1 truncate">{item.title}</span>
                {selected ? (
                  <Check size={12} className="shrink-0 text-brand" />
                ) : null}
              </MenuItem>
            );
          })}
        </MenuPopup>
      </Menu>
    ) : null;

  // Auto-open the side-by-side Artifact Stage whenever the active conversation freshly pushes
  // a live HTML/SVG/Mermaid artifact (`offdesk artifact push`), so "推送到右侧 Artifact Stage"
  // immediately materializes right next to the chat.
  const seenThreadArtifactUpdatedRef = useRef<Map<string, number> | null>(null);
  useEffect(() => {
    seenThreadArtifactUpdatedRef.current = null;
  }, [threadKey]);
  useEffect(() => {
    if (!activeThread?.id) return;
    const threadStageable = hubDrafts.filter(
      (d) =>
        !d.archived &&
        d.source_terminal_id === activeThread.id &&
        (hasStageableArtifact(d.summary_only ? (d.content_preview ?? d.content) : d.content) ||
          d.tags?.some((t) => t.toLowerCase() === "#artifact" || t.toLowerCase() === "artifact")),
    );
    const prev = seenThreadArtifactUpdatedRef.current;
    const nextMap = new Map(threadStageable.map((d) => [d.id, d.updated_at]));
    seenThreadArtifactUpdatedRef.current = nextMap;
    if (prev === null) return;
    const freshlyPushed = threadStageable
      .filter((d) => {
        const oldUpdated = prev.get(d.id);
        return oldUpdated === undefined || d.updated_at > oldUpdated;
      })
      .sort((a, b) => b.updated_at - a.updated_at)[0];
    // Where the preview would cover the chat (phones), don't open it over someone reading or typing
    const hasRoomBeside = (paneRef.current?.clientWidth ?? 0) >= ARTIFACT_SPLIT_MIN_WIDTH;
    if (freshlyPushed && hasRoomBeside) {
      setViewerState((prev) =>
        openUnifiedViewerTab(prev, {
          key: makeDraftTabKey(freshlyPushed.id),
          kind: "draft",
          title: freshlyPushed.title || freshlyPushed.id.slice(0, 8),
          entityId: freshlyPushed.id,
          initialView: "preview",
        }),
      );
    }
  }, [activeThread?.id, hubDrafts]);

  // ChatScrollAnchor keeps the position when the earlier turns mount.
  const handleLoadEarlierTurns = useCallback(() => {
    const showMore = () =>
      setVisibleTurnsState({
        threadKey,
        limit: visibleTurnCountRef.current + VISIBLE_TURNS_STEP,
      });
    if (hiddenTurnCountRef.current > 0) {
      showMore();
      return;
    }
    // Everything loaded is shown: read older messages from the computer
    void onLoadEarlierMessagesRef.current?.().then((loaded) => {
      if (loaded && threadKeyRef.current === threadKey) showMore();
    });
  }, [threadKey]);

  // Only scroll to bottom once when opening a thread (after messages load)
  // or immediately after the user sends a message. Never fight native scroll
  // with ResizeObserver / visualViewport / touch-gesture pinning listeners.
  // Before paint, so a chat never shows at the previous chat's position; again
  // on the next frame for anything around the stream that settles after it.
  useLayoutEffect(() => {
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
      pendingInitialScrollRef.current = true;
      scrollToBottom();
      requestAnimationFrame(() => {
        scrollToBottom();
        pendingInitialScrollRef.current = false;
      });
      return;
    }

    if (forceScrollBottomRef.current) {
      forceScrollBottomRef.current = false;
      pendingInitialScrollRef.current = true;
      scrollToBottom();
      requestAnimationFrame(() => {
        scrollToBottom();
        pendingInitialScrollRef.current = false;
      });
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
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    scrollerHeightRef.current = el.clientHeight;
    setShowJumpLatest(distFromBottom > NEAR_LATEST_PX);
    if (
      el.scrollTop < AUTO_LOAD_EARLIER_SCROLL_TOP_PX &&
      (hiddenTurnCountRef.current > 0 || earlierMessagesRef.current === "ready") &&
      el.scrollHeight > el.clientHeight &&
      !pendingInitialScrollRef.current &&
      !forceScrollBottomRef.current
    ) {
      handleLoadEarlierTurns();
    }
  }, [handleLoadEarlierTurns]);

  const [swarmDrawerOpen, setSwarmDrawerOpen] = useState(false);

  useEffect(() => {
    setSwarmDrawerOpen(false);
  }, [threadKey]);

  const handleComposerSend = useCallback(
    (finalText: string) => {
      forceScrollBottomRef.current = true;
      scrollToBottom();
      return onSend(finalText);
    },
    [onSend, scrollToBottom],
  );

  const handleComposerSteerSend = useMemo(
    () =>
      onSteerSend
        ? (finalText: string) => {
            forceScrollBottomRef.current = true;
            scrollToBottom();
            return onSteerSend(finalText);
          }
        : undefined,
    [onSteerSend, scrollToBottom],
  );

  const onOpenFileLinkRef = useRef(onOpenFileLink);
  onOpenFileLinkRef.current = onOpenFileLink;
  const onOpenWorkItemRef = useRef(onOpenWorkItem);
  onOpenWorkItemRef.current = onOpenWorkItem;
  const onOpenDraftRef = useRef(onOpenDraft);
  onOpenDraftRef.current = onOpenDraft;
  const hubDraftsRef = useRef(hubDrafts);
  hubDraftsRef.current = hubDrafts;
  const onSubmitQuestionsRef = useRef(onSubmitQuestions);
  onSubmitQuestionsRef.current = onSubmitQuestions;
  const onNudgeQuestionConfirmRef = useRef(onNudgeQuestionConfirm);
  onNudgeQuestionConfirmRef.current = onNudgeQuestionConfirm;
  const activeThreadCwdRef = useRef(activeThread?.cwd);
  // A sent attachment opened from its chip: the message's files, read from the machine
  const [sentPreview, setSentPreview] = useState<{ paths: string[]; index: number } | null>(
    null,
  );
  const sentPreviewUrls = useRef(new Map<string, string>());
  useEffect(() => {
    const urls = sentPreviewUrls.current;
    return () => {
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);
  const resolveSentAttachment = useCallback(
    async (att: CloudAttachmentItem) => {
      const cached = sentPreviewUrls.current.get(att.url);
      if (cached) return cached;
      if (!machineId) {
        throw new Error(isZh ? "电脑没有连接" : "The computer isn't connected");
      }
      try {
        const file = await readFile(machineId, att.url, activeThreadCwdRef.current);
        const url = remoteFileBlobUrl(file);
        sentPreviewUrls.current.set(att.url, url);
        return url;
      } catch (err) {
        if (err instanceof RemoteFileError && err.code === "not_found") {
          throw new Error(
            isZh
              ? "这个附件已经不在电脑上了（临时文件可能被清理）"
              : "This attachment is no longer on the computer",
          );
        }
        throw err;
      }
    },
    [isZh, machineId],
  );
  activeThreadCwdRef.current = activeThread?.cwd;

  const handleSubmitQuestionsStable = useCallback(
    (
      messageId: string,
      questions: readonly TerminalTranscriptQuestion[],
      answers: QuestionAnswerSelection[],
    ) => {
      return onSubmitQuestionsRef.current(messageId, questions, answers);
    },
    [],
  );

  const handleNudgeQuestionConfirmStable = useCallback(() => {
    return onNudgeQuestionConfirmRef.current?.();
  }, []);

  const handleProseClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const rawTarget = e.target as Node | null;
      const target =
        rawTarget instanceof Element ? rawTarget : (rawTarget?.parentElement ?? null);
      const anchor = target?.closest("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      const href = anchor.getAttribute("href")?.trim() ?? "";
      if (!href) return;

      e.preventDefault();
      e.stopPropagation();

      const workItemKey = parseWorkItemHref(href);
      if (workItemKey) {
        onOpenWorkItemRef.current?.({ key: workItemKey, text: anchor.textContent ?? "" });
        return;
      }

      const mentionedAgentId = parseAgentHref(href);
      if (mentionedAgentId) {
        const foundAgent = agentsRef.current.find(
          (a) => a.id === mentionedAgentId,
        );
        if (foundAgent) {
          onOpenAgentRef.current?.(foundAgent, {
            openBeside: e.metaKey || e.ctrlKey || e.shiftKey,
          });
        }
        return;
      }

      const oaId = parseOpenArtifactHref(href);
      if (oaId) {
        const existingOa = (openArtifactsDataRef.current ?? []).find(
          (a) => a.id === oaId,
        );
        setViewerState((prev) =>
          openUnifiedViewerTab(prev, {
            key: makeOpenArtifactTabKey(oaId),
            kind: "open-artifact",
            title: existingOa?.title || (isZh ? "产物" : "Artifact"),
            entityId: oaId,
          }),
        );
        return;
      }

      const draftId = parseDraftHref(href);
      if (draftId) {
        const lower = draftId.toLowerCase();
        const found = hubDraftsRef.current.find(
          (d) =>
            d.id.toLowerCase() === lower || d.id.toLowerCase().startsWith(lower),
        );
        if (found) {
          setViewerState((prev) =>
            openUnifiedViewerTab(prev, {
              key: makeDraftTabKey(found.id),
              kind: "draft",
              title: found.title || found.id.slice(0, 8),
              entityId: found.id,
              initialView: "preview",
            }),
          );
        }
        return;
      }

      if (tryOpenInAppCloudLink(href)) {
        return;
      }

      if (isExternalNavigableUrl(href)) {
        openExternalUrl(href);
        return;
      }

      const filePath =
        anchor.getAttribute("data-file-path")?.trim() ||
        parseFileHrefPath(href);
      if (filePath) {
        const linkMachineId =
          anchor.getAttribute("data-machine-id")?.trim() ||
          parseFileHrefMachineId(href);
        const resolvedMachineId = linkMachineId || machineId || "";
        if (!filePath.endsWith("/") && resolvedMachineId) {
          openChatFileByMode({
            machineId: resolvedMachineId,
            filePath,
            cwd: activeThreadCwdRef.current,
          });
          return;
        }
        if (onOpenFileLinkRef.current) {
          // A path ending in `/` is a directory (or missing machineId): open the file tree.
          onOpenFileLinkRef.current(filePath, resolvedMachineId);
          return;
        }
      }
    },
    [isZh, machineId, openChatFileByMode],
  );

  const onRecallMessageRef = useRef(onRecallMessage);
  onRecallMessageRef.current = onRecallMessage;
  const handleRecallMessageStable = useCallback(
    (msg: TerminalTranscriptMessage) => {
      onRecallMessageRef.current?.(msg);
    },
    [],
  );
  useEffect(() => setExpandedToolGroups({}), [threadKey]);
  const handleToggleExpandedGroup = useCallback((id: string) => {
    setExpandedToolGroups((prev) => ({
      ...prev,
      [id]: !prev[id],
    }));
  }, []);
  const handleOpenSentPreview = useCallback(
    (paths: string[], index: number) => {
      const targetPath = paths[index];
      if (machineId && targetPath && !targetPath.endsWith("/")) {
        openChatFileByMode({
          machineId,
          filePath: targetPath,
          cwd: activeThreadCwdRef.current,
          galleryPaths: paths.length > 0 ? paths : undefined,
        });
        return;
      }
      setSentPreview({ paths, index });
    },
    [machineId, openChatFileByMode],
  );
  const handleOpenMedia = useCallback(
    (item: LocalMediaRef, gallery: readonly LocalMediaRef[]) => {
      const resolvedMachineId = item.machineId || machineId;
      if (!resolvedMachineId) return;
      openMediaInLightbox({
        machineId: resolvedMachineId,
        filePath: item.path,
        cwd: activeThreadCwdRef.current,
        gallery: gallery.map((g) => ({
          path: g.path,
          machineId: g.machineId || resolvedMachineId,
          kind: g.kind,
        })),
      });
    },
    [machineId, openMediaInLightbox],
  );

  const hasRecallHandler = Boolean(onRecallMessage);
  const recallDisabled = Boolean(recallingMessageId);
  const hasNudgeQuestionConfirm = Boolean(onNudgeQuestionConfirm);

  const timeBreaks = useMemo(
    () =>
      chatTimeBreaks(
        blocks.map((block) =>
          block.kind === "tool-group"
            ? {
                id: block.id,
                atMs: block.tools[0]?.at_ms,
                endMs: block.tools[block.tools.length - 1]?.at_ms,
              }
            : { id: block.message.id, atMs: block.message.at_ms },
        ),
      ),
    [blocks],
  );
  const cardsByMessage = useMemo(
    () =>
      mentionedArtifactsByMessage(
        visibleBlocks.flatMap((block) => (block.kind === "message" ? [block.message] : [])),
        unifiedArtifacts,
      ),
    [unifiedArtifacts, visibleBlocks],
  );
  const openChatArtifactRef = useRef(openChatArtifact);
  openChatArtifactRef.current = openChatArtifact;
  const handleOpenMentioned = useCallback(
    (item: ChatArtifactItem) => openChatArtifactRef.current(item),
    [],
  );

  /** The question the agent asked last, while it waits for an answer. */
  const askedMessage = useMemo(() => {
    const message = openTranscriptQuestion(blocks);
    const answered = message?.questions?.every((_, index) =>
      Boolean(answeredQuestions[`${message.id}:${index}`]),
    );
    return answered ? null : message;
  }, [answeredQuestions, blocks]);

  const renderedMessages = useMemo(
    () =>
      isLoadingTranscript && blocks.length === 0 ? (
        <div className="px-0.5 py-4 text-[13.5px] text-foreground-muted">
          {isZh ? "正在同步终端对话记录…" : "Syncing terminal conversation…"}
        </div>
      ) : visibleBlocks.length > 0 ? (
        visibleBlocks.map((block, localIdx) => {
          const globalIdx = blockWindow.startIndex + localIdx;
          const breakAt = timeBreaks.get(
            block.kind === "tool-group" ? block.id : block.message.id,
          );
          const timeBreak = breakAt ? <ChatTimeBreak atMs={breakAt} isZh={isZh} /> : null;
          if (block.kind === "tool-group") {
            const nextBlock = blocks[globalIdx + 1];
            const hasFollowingAgent =
              nextBlock?.kind === "message" && nextBlock.message.role === "agent";
            const nextAssistantAtMs =
              hasFollowingAgent && typeof nextBlock.message.at_ms === "number"
                ? nextBlock.message.at_ms
                : undefined;
            return (
              <React.Fragment key={block.id}>
              {timeBreak}
              <ToolGroupRow
                id={block.id}
                tools={block.tools}
                nextAssistantAtMs={nextAssistantAtMs}
                showLatestPreview={!hasFollowingAgent && Boolean(agentActivity?.busy)}
                open={Boolean(expandedToolGroups[block.id])}
                isZh={isZh}
                onToggle={handleToggleExpandedGroup}
              />
              </React.Fragment>
            );
          }

          const msg = block.message;
          // It is asked at the composer until it is answered
          if (msg.id === askedMessage?.id) return null;
          const hasQuestions =
            msg.role === "tool" && Boolean(msg.questions && msg.questions.length > 0);
          return (
            <React.Fragment key={msg.id}>
            {timeBreak}
            <TranscriptMessageRow
              msg={msg}
              artifacts={cardsByMessage.get(msg.id)}
              onOpenArtifact={handleOpenMentioned}
              isZh={isZh}
              machineId={machineId}
              activeThreadCwd={activeThread?.cwd}
              knownDraftRefs={knownDraftRefs}
              knownAgentRefs={knownAgentRefs}
              onProseClick={handleProseClick}
              compactionOpen={Boolean(expandedToolGroups[msg.id])}
              onToggleCompaction={handleToggleExpandedGroup}
              hasRecallHandler={hasRecallHandler}
              recallDisabled={recallDisabled}
              isRecalling={recallingMessageId === msg.id}
              onRecallMessage={handleRecallMessageStable}
              onOpenSentPreview={handleOpenSentPreview}
              onOpenMedia={handleOpenMedia}
              answeredQuestions={hasQuestions ? answeredQuestions : undefined}
              answeredAt={hasQuestions ? answeredQuestionAt?.[msg.id] : undefined}
              deliveryError={
                hasQuestions ? (questionErrorByMsgId?.[msg.id] ?? null) : null
              }
              questionResolved={
                hasQuestions ? isQuestionBlockResolved(blocks, globalIdx) : false
              }
              onSubmitQuestions={handleSubmitQuestionsStable}
              hasNudgeQuestionConfirm={hasNudgeQuestionConfirm}
              onNudgeQuestionConfirm={handleNudgeQuestionConfirmStable}
              canImproveMessage={canImproveTranscriptMessage}
              onImproveMessage={handleImproveMessage}
            />
            </React.Fragment>
          );
        })
      ) : visibleFallbackMessages.length > 0 ? (
        visibleFallbackMessages.map((msg) => (
          <FallbackMessageRow
            key={msg.id}
            msg={msg}
            isZh={isZh}
            knownDraftRefs={knownDraftRefs}
            knownAgentRefs={knownAgentRefs}
            onProseClick={handleProseClick}
            canImproveMessage
            onImproveMessage={handleImproveMessage}
          />
        ))
      ) : (
        <div
          className="flex min-h-[38vh] flex-col items-center justify-center gap-4 px-4 py-6 text-center"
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
      answeredQuestionAt,
      askedMessage,
      blockWindow.startIndex,
      blocks,
      canImproveTranscriptMessage,
      cardsByMessage,
      displayRef,
      expandedToolGroups,
      handleComposerSend,
      handleImproveMessage,
      handleNudgeQuestionConfirmStable,
      handleOpenMedia,
      handleOpenMentioned,
      handleOpenSentPreview,
      handleProseClick,
      handleRecallMessageStable,
      handleSubmitQuestionsStable,
      handleToggleExpandedGroup,
      hasNudgeQuestionConfirm,
      hasRecallHandler,
      isLoadingTranscript,
      isZh,
      knownAgentRefs,
      knownDraftRefs,
      machineId,
      questionErrorByMsgId,
      recallDisabled,
      recallingMessageId,
      timeBreaks,
      visibleBlocks,
      visibleFallbackMessages,
    ],
  );

  const working = useMemo(() => {
    const steps = extractLatestPlanSteps(transcriptMessages);
    const done = steps.filter((step) => step.status === "completed").length;
    const activeStepTitle = steps
      .find((step) => step.status === "in_progress")
      ?.title?.trim();
    const rawDetail = plainLiveSummary(
      agentActivity?.detail?.replace(/\s+/g, " ").trim() ?? "",
      isZh,
    );
    const isGenericThinking =
      !rawDetail ||
      rawDetail === "Thinking" ||
      rawDetail === "Thinking & working…" ||
      rawDetail === "正在思考" ||
      rawDetail === "正在思考与执行…";
    return {
      text:
        (!isGenericThinking ? rawDetail : activeStepTitle) ||
        rawDetail ||
        (agentActivity?.phase === "tooling"
          ? isZh
            ? "正在执行工具"
            : "Running tools"
          : isZh
            ? "正在思考"
            : "Thinking"),
      steps: steps.length > done ? `${done}/${steps.length}` : null,
      planSteps: steps.length > 0 ? steps : undefined,
    };
  }, [agentActivity?.detail, agentActivity?.phase, isZh, transcriptMessages]);

  const activeWaitingRequest = useMemo(
    () => bottomWaitingRequest(waitingRun?.request, blocks),
    [blocks, waitingRun?.request],
  );

  const approvalPreview = useMemo(
    () =>
      activeWaitingRequest?.kind === "approval"
        ? resolveApprovalPromptPreview(activeWaitingRequest, transcriptMessages)
        : null,
    [activeWaitingRequest, transcriptMessages],
  );

  const seatAgent = agents?.find((agent) => agent.id === activeAgentId) ?? null;
  const seatTool = activeThread ? resolveConversationAgent(activeThread) : "terminal";
  const finished = useJustFinished(
    threadKey,
    Boolean(agentActivity?.busy && !agentActivity.sending && !agentActivity.waking),
    Boolean(
      agentActivity?.sending ||
        agentActivity?.stopping ||
        agentActivity?.interruptedAtMs ||
        agentActivity?.sendError ||
        composerValue,
    ),
  );
  const helpersAtWork = workingHelpers(swarmMembers) > 0;
  const hasPendingStructuredQuestion = pendingStructuredQuestions.length > 0;
  const seatState = useMemo((): ChatSeatState | null => {
    if (hasPendingStructuredQuestion || askedMessage || activeWaitingRequest) {
      const kind =
        hasPendingStructuredQuestion || askedMessage
          ? "question"
          : activeWaitingRequest?.kind;
      return {
        pose: "asking",
        text:
          kind === "question"
            ? isZh
              ? "问你一件事"
              : "Has a question"
            : kind === "approval"
              ? isZh
                ? "等你允许"
                : "Needs your OK"
              : isZh
                ? "等你回复"
                : "Waiting for you",
      };
    }
    if (
      reconciling ||
      structuredSessionStatus === "disconnected" ||
      structuredSessionStatus === "error"
    ) {
      return null;
    }
    if (agentActivity?.busy && !agentActivity.sending) {
      return {
        pose: "working",
        ...working,
        startedAtMs: agentActivity.startedAtMs,
      };
    }
    // Its own turn is over, theirs isn't
    if (helpersAtWork) {
      return { pose: "working", text: isZh ? "帮手还在做" : "Helpers are still at it" };
    }
    return finished ? { pose: "done", text: isZh ? "做完了" : "Done" } : null;
  }, [
    activeWaitingRequest,
    agentActivity,
    askedMessage,
    finished,
    hasPendingStructuredQuestion,
    helpersAtWork,
    isZh,
    reconciling,
    structuredSessionStatus,
    working,
  ]);

  const hasSwarmTray = hasSwarmTickerContent(swarmMembers, swarmOverview);
  const hasBgWork = hasBackgroundWorkContent(backgroundWork);
  // Option A: Swarm docks as a sleek 1-line strip inside ComposerCard's tray (no duplicate
  // seat trigger); non-Swarm BackgroundWork embeds directly in the working seat's helpers
  // slot and only falls back to the 1-line tray strip when the main turn is idle.
  const showTrayStrip =
    hasSwarmTray || (hasBgWork && seatState?.pose !== "working");

  const mcpDiagnostic = useMemo(
    () => detectMcpDisconnectError(transcriptMessages, agentActivity?.sendError),
    [agentActivity?.sendError, transcriptMessages],
  );

  return (
    <>
    <div
      ref={paneRef}
      className="@container relative flex h-full min-h-0 flex-row bg-surface font-sans text-foreground"
    >
      <div
        className={cn(
          "flex min-h-0 min-w-0 flex-1 flex-col",
          // Covered by the preview: keep the layout (and scroll position), drop paint and focus
          anySplitArtifactOpen && "@max-[640px]:invisible",
        )}
      >
        {/* Scrollable conversation stream */}
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <div
          ref={scrollRef}
          className="relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-3.5 pt-4 pb-5 sm:px-5 sm:pt-5 sm:pb-7 [overflow-anchor:none]"
          style={{ overflowAnchor: "none" }}
          onScroll={handleScroll}
        >
          <div className="odk-selectable mx-auto flex w-full min-w-0 max-w-[780px] flex-col gap-5">
            {hiddenTurnCount > 0 || earlierMessages !== "none" ? (
              <div className="flex justify-center py-1">
                <Button
                  variant="outline"
                  size="xs"
                  data-testid="chat-load-earlier-turns"
                  className="rounded-full"
                  disabled={hiddenTurnCount === 0 && earlierMessages === "loading"}
                  onClick={handleLoadEarlierTurns}
                >
                  {earlierButtonLabel(hiddenTurnCount, earlierMessages, isZh)}
                </Button>
              </div>
            ) : null}
            {/* Message ids repeat between chats (they are offsets in a file): rows must not
                carry what was opened in one chat into the next */}
            <ChatScrollAnchor
              key={threadKey}
              scrollRef={scrollRef}
              rows={blocks.length > 0 ? visibleBlocks : visibleFallbackMessages}
              seated={seatState !== null}
              askedId={
                pendingStructuredQuestions[0]?.requestId ??
                askedMessage?.id ??
                activeWaitingRequest?.id ??
                null
              }
            >
              {renderedMessages}
            </ChatScrollAnchor>

            {contextResetNotice && contextResetNotice.trim() ? (
              <NoticeBanner
                tone="brand"
                data-testid="chat-context-reset-banner"
                icon={<RotateCcw size={15} className="text-brand" />}
                title={
                  isZh
                    ? "会话上下文已重建"
                    : "Session context was reconstructed"
                }
                description={contextResetNotice.trim()}
                actions={
                  onDismissContextResetNotice ? (
                    <Button
                      variant="ghost"
                      size="xs"
                      data-testid="chat-context-reset-dismiss"
                      onClick={onDismissContextResetNotice}
                    >
                      {isZh ? "知道了" : "Dismiss"}
                    </Button>
                  ) : null
                }
              />
            ) : null}

            {reconciling ? (
              <NoticeBanner
                tone="neutral"
                data-testid="chat-session-reconciling-banner"
                icon={<RefreshCw size={15} className="text-foreground-muted" />}
                title={
                  isZh
                    ? "正在与节点核对最新状态"
                    : "Reconciling session state with node"
                }
                description={
                  isZh
                    ? "连接已恢复，正在同步最新消息与执行结果。"
                    : "Connection restored. Verifying the latest messages and command outcomes."
                }
              />
            ) : null}

            {agentActivity?.sending ? (
              <ChatSendingLine isZh={isZh} />
            ) : !agentActivity?.busy && agentActivity?.interruptedAtMs ? (
              <ChatStoppedLine atMs={agentActivity.interruptedAtMs} isZh={isZh} />
            ) : null}

            {!agentActivity?.sending &&
            !reconciling &&
            (structuredSessionStatus === "disconnected" ||
              structuredSessionStatus === "error") ? (
              <NoticeBanner
                tone={structuredSessionStatus === "error" ? "danger" : "neutral"}
                data-testid="chat-session-interrupted-banner"
                icon={
                  structuredSessionStatus === "error" ? (
                    <AlertTriangle size={15} className="text-danger" />
                  ) : (
                    <WifiOff size={15} className="text-foreground-muted" />
                  )
                }
                title={
                  structuredSessionStatus === "error"
                    ? isZh
                      ? "本轮对话异常中断，可点击继续恢复上下文"
                      : "This turn ended with an error. Continue to resume context."
                    : (() => {
                        const lastBlock = blocks[blocks.length - 1];
                        const interruptedMidTurn = Boolean(
                          lastBlock &&
                            (lastBlock.kind === "tool-group" ||
                              lastBlock.message.id.startsWith("hub-error-")),
                        );
                        return interruptedMidTurn
                          ? isZh
                            ? "连接曾断开，本轮未完整结束（上下文已保留）"
                            : "Session disconnected before this turn finished (context preserved)."
                          : isZh
                            ? "会话连接已断开，发消息或点击继续可重新连接"
                            : "Session disconnected. Send a message or click Continue to reconnect.";
                      })()
                }
                actions={
                  <Button
                    variant="outline"
                    size="xs"
                    data-testid="chat-session-continue-btn"
                    onClick={() => void onSend(isZh ? "继续" : "Continue")}
                  >
                    {isZh ? "继续" : "Continue"}
                  </Button>
                }
              />
            ) : null}

            {openBotAsks.length > 0 ? (
              <div className="flex flex-col gap-2" data-testid="chat-bot-asks">
                <div
                  className="flex items-center justify-between gap-2 rounded-xl border border-border-outline bg-surface px-3 py-2 shadow-2xs"
                  data-testid="chat-bot-asks-bar"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <StatusDot tone="wa" size="xs" />
                    <span className="shrink-0 text-xs font-medium text-foreground">
                      {isZh
                        ? `${openBotAsks.length} 项待确认`
                        : `${openBotAsks.length} pending`}
                    </span>
                    <span className="min-w-0 truncate text-xs text-foreground-secondary">
                      {openBotAsks[0]?.question}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => {
                        if (effectiveBotAsksExpanded) {
                          setBotAsksExpanded(false);
                          if (hasSecretBotAsk) setBotAsksUserCollapsed(true);
                        } else {
                          setBotAsksExpanded(true);
                          setBotAsksUserCollapsed(false);
                        }
                      }}
                      data-testid="chat-bot-asks-toggle"
                    >
                      {effectiveBotAsksExpanded
                        ? isZh
                          ? "收起"
                          : "Collapse"
                        : isZh
                          ? "展开"
                          : "Expand"}
                    </Button>
                    {onSkipAllBotAsks || onSkipBotAsk ? (
                      <Button
                        variant="ghost"
                        size="xs"
                        disabled={answeringBotAskId !== null}
                        onClick={() => {
                          if (onSkipAllBotAsks) {
                            onSkipAllBotAsks(openBotAsks);
                          } else if (onSkipBotAsk && openBotAsks[0]) {
                            onSkipBotAsk(openBotAsks[0]);
                          }
                        }}
                        data-testid="chat-bot-asks-dismiss-all"
                      >
                        {answeringBotAskId === "__all__"
                          ? isZh
                            ? "清理中…"
                            : "Dismissing…"
                          : isZh
                            ? "全部忽略"
                            : "Dismiss all"}
                      </Button>
                    ) : null}
                  </div>
                </div>

                {!effectiveBotAsksExpanded && botAskError ? (
                  <span className="px-1 text-xs text-danger" role="alert">
                    {botAskError}
                  </span>
                ) : null}

                {effectiveBotAsksExpanded
                  ? openBotAsks.map((ask) => (
                      <BotAskCard
                        key={ask.id}
                        ask={ask}
                        isZh={isZh}
                        busy={
                          answeringBotAskId === ask.id ||
                          answeringBotAskId === "__all__"
                        }
                        error={botAskError}
                        fallbackName={activeBotName}
                        testId={`chat-bot-ask-${ask.id}`}
                        onAnswer={onAnswerBotAsk}
                        onFulfillSecret={onFulfillSecretBotAsk}
                        onSkip={onSkipBotAsk}
                      />
                    ))
                  : null}
              </div>
            ) : null}

            {mcpDiagnostic ? (
              <PrecisionMcpErrorCard
                diagnostic={mcpDiagnostic}
                threadId={activeThread?.id ?? null}
                machineId={activeThread?.machineId || null}
                agentKind={activeThread?.agentKind ?? null}
                isZh={isZh}
                onManageMcp={onManageMcp}
                onOpenTerminal={onOpenTerminal}
              />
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
              onClick={scrollToBottom}
            >
              <ArrowDown size={13} strokeWidth={2} />
              <span>{isZh ? "跳至最新" : "Jump to latest"}</span>
            </Button>
          </div>
        ) : null}
      </div>

      <ConsultStatusPill
        terminalId={activeThread?.id ?? null}
        botId={activeAgentId}
        isZh={isZh}
      />

      <PrecisionChatComposer
        onResize={handleComposerResize}
        threadKey={threadKey}
        machineId={machineId}
        displayRef={displayRef}
        isZh={isZh}
        agentBrand={
          activeThread
            ? resolveConversationAgent({
                agentKind: activeThread.agentKind,
                title: activeThread.title,
              })
            : "terminal"
        }
        botSleepState={botSleepState}
        sessionModels={sessionModels}
        sessionUsage={sessionUsage}
        agentActivity={agentActivity}
        structuredSessionStatus={structuredSessionStatus}
        queuedPrompts={queuedPrompts}
        queuePaused={queuePaused}
        onSteerQueuedPrompt={onSteerQueuedPrompt}
        onRemoveQueuedPrompt={onRemoveQueuedPrompt}
        onInterrupt={onInterrupt}
        topStrip={
          showTrayStrip ? (
            <SwarmLiveTicker
              members={swarmMembers}
              overview={swarmOverview}
              backgroundWork={backgroundWork}
              isZh={isZh}
              withSeat={Boolean(seatState)}
              onOpenBoard={() => setSwarmDrawerOpen(true)}
            />
          ) : null
        }
        renderSeat={(stop) =>
          seatState ? (
            <PrecisionChatSeat
              agent={seatAgent}
              tool={seatTool}
              state={seatState}
              helpers={
                !hasSwarmTray && hasBgWork ? (
                  <PrecisionBackgroundWorkTrigger
                    items={backgroundWork}
                    isZh={isZh}
                    onOpenDrawer={() => setSwarmDrawerOpen(true)}
                  />
                ) : null
              }
              action={stop}
              isZh={isZh}
            />
          ) : null
        }
        ask={
          hasPendingStructuredQuestion ? (
            <div
              data-testid="chat-structured-questions"
              className="flex flex-col divide-y divide-border"
            >
              {pendingStructuredQuestions.map((question) => (
                <StructuredQuestionCard
                  key={`${threadKey}:${question.requestId}`}
                  question={question}
                  isZh={isZh}
                  onAnswer={onAnswerStructuredQuestion}
                />
              ))}
            </div>
          ) : askedMessage?.questions ? (
            <PrecisionQuestionCard
              key={askedMessage.id}
              atComposer
              messageId={askedMessage.id}
              questions={askedMessage.questions}
              answeredQuestions={answeredQuestions}
              deliveryError={questionErrorByMsgId?.[askedMessage.id] ?? null}
              onSubmitQuestions={onSubmitQuestions}
            />
          ) : waitingRun && activeWaitingRequest ? (
            <PrecisionRunAsk
              key={activeWaitingRequest.id}
              request={activeWaitingRequest}
              preview={approvalPreview}
              busy={answeringRequestId === activeWaitingRequest.id}
              error={answerRequestError}
              onAnswer={(answer) => onAnswerRunRequest?.(waitingRun, answer)}
              onOpenTerminal={onOpenTerminal}
              isZh={isZh}
            />
          ) : null
        }
        composerValue={composerValue}
        onComposerChange={onComposerChange}
        onSend={handleComposerSend}
        onSteerSend={handleComposerSteerSend}
        onRetrySend={onRetrySend}
        onSwitchModel={onSwitchModel}
        onSwitchEffort={onSwitchEffort}
        onRunSlashCommand={onRunSlashCommand}
        agents={agents}
        activeAgentId={activeAgentId}
        currentSpaceId={currentSpaceId}
        spaceNameById={spaceNameById}
        onDispatchToAgent={onDispatchToAgent}
        attachNotice={attachNotice}
        onAttachNoticeChange={setAttachNotice}
      />
      </div>

      {anySplitArtifactOpen && activeViewerTab ? (
        <div
          data-testid="chat-unified-content-viewer"
          className={cn(
            ARTIFACT_SPLIT_CLASS,
            openArtifactExpanded
              ? "@min-[640px]:w-[70%] @min-[640px]:min-w-[480px]"
              : "@min-[640px]:w-[52%] @min-[640px]:min-w-[380px] @min-[640px]:max-w-[860px]",
          )}
        >
          {viewerHasTabs ? (
            <UnifiedContentViewerBar
              tabs={resolvedViewerTabs}
              activeKey={activeViewerTab.key}
              expanded={openArtifactExpanded}
              isZh={isZh}
              leadingSlot={artifactSwitcher(false)}
              onSelectTab={handleSelectViewerTab}
              onCloseTab={handleCloseViewerTab}
              onToggleExpanded={() => setOpenArtifactExpanded((v) => !v)}
              onCloseAll={handleCloseAllViewerTabs}
            />
          ) : null}

          {activeViewerTab.kind === "file" ? (
            <div
              data-testid="chat-file-viewer-split"
              className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background"
            >
              <React.Suspense fallback={<PaneLoading />}>
                <PrecisionRemoteFilePreview
                  key={activeViewerTab.key}
                  machineId={activeViewerTab.machineId || machineId}
                  path={activeViewerTab.filePath || ""}
                  cwd={activeViewerTab.cwd ?? activeThread?.cwd}
                  galleryPaths={activeViewerTab.galleryPaths}
                  onSelectGalleryPath={(nextPath) =>
                    handleSelectGalleryPath(activeViewerTab, nextPath)
                  }
                  embeddedInTabs
                  onReferenceInChat={handleReferenceFileInChat}
                />
              </React.Suspense>
            </div>
          ) : activeViewerTab.kind === "open-artifact" && activeViewerTab.entityId ? (
            <div
              data-testid="chat-open-artifact-split"
              className="flex min-h-0 flex-1 flex-col overflow-hidden"
            >
              <React.Suspense fallback={<PaneLoading />}>
                <DetailPanel
                  density={viewerDensity}
                  expanded={openArtifactExpanded}
                  {...viewerControls}
                >
                  <OpenArtifactStage
                    artifactId={activeViewerTab.entityId}
                    isZh={isZh}
                    onArtifactUpdated={(updated) => {
                      queryClient.setQueryData<OpenArtifactInfo[]>(
                        ["odk", "open-artifacts"],
                        (prev) =>
                          (prev ?? []).map((a) =>
                            a.id === updated.id ? updated : a,
                          ),
                      );
                    }}
                    onArtifactDeleted={(id) => {
                      queryClient.setQueryData<OpenArtifactInfo[]>(
                        ["odk", "open-artifacts"],
                        (prev) => (prev ?? []).filter((a) => a.id !== id),
                      );
                      handleCloseViewerTab(makeOpenArtifactTabKey(id));
                    }}
                    onSendToAgent={(text) => {
                      void handleComposerSend(text);
                    }}
                  />
                </DetailPanel>
              </React.Suspense>
            </div>
          ) : activeViewerTab.kind === "draft" && activeDraftStage ? (
            <div
              data-testid="chat-draft-artifact-split"
              className="flex min-h-0 flex-1 flex-col overflow-hidden"
            >
              <React.Suspense fallback={<PaneLoading />}>
                <DraftArtifactStage
                  draft={activeDraftStage}
                  isZh={isZh}
                  expanded={openArtifactExpanded}
                  compact={previewCoversChat}
                  activeMachineId={machineId}
                  initialView={activeViewerTab.initialView ?? "preview"}
                  leadingSlot={viewerHasTabs ? undefined : artifactSwitcher(true)}
                  {...viewerControls}
                  onOpenInArtifacts={onOpenDraft}
                  onDraftUpdated={onDraftUpdated}
                  onDraftDeleted={(id) => {
                    onDraftDeleted?.(id);
                    handleCloseViewerTab(makeDraftTabKey(id));
                  }}
                  onSendToAgent={(text) => {
                    void handleComposerSend(text);
                  }}
                />
              </React.Suspense>
            </div>
          ) : activeViewerTab.kind === "database" && activeViewerTab.entityId ? (
            <div
              data-testid="chat-database-artifact-split"
              className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background"
            >
              <React.Suspense fallback={<PaneLoading />}>
                <DetailPanel
                  density={viewerDensity}
                  expanded={openArtifactExpanded}
                  {...viewerControls}
                >
                  <DatabaseView
                    key={activeViewerTab.entityId}
                    dbId={activeViewerTab.entityId}
                    compact={previewCoversChat}
                    onChanged={() => {
                      void queryClient.invalidateQueries({
                        queryKey: ["odk", "draft-databases"],
                      });
                    }}
                  />
                </DetailPanel>
              </React.Suspense>
            </div>
          ) : (
            <div className="flex flex-1 items-center justify-center p-6 text-xs text-foreground-muted">
              {isZh ? "内容不可用或已删除" : "Content unavailable or deleted"}
            </div>
          )}
        </div>
      ) : null}

      {lightboxState ? (
        <MediaLightbox
          open
          items={lightboxState.items}
          activeIndex={lightboxState.index}
          onSelectIndex={(index) =>
            setLightboxState((prev) => (prev ? { ...prev, index } : prev))
          }
          onClose={() => setLightboxState(null)}
          onDockToSide={(item) => {
            const target = lightboxState;
            setLightboxState(null);
            openFileInUnifiedViewer({
              machineId: target.machineId,
              filePath: item.id,
              cwd: target.cwd,
              galleryPaths:
                target.galleryPaths.length > 1
                  ? target.galleryPaths
                  : undefined,
            });
          }}
          isZh={isZh}
          testId="chat-media-lightbox"
        />
      ) : null}

      {readerModalState ? (
        <DocumentReaderModal
          open
          title={
            pathBasename(readerModalState.filePath) || readerModalState.filePath
          }
          subtitle={readerModalState.filePath}
          mode={readerModalState.mode}
          isZh={isZh}
          onClose={() => setReaderModalState(null)}
          onDockToSide={() => {
            const target = readerModalState;
            setReaderModalState(null);
            openFileInUnifiedViewer({
              machineId: target.machineId,
              filePath: target.filePath,
              cwd: target.cwd,
            });
          }}
          testId="chat-document-reader-modal"
        >
          <React.Suspense fallback={<PaneLoading />}>
            <PrecisionRemoteFilePreview
              key={`${readerModalState.machineId}:${readerModalState.filePath}`}
              machineId={readerModalState.machineId}
              path={readerModalState.filePath}
              cwd={readerModalState.cwd}
              embeddedInTabs
              onReferenceInChat={(p) => {
                setReaderModalState(null);
                handleReferenceFileInChat(p);
              }}
            />
          </React.Suspense>
        </DocumentReaderModal>
      ) : null}

      {directDownload ? (
        <div
          data-testid="chat-direct-download-card"
          className="pointer-events-auto absolute right-4 bottom-20 z-30 flex max-w-[min(92%,380px)] flex-col gap-2 rounded-xl border border-border-outline bg-surface px-3.5 py-2.5 text-xs shadow-lg"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              {directDownload.phase === "fetching" ||
              directDownload.phase === "saving" ? (
                <Loader2 size={14} className="shrink-0 animate-spin text-brand" />
              ) : directDownload.phase === "done" ? (
                <Check size={14} className="shrink-0 text-emerald-500" />
              ) : (
                <Download size={14} className="shrink-0 text-danger" />
              )}
              <span
                className="truncate font-medium text-foreground"
                title={directDownload.path}
              >
                {directDownload.fileName}
              </span>
            </div>
            <IconButton
              variant="ghost"
              size="icon-xs"
              aria-label={isZh ? "关闭下载提示" : "Dismiss download"}
              onClick={() => setDirectDownload(null)}
            >
              <X size={13} strokeWidth={1.9} />
            </IconButton>
          </div>
          {directDownload.phase === "fetching" ||
          directDownload.phase === "saving" ? (
            <div className="flex flex-col gap-1.5">
              <span className="text-foreground-muted">
                {directDownload.phase === "saving"
                  ? isZh
                    ? "拉取完成，正在保存到本机…"
                    : "Saving to device…"
                  : directDownload.progress && directDownload.progress.total > 0
                    ? isZh
                      ? `正在下载 ${Math.min(100, Math.round((directDownload.progress.done / directDownload.progress.total) * 100))}%…`
                      : `Downloading ${Math.min(100, Math.round((directDownload.progress.done / directDownload.progress.total) * 100))}%…`
                    : isZh
                      ? "正在从远端机器拉取文件…"
                      : "Fetching file from remote machine…"}
              </span>
              {directDownload.progress && directDownload.progress.total > 0 ? (
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-border-outline">
                  <div
                    className="h-full rounded-full bg-brand transition-[width] duration-150"
                    style={{
                      width: `${Math.min(100, Math.round((directDownload.progress.done / directDownload.progress.total) * 100))}%`,
                    }}
                  />
                </div>
              ) : null}
            </div>
          ) : directDownload.phase === "done" && directDownload.saved ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 flex-1 break-all text-foreground-secondary">
                {isZh
                  ? `已保存到 ${directDownload.saved.location}`
                  : `Saved to ${directDownload.saved.location}`}
              </span>
              {directDownload.saved.open ? (
                <Button
                  variant="default"
                  size="xs"
                  onClick={() => void directDownload.saved?.open?.()}
                >
                  {isZh ? "打开" : "Open"}
                </Button>
              ) : null}
            </div>
          ) : directDownload.error ? (
            <span className="break-words text-danger">
              {directDownload.error}
            </span>
          ) : null}
        </div>
      ) : null}

      {sentPreview ? (
        <React.Suspense fallback={null}>
          <TaskAttachmentPreviewDialog
            open
            onOpenChange={(open) => {
              if (!open) setSentPreview(null);
            }}
            attachments={sentAttachmentPreviewItems(sentPreview.paths)}
            activeIndex={sentPreview.index}
            onSelectIndex={(index) => setSentPreview((prev) => (prev ? { ...prev, index } : prev))}
            resolveBlobUrl={resolveSentAttachment}
            isZh={isZh}
          />
        </React.Suspense>
      ) : null}

      <BotImproveDialog
        open={Boolean(improveTarget)}
        onOpenChange={(open) => {
          if (!open) setImproveTarget(null);
        }}
        messageId={improveTarget?.messageId ?? null}
        messagePreview={improveTarget?.messagePreview ?? ""}
        botId={activeAgentId}
        botName={activeBotName}
        spaceId={resolvedImproveSpaceId}
        isZh={isZh}
        onNotice={(msg) => showNotice(msg)}
      />

      <SwarmBoardDrawer
        open={swarmDrawerOpen}
        onOpenChange={setSwarmDrawerOpen}
        members={swarmMembers}
        overview={swarmOverview}
        backgroundWork={backgroundWork}
        fallbackPlanSteps={working.planSteps}
        isZh={isZh}
      />
    </div>
    </>
  );
}
