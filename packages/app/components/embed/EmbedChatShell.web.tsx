"use client";

import "../PrecisionChatPane.css";
import * as React from "react";
import {
  AlertCircle,
  ArrowUpRight,
  Brain,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  CornerDownRight,
  Download,
  ExternalLink,
  Eye,
  FileText,
  FolderOpen,
  History,
  Image as ImageIcon,
  Lock,
  MessageSquareMore,
  Paperclip,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  Sunset,
  Trash2,
  Upload,
  X,
  ZoomIn,
} from "lucide-react";
import {
  ActionChip,
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FileInput,
  HtmlContent,
  IconButton,
  NoticeBanner,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  Spinner,
  StatusDot,
  Textarea,
  UnstyledAction,
  type StatusDotTone,
} from "@/components/odk-ui";
import { cn } from "@/lib/cn";
import type { MemoryRow } from "@/lib/botDossierApi";
import {
  buildAllowedEmbedOrigins,
  FORBIDDEN_MAGIC_ALL_ID,
  isAllowedEmbedOrigin,
  isReactNativeWebViewHost,
  KITIK_MESSAGE_ID_RE,
  parseEmbedUrlParams,
  parseHostInboundMessage,
  parseNativeHostMessage,
  parseNativeKitikContextMessage,
  resolveInitialParentOrigin,
  sendEmbedAuthExpired,
  sendEmbedCustomerAccessExpired,
  sendEmbedNavigate,
  sendEmbedQueryStatus,
  sendEmbedReady,
  stripEmbedCodeFromUrl,
  type EmbedQueryStatusEntity,
  type EmbedScopeType,
  type EmbedThemePreference,
  type HostEntityStatusEntry,
  type HostInboundMessage,
  type KitikContextMessage,
  type ParsedKitikUri,
} from "@/lib/embedBridge";
import {
  buildFallbackBriefingBlock,
  collectQueryStatusEntities,
  mergeHostStatusMap,
  resolveCardNavigateInput,
  resolveCardOverlayState,
  splitMessageWithOffdeskCards,
  type OffdeskCardItem,
  type OffdeskCardPriority,
  type OffdeskCardsBlock,
} from "@/lib/embedCards";
import {
  cancelEmbedSession,
  createEmbedConsult,
  EmbedApiError,
  fetchEmbedOutputBlob,
  fetchEmbedSessionEvents,
  fileToBase64,
  getEmbedToken,
  getKitikAuthStatus,
  isCustomerAccessExpiredError,
  listEmbedConsults,
  listEmbedConsultTargets,
  listEmbedOutputs,
  listEmbedWorkspaceHistory,
  onEmbedAuthExpired,
  redeemEmbedSsoCode,
  resolveEmbedSession,
  sendEmbedTurn,
  startKitikAuth,
  subscribeEmbedEvents,
  triggerBlobDownload,
  triggerEmbedWorkspaceRun,
  uploadEmbedFile,
  type EmbedConsultationDto,
  type EmbedConsultTarget,
  type EmbedOutputFile,
  type EmbedSequencedEvent,
  type EmbedWorkspaceHistoryItem,
  type EmbedWorkspaceRunDto,
  type KitikAuthStatusResponse,
  type PeerSessionSummary,
} from "@/lib/embedChatApi";
import {
  buildEmbedChatItems,
  formatEmbedFileSize,
  isEmbedImageOutput,
  splitMarkdownCodeBlocks,
  type EmbedChatItem,
  type EmbedToolStep,
} from "@/lib/embedTranscript";
import { summarizeEmbedToolSteps } from "@/lib/embedToolProgress";
import {
  EmbedOutputBlobCache,
  extractEmbedOutputImageNamesFromHtml,
  replaceEmbedOutputImagesInHtml,
  replaceEmbedOutputLinksInHtml,
  resolveEmbedOutputName,
  splitProseWithEmbedOutputImages,
  type EmbedOutputsImageResolver,
  type ResolvedEmbedOutputImage,
} from "@/lib/embedOutputImages";
import { renderSafeMarkdownHtml } from "@/lib/precisionChatMarkdown";
import { useTheme } from "@/lib/theme";
import { parseTheme } from "@/lib/themes";
import { MediaLightbox, type MediaLightboxItem } from "@/components/MediaLightbox.web";

interface EmbedCustomerContext {
  scopeType: EmbedScopeType;
  customerId: string;
  customerName?: string;
  entityType?: string;
  entityId?: string;
  partitionKey?: string;
  businessTimezone?: string;
  threadId?: string;
  channel?: string;
}

interface UploadedChip {
  id: string;
  filename: string;
  path: string;
  size: number;
}

interface LightboxPreview {
  outputName: string;
  name: string;
  downloadName: string;
  url?: string;
  blob?: Blob;
}

export interface PendingContinueFromPeer {
  sessionId: string;
  displayName: string;
}

export type ActiveEmbedSessionView =
  | { mode: "own" }
  | { mode: "peer"; peerSessionId: string };

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  return false;
}

function buildPastedFileName(file: File, index: number): string {
  const existing = file.name?.trim();
  if (existing && existing !== "image.png") return existing;
  const ext = file.type?.split("/")[1]?.replace(/[^a-z0-9]/gi, "") || "png";
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `paste-${stamp}-${index + 1}.${ext}`;
}

export const EMBED_ASSISTANT_MESSAGE_CLASS = "min-w-0 w-full py-1";

/**
 * Compute the highest `seq` actually loaded in `events`.
 * Intentionally does NOT seed from `res.lastSeq` so that if an initial page was
 * truncated (e.g. >500 raw events), SSE replay starts right after the last
 * loaded event and never skips the unreturned tail.
 */
export function computeHighestLoadedSeq(
  events: readonly EmbedSequencedEvent[],
): number {
  let max = 0;
  for (const item of events) {
    if (Number.isFinite(item.seq) && item.seq > max) {
      max = item.seq;
    }
  }
  return max;
}

export interface InterruptedTurnState {
  lastUserText: string;
  reason: string | null;
  hasToolSteps: boolean;
}

const ACTIVE_EMBED_STATUSES = new Set([
  "working",
  "running",
  "thinking",
  "starting",
  "connecting",
  "loading",
]);

/**
 * Detect a turn that ended mid-flight (e.g. Hub restart / process crash / disconnect)
 * without emitting `turn_ended` or producing an assistant reply, so the UI never
 * shows green "就绪" + blank space after tool steps or a user question.
 */
export function detectInterruptedTurn(
  events: readonly EmbedSequencedEvent[],
  status: string,
): InterruptedTurnState | null {
  if (ACTIVE_EMBED_STATUSES.has(status) || events.length === 0) {
    return null;
  }
  let lastUserIndex = -1;
  let lastUserText = "";
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const ev = events[i].event;
    if (ev.type === "user_message") {
      lastUserIndex = i;
      lastUserText = ev.text;
      break;
    }
  }
  if (lastUserIndex === -1) {
    return null;
  }

  let hasTurnEnded = false;
  let hasAssistantText = false;
  let hasToolSteps = false;
  let lastErrorMessage: string | null = null;
  for (let i = lastUserIndex + 1; i < events.length; i += 1) {
    const ev = events[i].event;
    if (ev.type === "turn_ended") {
      hasTurnEnded = true;
    } else if (ev.type === "agent_message_chunk" && ev.text.trim().length > 0) {
      hasAssistantText = true;
    } else if (ev.type === "tool_call" || ev.type === "tool_call_update") {
      hasToolSteps = true;
    } else if (ev.type === "error") {
      lastErrorMessage = ev.message;
    }
  }

  if (hasTurnEnded || hasAssistantText) {
    return null;
  }
  return {
    lastUserText,
    reason: lastErrorMessage,
    hasToolSteps,
  };
}

export function resolveEmbedCustomerLabel(
  contextCustomerName?: string | null,
  resolvedCustomerName?: string | null,
  customerId?: string | null,
): string {
  return (
    contextCustomerName?.trim() ||
    resolvedCustomerName?.trim() ||
    customerId?.trim() ||
    "未选择客户"
  );
}

export function resolveStatusIndicator(
  status: string,
  authExpired: boolean,
  hasError = false,
  interrupted = false,
): { tone: StatusDotTone; label: string } {
  if (authExpired) return { tone: "err", label: "会话已过期" };
  switch (status) {
    case "working":
    case "running":
    case "thinking":
    case "starting":
      return { tone: "run", label: "思考中" };
    case "error":
    case "failed":
      return { tone: "err", label: "异常" };
    case "disconnected":
      if (interrupted) return { tone: "err", label: "生成中断" };
      return hasError
        ? { tone: "err", label: "已断开" }
        : { tone: "ok", label: "就绪" };
    case "connecting":
    case "loading":
      return { tone: "wa", label: "连接中" };
    case "idle":
    case "ready":
      if (interrupted) return { tone: "err", label: "生成中断" };
      return { tone: "ok", label: "就绪" };
    default:
      return { tone: "idle", label: status || "等待客户上下文" };
  }
}

export function computeOwnTurnCount(
  events: readonly EmbedSequencedEvent[],
): number {
  let count = 0;
  for (const item of events) {
    if (item.event.type === "user_message") {
      count += 1;
    }
  }
  return count;
}

export function resolveDefaultActiveView(
  ownEvents: readonly EmbedSequencedEvent[],
  peerSessions: readonly PeerSessionSummary[],
  options: { forceNew?: boolean } = {},
): ActiveEmbedSessionView {
  if (options.forceNew) {
    return { mode: "own" };
  }
  if (ownEvents.length === 0 && peerSessions.length > 0) {
    return { mode: "peer", peerSessionId: peerSessions[0].sessionId };
  }
  return { mode: "own" };
}

export const EMBED_NEAR_BOTTOM_THRESHOLD_PX = 96;

export interface EmbedScrollMetrics {
  scrollHeight: number;
  scrollTop: number;
  clientHeight: number;
}

export interface EmbedScrollControllerState {
  conversationKey: string | null;
  pendingInstantBottom: boolean;
  isNearBottom: boolean;
  forceScrollBottom: boolean;
  lastEventCount: number;
  lastEventSeq: number;
}

export type EmbedScrollAction = "none" | "instant" | "follow";

export interface EmbedScrollRenderSnapshot {
  conversationKey: string;
  eventCount: number;
  lastEventSeq: number;
  isLoading: boolean;
}

export interface EmbedScrollContainerLike {
  scrollTop: number;
  scrollHeight: number;
  clientHeight?: number;
  style?: {
    scrollBehavior?: string;
  };
}

export interface EmbedScrollAnchorLike {
  scrollIntoView: (options?: ScrollIntoViewOptions) => void;
}

export function buildEmbedScrollConversationKey(params: {
  customerId: string | null;
  viewedSessionId: string | null;
  activePeerSessionId: string | null;
}): string {
  return `${params.customerId ?? ""}::${params.viewedSessionId ?? ""}::${params.activePeerSessionId ?? ""}`;
}

export function isEmbedScrollNearBottom(
  metrics: EmbedScrollMetrics,
  thresholdPx: number = EMBED_NEAR_BOTTOM_THRESHOLD_PX,
): boolean {
  const distanceFromBottom =
    metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight;
  return distanceFromBottom <= thresholdPx;
}

export function createInitialEmbedScrollState(): EmbedScrollControllerState {
  return {
    conversationKey: null,
    pendingInstantBottom: true,
    isNearBottom: true,
    forceScrollBottom: false,
    lastEventCount: 0,
    lastEventSeq: 0,
  };
}

export function markEmbedUserSentMessage(
  state: EmbedScrollControllerState,
): EmbedScrollControllerState {
  return {
    ...state,
    isNearBottom: true,
    forceScrollBottom: true,
  };
}

export function updateEmbedScrollNearBottom(
  state: EmbedScrollControllerState,
  metrics: EmbedScrollMetrics,
  thresholdPx: number = EMBED_NEAR_BOTTOM_THRESHOLD_PX,
): EmbedScrollControllerState {
  const nearBottom = isEmbedScrollNearBottom(metrics, thresholdPx);
  if (nearBottom === state.isNearBottom) {
    return state;
  }
  return {
    ...state,
    isNearBottom: nearBottom,
  };
}

/**
 * Pure scroll decision reducer evaluated before paint in `useLayoutEffect`:
 * - On first mount, customer/session/peer switch, or loading state:
 *   arms `pendingInstantBottom = true` and resets `isNearBottom = true`.
 *   Stays armed across async `0 -> N` hydration until non-empty events render,
 *   then emits `"instant"` (never smooth scroll).
 * - On same-session updates:
 *   emits `"follow"` only when the user just sent a message (`forceScrollBottom`)
 *   or is near the bottom (`isNearBottom`) and new events arrived.
 *   Never yanks the scroll position when the user scrolled up to read history.
 */
export function resolveEmbedScrollTransition(
  prev: EmbedScrollControllerState,
  snapshot: EmbedScrollRenderSnapshot,
): {
  nextState: EmbedScrollControllerState;
  action: EmbedScrollAction;
} {
  const conversationChanged = prev.conversationKey !== snapshot.conversationKey;

  const pendingInstantBottom = conversationChanged
    ? true
    : prev.pendingInstantBottom;
  const isNearBottom = conversationChanged ? true : prev.isNearBottom;
  const forceScrollBottom = conversationChanged ? false : prev.forceScrollBottom;

  if (snapshot.isLoading) {
    return {
      nextState: {
        conversationKey: snapshot.conversationKey,
        pendingInstantBottom: true,
        isNearBottom: true,
        forceScrollBottom,
        lastEventCount: 0,
        lastEventSeq: 0,
      },
      action: "none",
    };
  }

  if (pendingInstantBottom) {
    if (snapshot.eventCount > 0) {
      return {
        nextState: {
          conversationKey: snapshot.conversationKey,
          pendingInstantBottom: false,
          isNearBottom: true,
          forceScrollBottom: false,
          lastEventCount: snapshot.eventCount,
          lastEventSeq: snapshot.lastEventSeq,
        },
        action: "instant",
      };
    }
    return {
      nextState: {
        conversationKey: snapshot.conversationKey,
        pendingInstantBottom: true,
        isNearBottom: true,
        forceScrollBottom,
        lastEventCount: snapshot.eventCount,
        lastEventSeq: snapshot.lastEventSeq,
      },
      action: "none",
    };
  }

  if (forceScrollBottom) {
    return {
      nextState: {
        conversationKey: snapshot.conversationKey,
        pendingInstantBottom: false,
        isNearBottom: true,
        forceScrollBottom: false,
        lastEventCount: snapshot.eventCount,
        lastEventSeq: snapshot.lastEventSeq,
      },
      action: "follow",
    };
  }

  const hasNewEvents =
    snapshot.eventCount > prev.lastEventCount ||
    snapshot.lastEventSeq > prev.lastEventSeq;

  if (hasNewEvents && isNearBottom) {
    return {
      nextState: {
        conversationKey: snapshot.conversationKey,
        pendingInstantBottom: false,
        isNearBottom: true,
        forceScrollBottom: false,
        lastEventCount: snapshot.eventCount,
        lastEventSeq: snapshot.lastEventSeq,
      },
      action: "follow",
    };
  }

  return {
    nextState: {
      conversationKey: snapshot.conversationKey,
      pendingInstantBottom: false,
      isNearBottom,
      forceScrollBottom: false,
      lastEventCount: snapshot.eventCount,
      lastEventSeq: snapshot.lastEventSeq,
    },
    action: "none",
  };
}

/**
 * Snap the embed chat scroll container to the bottom instantaneously.
 * Temporarily overrides `scrollBehavior` to `"auto"` so CSS `scroll-behavior: smooth`
 * can never animate an initial/switch scroll from top to bottom.
 */
export function performEmbedStreamScrollToBottom(
  container: EmbedScrollContainerLike | null,
  endAnchor: EmbedScrollAnchorLike | null,
): void {
  if (container) {
    const prevBehavior = container.style?.scrollBehavior;
    if (container.style) {
      container.style.scrollBehavior = "auto";
    }
    container.scrollTop = container.scrollHeight;
    if (container.style && prevBehavior !== undefined) {
      container.style.scrollBehavior = prevBehavior;
    }
    return;
  }
  endAnchor?.scrollIntoView({ behavior: "instant", block: "end" });
}

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? React.useLayoutEffect : React.useEffect;

export function isPeerSessionWorking(
  peer: Pick<PeerSessionSummary, "status">,
): boolean {
  return (
    peer.status === "working" ||
    peer.status === "running" ||
    peer.status === "thinking"
  );
}

export function isPeerSessionNewer(
  peer: Pick<PeerSessionSummary, "lastTurnAt">,
  ownLastActivityAt: number | null,
  viewedAt?: number | null,
): boolean {
  if (peer.lastTurnAt == null) return false;
  if (viewedAt != null && peer.lastTurnAt <= viewedAt) return false;
  if (ownLastActivityAt == null) return false;
  return peer.lastTurnAt > ownLastActivityAt;
}

export function PeerSessionSwitcherBar({
  peerSessions,
  activePeerSessionId,
  ownTurnCount,
  ownLastActivityAt,
  viewedPeerAt,
  onSelectOwn,
  onSelectPeer,
}: {
  peerSessions: readonly PeerSessionSummary[];
  activePeerSessionId: string | null;
  ownTurnCount: number;
  ownLastActivityAt: number | null;
  viewedPeerAt?: Readonly<Record<string, number>>;
  onSelectOwn: () => void;
  onSelectPeer: (peer: PeerSessionSummary) => void;
}): React.ReactElement | null {
  if (peerSessions.length === 0) return null;
  const ownActive = activePeerSessionId === null;

  return (
    <div
      data-testid="embed-peer-switcher"
      role="tablist"
      aria-label="客户会话切换"
      className="scrollbar-hidden flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border-outline bg-background-secondary/50 px-3 py-1.5"
    >
      <ActionChip
        role="tab"
        aria-selected={ownActive}
        active={ownActive}
        data-testid="embed-switcher-own"
        onClick={onSelectOwn}
        className="h-6 shrink-0 px-2.5 text-[11px] whitespace-nowrap"
      >
        <span>我的对话</span>
        {ownTurnCount > 0 ? (
          <span className="text-[10px] text-foreground-muted">
            · {ownTurnCount}轮
          </span>
        ) : null}
      </ActionChip>
      {peerSessions.map((peer) => {
        const selected = activePeerSessionId === peer.sessionId;
        const working = isPeerSessionWorking(peer);
        const hasNewer =
          !selected &&
          isPeerSessionNewer(
            peer,
            ownLastActivityAt,
            viewedPeerAt?.[peer.sessionId],
          );
        return (
          <ActionChip
            key={peer.sessionId}
            role="tab"
            aria-selected={selected}
            active={selected}
            data-testid={`embed-switcher-peer-${peer.sessionId}`}
            onClick={() => onSelectPeer(peer)}
            className="h-6 shrink-0 px-2.5 text-[11px] whitespace-nowrap"
          >
            {working ? (
              <span
                data-testid={`embed-peer-working-dot-${peer.sessionId}`}
                className="inline-block size-1.5 shrink-0 animate-pulse rounded-full bg-success"
                aria-hidden="true"
              />
            ) : hasNewer ? (
              <span
                data-testid={`embed-peer-newer-dot-${peer.sessionId}`}
                className="inline-block size-1.5 shrink-0 rounded-full bg-brand"
                aria-hidden="true"
              />
            ) : null}
            <span className="max-w-[110px] truncate">{peer.displayName}</span>
            <span className="text-[10px] text-foreground-muted">
              · {peer.turnCount}轮
            </span>
          </ActionChip>
        );
      })}
    </div>
  );
}

export function PeerReadOnlyBanner({
  peer,
  accessExpired,
  onContinue,
}: {
  peer: Pick<PeerSessionSummary, "sessionId" | "displayName">;
  accessExpired: boolean;
  onContinue: () => void;
}): React.ReactElement {
  return (
    <div className="shrink-0 px-3 pt-2">
      <NoticeBanner
        data-testid="embed-peer-readonly-banner"
        tone={accessExpired ? "danger" : "neutral"}
        icon={<Eye className="size-3.5 text-foreground-muted" />}
        title={
          accessExpired
            ? `访问 ${peer.displayName} 的对话凭证已过期`
            : `正在查看 ${peer.displayName} 的对话（只读）`
        }
        description={
          accessExpired
            ? "已通知父页面刷新访问凭证，刷新后将自动恢复查看。"
            : undefined
        }
        actions={
          <Button
            type="button"
            variant="primary"
            size="xs"
            data-testid="embed-peer-banner-continue-btn"
            onClick={onContinue}
            className="gap-1"
          >
            <CornerDownRight className="size-3" />
            <span>基于此对话继续</span>
          </Button>
        }
      />
    </div>
  );
}

export function PeerReadOnlyFooter({
  onSwitchToOwn,
  onContinue,
}: {
  onSwitchToOwn: () => void;
  onContinue: () => void;
}): React.ReactElement {
  return (
    <footer
      data-testid="embed-peer-readonly-footer"
      className="shrink-0 border-t border-border-outline bg-background-secondary/80 px-3 py-2.5"
    >
      <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-foreground-muted">
          同事会话仅限只读查看，继续跟进将在你的独立会话中进行
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="xs"
            data-testid="embed-peer-footer-back-btn"
            onClick={onSwitchToOwn}
          >
            切回我的对话
          </Button>
          <Button
            type="button"
            variant="primary"
            size="xs"
            data-testid="embed-peer-footer-continue-btn"
            onClick={onContinue}
            className="gap-1"
          >
            <CornerDownRight className="size-3" />
            <span>基于此对话继续</span>
          </Button>
        </div>
      </div>
    </footer>
  );
}

export function ContinueContextChip({
  pending,
  onDismiss,
}: {
  pending: PendingContinueFromPeer;
  onDismiss: () => void;
}): React.ReactElement {
  return (
    <div
      data-testid="embed-continue-context-chip"
      className="flex max-w-full items-center gap-1.5 self-start rounded-full border border-border-outline bg-surface py-1 pr-1 pl-2.5 text-xs text-foreground"
    >
      <CornerDownRight className="size-3 shrink-0 text-brand" />
      <span className="min-w-0 truncate">
        将附带 {pending.displayName} 的最近 3 轮对话作为参考
      </span>
      <IconButton
        aria-label="取消附带同事对话参考"
        variant="ghost"
        size="icon-xs"
        data-testid="embed-continue-context-dismiss"
        className="size-4 shrink-0"
        onClick={onDismiss}
      >
        <X className="size-3" />
      </IconButton>
    </div>
  );
}

const CodeBlockCard = React.memo(function CodeBlockCard({
  lang,
  code,
}: {
  lang: string;
  code: string;
}) {
  const [copied, setCopied] = React.useState(false);

  const handleCopy = React.useCallback(async () => {
    const ok = await copyTextToClipboard(code);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  }, [code]);

  return (
    <div className="my-2 overflow-hidden rounded-lg border border-border-outline bg-background-secondary">
      <div className="flex items-center justify-between gap-2 border-b border-border-outline bg-surface px-3 py-1.5">
        <span className="font-mono text-[11px] font-medium text-foreground-muted">
          {lang || "code"}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => void handleCopy()}
          aria-label="复制代码块"
          className="h-6 gap-1 px-2 text-[11px]"
        >
          {copied ? (
            <>
              <Check className="size-3 text-success" />
              <span>已复制</span>
            </>
          ) : (
            <>
              <Copy className="size-3" />
              <span>复制</span>
            </>
          )}
        </Button>
      </div>
      <pre className="m-0 overflow-x-auto p-3 font-mono text-xs leading-relaxed text-foreground">
        <code>{code}</code>
      </pre>
    </div>
  );
});

export interface AssistantMarkdownContentProps {
  text: string;
  /** Optional embed outputs resolver for inline authenticated output images. */
  embedOutputsResolver?: EmbedOutputsImageResolver;
  /** Optional callback when a valid `kitik://message/<id>` or `kitik://customer/<id>` pill is clicked. */
  onKitikNavigate?: (target: ParsedKitikUri) => void;
  /** Optional live status overlay map from `host:status_result` (never mutates message content). */
  hostStatusMap?: Readonly<Record<string, HostEntityStatusEntry>>;
  /** Optional callback when an `offdesk-cards` item action button is clicked. */
  onCardNavigate?: (item: OffdeskCardItem) => void;
  /** Optional retry callback for fallback briefing cards. */
  onRetryBriefing?: () => void;
}

const CARD_PRIORITY_BADGE_CLASS: Record<OffdeskCardPriority, string> = {
  P0: "border-danger/30 bg-danger/10 text-danger",
  P1: "border-warning/30 bg-warning/10 text-warning",
  P2: "border-brand/30 bg-brand/10 text-brand",
  P3: "border-border-outline bg-background-secondary text-foreground-muted",
};

function resolveCardsKindLabel(kind: string): string {
  switch (kind) {
    case "morning_briefing":
      return "今日晨报";
    case "evening_summary":
      return "日终总结";
    case "query_result":
      return "查询结果";
    default:
      return kind;
  }
}

export interface OffdeskCardsBlockViewProps {
  block: OffdeskCardsBlock;
  hostStatusMap?: Readonly<Record<string, HostEntityStatusEntry>>;
  onNavigate?: (item: OffdeskCardItem) => void;
  onRetry?: () => void;
}

export const OffdeskCardsBlockView = React.memo(function OffdeskCardsBlockView({
  block,
  hostStatusMap = {},
  onNavigate,
  onRetry,
}: OffdeskCardsBlockViewProps): React.ReactElement {
  const kindLabel = resolveCardsKindLabel(block.kind);
  const totalOmitted = React.useMemo(() => {
    if (!block.summary?.omittedByPriority) return 0;
    return Object.values(block.summary.omittedByPriority).reduce(
      (sum, count) => sum + (Number.isFinite(count) ? count : 0),
      0,
    );
  }, [block.summary]);

  if (block.isFallback) {
    return (
      <div
        data-testid="embed-cards-fallback"
        className="my-1.5 flex flex-col gap-2 rounded-xl border border-border-outline bg-surface p-3"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <Sparkles className="size-3.5 text-brand" />
            <span>{kindLabel}</span>
          </div>
          <Badge variant="neutral" size="sm">
            兜底视图
          </Badge>
        </div>
        <p className="m-0 text-xs leading-relaxed text-foreground-secondary">
          {block.fallbackReason ||
            "今日晨报暂未自动生成，你可以直接输入问题查询待处理事项，或稍后重试。"}
        </p>
        {onRetry ? (
          <div className="flex items-center gap-2 pt-0.5">
            <Button
              type="button"
              variant="outline"
              size="xs"
              data-testid="embed-cards-fallback-retry"
              onClick={onRetry}
              className="gap-1"
            >
              <RefreshCw className="size-3" />
              <span>重新生成晨报</span>
            </Button>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div
      data-testid="embed-cards-block"
      data-cards-kind={block.kind}
      className="my-1.5 flex flex-col gap-2 rounded-xl border border-border-outline bg-surface p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
          <Sparkles className="size-3.5 text-brand" />
          <span>{kindLabel}</span>
          {block.summary?.totalAuthorized !== undefined ? (
            <span className="font-normal text-foreground-muted">
              · 共 {block.summary.totalAuthorized} 项
            </span>
          ) : null}
        </div>
        {block.snapshotAt ? (
          <span
            data-testid="embed-cards-snapshot"
            className="font-mono text-[10px] text-foreground-muted"
          >
            {block.snapshotAt}
          </span>
        ) : null}
      </div>

      {block.items.length === 0 ? (
        <div
          data-testid="embed-cards-empty"
          className="rounded-lg border border-dashed border-border-outline bg-background-secondary/50 px-3 py-4 text-center text-xs text-foreground-muted"
        >
          当前暂无待处理事项。
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {block.items.map((item, idx) => {
            const overlay = resolveCardOverlayState(item, hostStatusMap);
            const cardKey = `${item.entityType}:${item.entityId}:${idx}`;

            if (overlay.masked) {
              return (
                <div
                  key={cardKey}
                  data-testid={`embed-card-item-${item.entityId}`}
                  data-card-state="unavailable"
                  data-card-masked="true"
                  className="flex items-center justify-between gap-2 rounded-lg border border-border-outline bg-background-secondary/60 px-3 py-2.5 opacity-75"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      data-testid="embed-card-priority"
                      className={cn(
                        "inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold",
                        CARD_PRIORITY_BADGE_CLASS[item.priority],
                      )}
                    >
                      {item.priority}
                    </span>
                    <Lock className="size-3.5 shrink-0 text-foreground-muted" />
                    <span
                      data-testid="embed-card-status-unavailable"
                      className="truncate text-xs text-foreground-muted"
                    >
                      {overlay.label || "无权查看或已变更"}
                    </span>
                  </div>
                </div>
              );
            }

            return (
              <div
                key={cardKey}
                data-testid={`embed-card-item-${item.entityId}`}
                data-card-state={overlay.state}
                className={cn(
                  "flex flex-col gap-1.5 rounded-lg border border-border-outline bg-background px-3 py-2.5 transition-opacity",
                  overlay.muted && "opacity-70",
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span
                      data-testid="embed-card-priority"
                      className={cn(
                        "inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold",
                        CARD_PRIORITY_BADGE_CLASS[item.priority],
                      )}
                    >
                      {item.priority}
                    </span>
                    <span className="min-w-0 truncate text-xs font-semibold text-foreground">
                      {item.title}
                    </span>
                    {item.subtitle ? (
                      <span className="truncate text-[11px] text-foreground-muted">
                        · {item.subtitle}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {overlay.state === "done" ? (
                      <span
                        data-testid="embed-card-status-done"
                        className="inline-flex items-center gap-0.5 rounded-full border border-success/30 bg-success/10 px-2 py-0.5 text-[10px] font-medium text-success"
                      >
                        {overlay.label || "✅ 已处理"}
                      </span>
                    ) : overlay.state === "reopened" ? (
                      <span
                        data-testid="embed-card-status-reopened"
                        className="inline-flex items-center gap-0.5 rounded-full border border-warning/30 bg-warning/10 px-2 py-0.5 text-[10px] font-medium text-warning"
                      >
                        {overlay.label || "有新消息"}
                      </span>
                    ) : null}
                  </div>
                </div>

                {item.reason ? (
                  <p className="m-0 text-xs leading-relaxed text-foreground-secondary">
                    {item.reason}
                  </p>
                ) : null}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  {item.nextStep ? (
                    <span className="min-w-0 flex-1 text-[11px] text-foreground-muted">
                      下一步：{item.nextStep}
                    </span>
                  ) : (
                    <span className="flex-1" />
                  )}
                  {overlay.navigable ? (
                    <Button
                      type="button"
                      variant={overlay.state === "done" ? "outline" : "primary"}
                      size="xs"
                      data-testid="embed-card-action-btn"
                      onClick={() => onNavigate?.(item)}
                      className="h-6 shrink-0 gap-1 px-2 text-[11px]"
                    >
                      <span>{item.actionLabel ?? "去处理 →"}</span>
                      {!item.actionLabel?.includes("→") ? (
                        <ArrowUpRight className="size-3" />
                      ) : null}
                    </Button>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {totalOmitted > 0 ? (
        <div className="text-[11px] text-foreground-muted">
          另有 {totalOmitted} 项低优先级事项已折叠，可直接在下方提问查看。
        </div>
      ) : null}
    </div>
  );
});

export function shouldAutoTriggerMorningBriefing(params: {
  scopeType: EmbedScopeType;
  sessionId: string | null;
  partitionKey: string | null;
  isViewingToday: boolean;
  runs: readonly EmbedWorkspaceRunDto[];
  eventCount: number;
  attemptedKeys: ReadonlySet<string>;
}): boolean {
  if (params.scopeType !== "workspace") return false;
  if (!params.isViewingToday) return false;
  if (!params.sessionId || !params.partitionKey) return false;
  if (params.eventCount > 0) return false;
  if (params.runs.some((run) => run.kind === "morning_briefing")) return false;
  const key = `${params.sessionId}:${params.partitionKey}`;
  if (params.attemptedKeys.has(key)) return false;
  return true;
}

export interface WorkspaceHistoryPanelProps {
  items: readonly EmbedWorkspaceHistoryItem[];
  activePartitionKey: string | null;
  todayPartitionKey?: string | null;
  loading: boolean;
  variant: "desktop" | "mobile";
  onSelectPartition: (partitionKey: string) => void;
  onRefresh: () => void;
}

export function WorkspaceHistoryPanel({
  items,
  activePartitionKey,
  todayPartitionKey,
  loading,
  variant,
  onSelectPartition,
  onRefresh,
}: WorkspaceHistoryPanelProps): React.ReactElement {
  const isDesktop = variant === "desktop";
  return (
    <aside
      data-testid={
        isDesktop
          ? "embed-workspace-history-desktop"
          : "embed-workspace-history-mobile"
      }
      aria-label="每日工作区历史"
      className={
        isDesktop
          ? "hidden w-56 shrink-0 flex-col border-r border-border-outline bg-background-secondary/40 md:flex"
          : "flex max-h-56 shrink-0 flex-col border-b border-border-outline bg-background-secondary/60 md:hidden"
      }
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-outline px-3 py-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
          <Calendar className="size-3.5 text-foreground-muted" />
          <span>每日记录</span>
        </span>
        <IconButton
          aria-label="刷新工作区历史"
          variant="ghost"
          size="icon-xs"
          disabled={loading}
          data-testid="embed-workspace-history-refresh"
          onClick={onRefresh}
        >
          {loading ? (
            <Spinner className="size-3" />
          ) : (
            <RefreshCw className="size-3" />
          )}
        </IconButton>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2">
        {loading && items.length === 0 ? (
          <div className="flex items-center gap-1.5 px-2 py-3 text-xs text-foreground-muted">
            <Spinner className="size-3" />
            <span>加载历史…</span>
          </div>
        ) : items.length === 0 ? (
          <div
            data-testid="embed-workspace-history-empty"
            className="px-2 py-3 text-center text-xs text-foreground-muted"
          >
            暂无历史记录
          </div>
        ) : (
          items.map((item) => {
            const active = activePartitionKey === item.partitionKey;
            const isToday =
              todayPartitionKey !== undefined &&
              todayPartitionKey !== null &&
              item.partitionKey === todayPartitionKey;
            return (
              <UnstyledAction
                key={`${item.partitionKey}-${item.sessionId}`}
                data-testid={`embed-workspace-history-item-${item.partitionKey}`}
                aria-current={active ? "page" : undefined}
                onClick={() => onSelectPartition(item.partitionKey)}
                className={cn(
                  "flex w-full cursor-pointer flex-col gap-1 rounded-lg border px-2.5 py-2 text-left transition-colors",
                  active
                    ? "border-brand/40 bg-brand/8 text-foreground"
                    : "border-transparent bg-transparent text-foreground-secondary hover:border-border-outline hover:bg-surface",
                )}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="font-mono text-xs font-medium">
                    {item.partitionKey}
                  </span>
                  {isToday ? (
                    <Badge variant="brand" size="sm">
                      今日
                    </Badge>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-foreground-muted">
                  {item.hasMorningBriefing ? <span>晨报</span> : null}
                  {item.hasEveningSummary ? <span>· 日终</span> : null}
                  <span>{item.turnCount} 轮对话</span>
                </div>
              </UnstyledAction>
            );
          })
        )}
      </div>
    </aside>
  );
}

/**
 * Inspect a DOM click target (or its ancestor) for a validated
 * `data-testid="embed-kitik-jump-link"` or `data-testid="embed-kitik-customer-link"`
 * pill button and return its structured Kitik navigation payload, or `null` if invalid.
 */
export function extractKitikNavigateFromElement(
  target: EventTarget | null,
): ParsedKitikUri | null {
  const el = target as {
    closest?: (selector: string) => { getAttribute: (name: string) => string | null } | null;
  } | null;
  const button =
    el?.closest?.('[data-testid="embed-kitik-customer-link"]') ??
    el?.closest?.('[data-testid="embed-kitik-jump-link"]') ??
    null;
  if (!button) return null;

  const channel = button.getAttribute("data-channel")?.trim() || undefined;
  const threadId = button.getAttribute("data-thread-id")?.trim() || undefined;

  const customerId = button.getAttribute("data-customer-id")?.trim() ?? "";
  if (customerId) {
    if (
      customerId === FORBIDDEN_MAGIC_ALL_ID ||
      !KITIK_MESSAGE_ID_RE.test(customerId)
    ) {
      return null;
    }
    return {
      target: "customer",
      customerId,
      ...(channel !== undefined ? { channel } : {}),
      ...(threadId !== undefined ? { threadId } : {}),
    };
  }

  const messageId = button.getAttribute("data-message-id")?.trim() ?? "";
  if (!KITIK_MESSAGE_ID_RE.test(messageId)) return null;
  return {
    target: "message",
    messageId,
    ...(channel !== undefined ? { channel } : {}),
    ...(threadId !== undefined ? { threadId } : {}),
  };
}

export interface EmbedOutputClickTarget {
  action: "preview" | "download" | "retry";
  outputName: string;
  label: string;
}

/**
 * Inspect a DOM click target (or its ancestor) inside rendered Markdown for an
 * intercepted embed output `<img>`, placeholder, or `<a>` link and return the
 * action to dispatch, or `null` for unrelated elements.
 */
export function extractEmbedOutputClickFromElement(
  target: EventTarget | null,
): EmbedOutputClickTarget | null {
  const el = target as {
    closest?: (selector: string) => { getAttribute: (name: string) => string | null } | null;
  } | null;
  const node = el?.closest?.("[data-embed-output]") ?? null;
  if (!node) return null;
  const outputName = node.getAttribute("data-embed-output")?.trim() ?? "";
  if (!outputName) return null;
  const label = node.getAttribute("data-embed-label")?.trim() || outputName;
  const stateAttr = node.getAttribute("data-embed-output-state");
  if (stateAttr === "error") {
    return { action: "retry", outputName, label };
  }
  const actionAttr = node.getAttribute("data-embed-output-action");
  if (actionAttr === "download") {
    return { action: "download", outputName, label };
  }
  return { action: "preview", outputName, label };
}

export const EmbedInlineOutputImageCard = React.memo(
  function EmbedInlineOutputImageCard({
    outputName,
    alt,
    title,
    state,
    ensureLoaded,
    onPreview,
    onDownload,
  }: {
    outputName: string;
    alt?: string;
    title?: string;
    state: ResolvedEmbedOutputImage;
    ensureLoaded: (outputName: string, options?: { force?: boolean }) => void;
    onPreview?: (outputName: string, label?: string) => void;
    onDownload?: (outputName: string) => void;
  }): React.ReactElement {
    React.useEffect(() => {
      ensureLoaded(outputName);
    }, [ensureLoaded, outputName]);

    const displayLabel = alt?.trim() || title?.trim() || outputName;

    return (
      <div
        data-testid="embed-inline-output-image"
        data-output-name={outputName}
        className="my-1.5 flex w-full max-w-sm flex-col overflow-hidden rounded-lg border border-border-outline bg-surface"
      >
        <div className="relative flex min-h-[120px] max-h-72 w-full items-center justify-center bg-background-secondary">
          {state.status === "ready" && state.url ? (
            <UnstyledAction
              className="group relative flex max-h-72 min-h-[120px] w-full items-center justify-center overflow-hidden"
              aria-label={`放大预览 ${displayLabel}`}
              data-testid="embed-inline-output-preview-btn"
              onClick={() => onPreview?.(outputName, displayLabel)}
            >
              <img
                src={state.url}
                alt={displayLabel}
                className="max-h-72 w-full object-contain transition-transform duration-150 group-hover:scale-[1.01]"
              />
              <span className="pointer-events-none absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-md bg-background/85 px-1.5 py-0.5 text-[11px] font-medium text-foreground shadow-xs">
                <ZoomIn className="size-3" />
                <span>预览</span>
              </span>
            </UnstyledAction>
          ) : state.status === "error" ? (
            <div
              data-testid="embed-inline-output-error"
              className="flex w-full flex-col items-center justify-center gap-2 px-3 py-5 text-center text-xs text-foreground-muted"
            >
              <div className="flex items-center gap-1.5">
                <ImageIcon className="size-4 shrink-0" />
                <span className="max-w-full truncate">
                  {state.error || "图片加载失败"}
                </span>
              </div>
              <Button
                type="button"
                variant="outline"
                size="xs"
                data-testid="embed-inline-output-retry-btn"
                onClick={() => ensureLoaded(outputName, { force: true })}
                className="gap-1"
              >
                <RefreshCw className="size-3" />
                <span>重试</span>
              </Button>
            </div>
          ) : (
            <div
              data-testid="embed-inline-output-loading"
              className="flex items-center gap-1.5 py-8 text-xs text-foreground-muted"
            >
              <Spinner className="size-3.5" />
              <span>正在加载图片…</span>
            </div>
          )}
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-border-outline px-2.5 py-1.5">
          <div className="min-w-0 flex-1">
            <div
              className="truncate text-xs font-medium text-foreground"
              title={displayLabel}
            >
              {displayLabel}
            </div>
            {displayLabel !== outputName ? (
              <div
                className="truncate font-mono text-[10px] text-foreground-muted"
                title={outputName}
              >
                {outputName}
              </div>
            ) : null}
          </div>
          {onDownload ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              data-testid="embed-inline-output-download-btn"
              onClick={() => onDownload(outputName)}
              className="shrink-0 gap-1"
            >
              <Download className="size-3" />
              <span>下载</span>
            </Button>
          ) : null}
        </div>
      </div>
    );
  },
);

const MarkdownProseWithInlineOutputs = React.memo(
  function MarkdownProseWithInlineOutputs({
    content,
    embedOutputsResolver,
    onKitikNavigate,
  }: {
    content: string;
    embedOutputsResolver?: EmbedOutputsImageResolver;
    onKitikNavigate?: (target: ParsedKitikUri) => void;
  }): React.ReactElement | null {
    const rawHtml = React.useMemo(
      () =>
        renderSafeMarkdownHtml(content, {
          simplifyLinks: true,
          enableKitikLinks: true,
        }),
      [content],
    );

    const inlineOutputNames = React.useMemo(() => {
      if (!rawHtml || !embedOutputsResolver) return [];
      return extractEmbedOutputImageNamesFromHtml(
        rawHtml,
        embedOutputsResolver.matchOutputName,
      );
    }, [embedOutputsResolver, rawHtml]);

    React.useEffect(() => {
      if (!embedOutputsResolver || inlineOutputNames.length === 0) return;
      for (const name of inlineOutputNames) {
        embedOutputsResolver.ensureLoaded(name);
      }
    }, [embedOutputsResolver, inlineOutputNames]);

    const finalHtml = React.useMemo(() => {
      if (!rawHtml || !embedOutputsResolver) {
        return rawHtml;
      }
      let next = rawHtml;
      if (inlineOutputNames.length > 0) {
        next = replaceEmbedOutputImagesInHtml(
          next,
          embedOutputsResolver.matchOutputName,
          embedOutputsResolver.getState,
        );
      }
      next = replaceEmbedOutputLinksInHtml(
        next,
        embedOutputsResolver.matchOutputName,
      );
      return next;
    }, [embedOutputsResolver, inlineOutputNames.length, rawHtml]);

    const hasEmbedOutputLinks = Boolean(
      finalHtml && finalHtml.includes('data-testid="embed-output-link"'),
    );
    const hasKitikJumpLinks = Boolean(
      finalHtml &&
        (finalHtml.includes('data-testid="embed-kitik-jump-link"') ||
          finalHtml.includes('data-testid="embed-kitik-customer-link"')),
    );

    const handleClick = React.useCallback(
      (event: React.MouseEvent<HTMLDivElement>) => {
        const kitikTarget = extractKitikNavigateFromElement(event.target);
        if (kitikTarget) {
          event.preventDefault();
          onKitikNavigate?.(kitikTarget);
          return;
        }

        const outputClick = extractEmbedOutputClickFromElement(event.target);
        if (!outputClick) return;
        event.preventDefault();
        if (!embedOutputsResolver) return;
        if (outputClick.action === "retry") {
          embedOutputsResolver.ensureLoaded(outputClick.outputName, {
            force: true,
          });
          return;
        }
        if (outputClick.action === "download") {
          embedOutputsResolver.onDownload?.(outputClick.outputName);
          return;
        }
        embedOutputsResolver.ensureLoaded(outputClick.outputName);
        embedOutputsResolver.onPreview?.(
          outputClick.outputName,
          outputClick.label,
        );
      },
      [embedOutputsResolver, onKitikNavigate],
    );

    if (!finalHtml) return null;
    return (
      <HtmlContent
        className="coss-chat-prose text-sm"
        html={finalHtml}
        onClick={
          inlineOutputNames.length > 0 ||
          hasEmbedOutputLinks ||
          hasKitikJumpLinks
            ? handleClick
            : undefined
        }
      />
    );
  },
);

export const AssistantMarkdownContent = React.memo(
  function AssistantMarkdownContent({
    text,
    embedOutputsResolver,
    onKitikNavigate,
    hostStatusMap,
    onCardNavigate,
    onRetryBriefing,
  }: AssistantMarkdownContentProps) {
    const topSegments = React.useMemo(
      () => splitMessageWithOffdeskCards(text),
      [text],
    );

    return (
      <div className="flex min-w-0 flex-col gap-1">
        {topSegments.map((topSeg, topIdx) => {
          if (topSeg.type === "cards") {
            return (
              <OffdeskCardsBlockView
                key={`cards-${topIdx}`}
                block={topSeg.block}
                hostStatusMap={hostStatusMap}
                onNavigate={onCardNavigate}
                onRetry={onRetryBriefing}
              />
            );
          }

          const segments = splitMarkdownCodeBlocks(topSeg.text);
          return (
            <React.Fragment key={`prose-sec-${topIdx}`}>
              {segments.map((segment, index) => {
                if (segment.kind === "code") {
                  return (
                    <CodeBlockCard
                      key={`code-${topIdx}-${index}`}
                      lang={segment.lang}
                      code={segment.code}
                    />
                  );
                }

                if (!embedOutputsResolver) {
                  return (
                    <MarkdownProseWithInlineOutputs
                      key={`prose-${topIdx}-${index}`}
                      content={segment.content}
                      onKitikNavigate={onKitikNavigate}
                    />
                  );
                }

                const subSegments = splitProseWithEmbedOutputImages(
                  segment.content,
                  embedOutputsResolver.matchOutputName,
                );

                return (
                  <React.Fragment key={`prose-group-${topIdx}-${index}`}>
                    {subSegments.map((sub, subIndex) => {
                      if (sub.kind === "output-image") {
                        return (
                          <EmbedInlineOutputImageCard
                            key={`img-${topIdx}-${index}-${subIndex}-${sub.outputName}`}
                            outputName={sub.outputName}
                            alt={sub.alt}
                            title={sub.title}
                            state={embedOutputsResolver.getState(sub.outputName)}
                            ensureLoaded={embedOutputsResolver.ensureLoaded}
                            onPreview={embedOutputsResolver.onPreview}
                            onDownload={embedOutputsResolver.onDownload}
                          />
                        );
                      }
                      return (
                        <MarkdownProseWithInlineOutputs
                          key={`prose-${topIdx}-${index}-${subIndex}`}
                          content={sub.content}
                          embedOutputsResolver={embedOutputsResolver}
                          onKitikNavigate={onKitikNavigate}
                        />
                      );
                    })}
                  </React.Fragment>
                );
              })}
            </React.Fragment>
          );
        })}
      </div>
    );
  },
);

export const EMBED_TOPBAR_ACTION_BTN_CLASS =
  "shrink-0 gap-0.5 px-1.5 text-[11px] whitespace-nowrap min-[420px]:gap-1 min-[420px]:px-2 min-[420px]:text-xs";

export function EmbedFilesButton({
  count,
  open,
  onToggle,
}: {
  count: number;
  open: boolean;
  onToggle: () => void;
}): React.ReactElement {
  return (
    <Button
      type="button"
      variant="outline"
      size="xs"
      onClick={onToggle}
      aria-expanded={open}
      data-testid="embed-files-btn"
      className={EMBED_TOPBAR_ACTION_BTN_CLASS}
    >
      <FolderOpen className="size-3" />
      <span>文件</span>
      {count > 0 ? (
        <span
          data-testid="embed-files-count"
          className="tabular-nums text-[10px] text-foreground-muted"
        >
          ({count})
        </span>
      ) : null}
    </Button>
  );
}

export interface EmbedTopBarProps {
  statusIndicator: { tone: StatusDotTone; label: string };
  customerLabel: string;
  channel?: string | null;
  showConsult: boolean;
  showFiles: boolean;
  filesCount: number;
  filesOpen: boolean;
  newChatDisabled: boolean;
  onOpenConsult: () => void;
  onToggleFiles: () => void;
  onNewChat: () => void;
  /** Workspace mode extensions (optional; entity mode stays 100% unchanged). */
  isWorkspaceMode?: boolean;
  readOnlyBadge?: boolean;
  partitionKey?: string | null;
  historyOpen?: boolean;
  onToggleHistory?: () => void;
  onTriggerEveningSummary?: () => void;
  eveningSummaryBusy?: boolean;
  eveningSummaryDisabled?: boolean;
}

export function EmbedTopBar({
  statusIndicator,
  customerLabel,
  channel,
  showConsult,
  showFiles,
  filesCount,
  filesOpen,
  newChatDisabled,
  onOpenConsult,
  onToggleFiles,
  onNewChat,
  isWorkspaceMode = false,
  readOnlyBadge = false,
  partitionKey,
  historyOpen = false,
  onToggleHistory,
  onTriggerEveningSummary,
  eveningSummaryBusy = false,
  eveningSummaryDisabled = false,
}: EmbedTopBarProps): React.ReactElement {
  return (
    <header
      data-testid="embed-top-bar"
      className="flex shrink-0 items-center justify-between gap-1.5 border-b border-border-outline bg-background-secondary/80 px-2 py-1.5 min-[420px]:gap-2 min-[420px]:px-3 min-[420px]:py-2"
    >
      <div className="flex min-w-0 items-center gap-1.5 min-[420px]:gap-2">
        {isWorkspaceMode && onToggleHistory ? (
          <Button
            type="button"
            variant={historyOpen ? "secondary" : "outline"}
            size="xs"
            onClick={onToggleHistory}
            aria-expanded={historyOpen}
            data-testid="embed-workspace-history-btn"
            className={EMBED_TOPBAR_ACTION_BTN_CLASS}
          >
            <History className="size-3" />
            <span>历史</span>
          </Button>
        ) : null}
        <span
          data-testid="embed-header-status-pill"
          className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap"
        >
          <StatusDot tone={statusIndicator.tone} size="sm" />
          <span
            data-testid="embed-header-status"
            className="shrink-0 whitespace-nowrap text-[11px] font-medium text-foreground-secondary min-[420px]:text-xs min-[480px]:font-normal min-[480px]:text-foreground-muted"
          >
            {statusIndicator.label}
          </span>
        </span>
        <span
          data-testid="embed-header-customer"
          className="hidden min-w-0 truncate text-sm font-semibold text-foreground min-[480px]:inline"
        >
          {isWorkspaceMode
            ? partitionKey
              ? `工作区 · ${partitionKey}`
              : "今日工作区"
            : customerLabel}
        </span>
        {isWorkspaceMode && readOnlyBadge ? (
          <Badge
            variant="neutral"
            size="sm"
            data-testid="embed-workspace-readonly-badge"
            className="shrink-0 gap-1 text-[10px]"
          >
            <Lock className="size-2.5" />
            <span>只读</span>
          </Badge>
        ) : null}
        {!isWorkspaceMode && channel ? (
          <Badge
            variant="neutral"
            size="sm"
            data-testid="embed-header-channel"
            className="hidden shrink-0 min-[520px]:inline-flex"
          >
            {channel}
          </Badge>
        ) : null}
      </div>
      <div
        data-testid="embed-top-bar-actions"
        className="flex shrink-0 items-center gap-1 min-[480px]:gap-1.5"
      >
        {isWorkspaceMode && onTriggerEveningSummary ? (
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={eveningSummaryDisabled || eveningSummaryBusy}
            onClick={onTriggerEveningSummary}
            data-testid="embed-workspace-evening-btn"
            className={EMBED_TOPBAR_ACTION_BTN_CLASS}
          >
            {eveningSummaryBusy ? (
              <Spinner className="size-3" />
            ) : (
              <Sunset className="size-3" />
            )}
            <span>日终总结</span>
          </Button>
        ) : null}
        {!isWorkspaceMode && showConsult ? (
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={onOpenConsult}
            data-testid="embed-consult-btn"
            className={EMBED_TOPBAR_ACTION_BTN_CLASS}
          >
            <MessageSquareMore className="size-3" />
            <span>协查</span>
          </Button>
        ) : null}
        {showFiles ? (
          <EmbedFilesButton
            count={filesCount}
            open={filesOpen}
            onToggle={onToggleFiles}
          />
        ) : null}
        {!isWorkspaceMode ? (
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={newChatDisabled}
            onClick={onNewChat}
            data-testid="embed-new-chat-btn"
            className={EMBED_TOPBAR_ACTION_BTN_CLASS}
          >
            <RefreshCw className="size-3" />
            <span>新对话</span>
          </Button>
        ) : null}
      </div>
    </header>
  );
}

export function EmbedFilesDrawerContent({
  files,
  refreshing,
  downloadingName,
  peerDisplayName,
  getImageState,
  onRefresh,
  onRetryImage,
  onPreviewImage,
  onDownload,
}: {
  files: readonly EmbedOutputFile[];
  refreshing: boolean;
  downloadingName: string | null;
  peerDisplayName?: string | null;
  getImageState: (outputName: string) => ResolvedEmbedOutputImage;
  onRefresh: () => void;
  onRetryImage: (outputName: string) => void;
  onPreviewImage: (file: EmbedOutputFile) => void;
  onDownload: (file: EmbedOutputFile) => void;
}): React.ReactElement {
  return (
    <div data-testid="embed-files-drawer-content" className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-xs text-foreground-muted">
          {peerDisplayName
            ? `${peerDisplayName} 的输出文件（outputs · ${files.length}）`
            : `当前会话输出文件（outputs · ${files.length}）`}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          disabled={refreshing}
          onClick={onRefresh}
          data-testid="embed-files-refresh-btn"
          className="h-6 shrink-0 gap-1 px-2 text-[11px]"
        >
          {refreshing ? (
            <Spinner className="size-3" />
          ) : (
            <RefreshCw className="size-3" />
          )}
          <span>刷新</span>
        </Button>
      </div>

      {files.length === 0 ? (
        <div
          data-testid="embed-files-empty"
          className="py-6 text-center text-xs text-foreground-muted"
        >
          当前会话暂无生成的文件。
        </div>
      ) : (
        <div className="grid max-h-[60vh] grid-cols-1 gap-2.5 overflow-y-auto pr-0.5 sm:grid-cols-2">
          {files.map((file) => {
            const isImage = isEmbedImageOutput(file);
            const isDownloading = downloadingName === file.name;

            if (isImage) {
              const imgState = getImageState(file.name);
              return (
                <div
                  key={file.name}
                  data-testid={`embed-files-item-${file.name}`}
                  className="flex flex-col overflow-hidden rounded-lg border border-border-outline bg-background"
                >
                  <div className="relative flex h-36 items-center justify-center bg-background-secondary">
                    {imgState.status === "ready" && imgState.url ? (
                      <UnstyledAction
                        className="group relative flex h-full w-full items-center justify-center overflow-hidden"
                        aria-label={`放大预览 ${file.name}`}
                        data-testid={`embed-files-preview-${file.name}`}
                        onClick={() => onPreviewImage(file)}
                      >
                        <img
                          src={imgState.url}
                          alt={file.name}
                          className="max-h-full max-w-full object-contain transition-transform duration-150 group-hover:scale-[1.02]"
                        />
                        <span className="pointer-events-none absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-md bg-background/85 px-1.5 py-0.5 text-[11px] font-medium text-foreground shadow-xs">
                          <ZoomIn className="size-3" />
                          <span>预览</span>
                        </span>
                      </UnstyledAction>
                    ) : imgState.status === "error" ? (
                      <div className="flex flex-col items-center gap-1.5 px-2 text-center text-xs text-foreground-muted">
                        <ImageIcon className="size-4" />
                        <span>预览加载失败</span>
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          onClick={() => onRetryImage(file.name)}
                          className="gap-1"
                        >
                          <RefreshCw className="size-3" />
                          <span>重试</span>
                        </Button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5 text-xs text-foreground-muted">
                        <Spinner className="size-3.5" />
                        <span>加载预览…</span>
                      </div>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-2 border-t border-border-outline px-2.5 py-1.5">
                    <div className="min-w-0 flex-1">
                      <div
                        className="truncate text-xs font-medium text-foreground"
                        title={file.name}
                      >
                        {file.name}
                      </div>
                      <div className="text-[11px] text-foreground-muted">
                        {formatEmbedFileSize(file.size)}
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={isDownloading}
                      data-testid={`embed-files-download-${file.name}`}
                      onClick={() => onDownload(file)}
                      className="shrink-0 gap-1"
                    >
                      {isDownloading ? (
                        <Spinner className="size-3" />
                      ) : (
                        <Download className="size-3" />
                      )}
                      <span>下载</span>
                    </Button>
                  </div>
                </div>
              );
            }

            return (
              <div
                key={file.name}
                data-testid={`embed-files-item-${file.name}`}
                className="flex items-center gap-2.5 rounded-lg border border-border-outline bg-background px-2.5 py-2"
              >
                <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-background-secondary text-foreground-muted">
                  <FileText className="size-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div
                    className="truncate text-xs font-medium text-foreground"
                    title={file.name}
                  >
                    {file.name}
                  </div>
                  <div className="text-[11px] text-foreground-muted">
                    {formatEmbedFileSize(file.size)}
                  </div>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={isDownloading}
                  data-testid={`embed-files-download-${file.name}`}
                  onClick={() => onDownload(file)}
                  className="shrink-0 gap-1"
                >
                  {isDownloading ? (
                    <Spinner className="size-3" />
                  ) : (
                    <Download className="size-3" />
                  )}
                  <span>下载</span>
                </Button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function isGlobalEmbedMemory(
  mem: Pick<MemoryRow, "scope_key">,
): boolean {
  const scopeKey =
    typeof mem.scope_key === "string" ? mem.scope_key.trim() : "";
  return scopeKey.length === 0 || scopeKey.toLowerCase() === "global";
}

export function EmbedMemoryList({
  memories,
  loading,
  searchQuery,
  onForget,
}: {
  memories: readonly MemoryRow[];
  loading: boolean;
  searchQuery: string;
  onForget: (memoryId: string) => void;
}): React.ReactElement {
  return (
    <div
      data-testid="embed-memory-list"
      className="flex max-h-64 flex-col gap-2 overflow-y-auto"
    >
      {loading ? (
        <div className="flex items-center gap-2 py-4 text-xs text-foreground-muted">
          <Spinner className="size-3.5" />
          <span>正在检索客户记忆…</span>
        </div>
      ) : memories.length === 0 ? (
        <div className="py-5 text-center text-xs text-foreground-muted">
          {searchQuery.trim()
            ? `未找到与「${searchQuery.trim()}」相关的客户记忆。`
            : "当前客户暂无长期记忆，可在上方快速记录关键报价或偏好。"}
        </div>
      ) : (
        memories.map((mem) => {
          const isGlobal = isGlobalEmbedMemory(mem);
          return (
            <div
              key={mem.id}
              data-testid={`embed-memory-item-${mem.id}`}
              className="flex items-start justify-between gap-2 rounded-lg border border-border-outline bg-surface p-2.5 text-xs"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-foreground">
                    {mem.topic}
                  </span>
                  {mem.kind ? (
                    <Badge variant="neutral" size="sm">
                      {mem.kind}
                    </Badge>
                  ) : null}
                </div>
                <div className="mt-0.5 whitespace-pre-wrap text-foreground-secondary">
                  {mem.text}
                </div>
              </div>
              {!isGlobal ? (
                <IconButton
                  aria-label={`忘记 ${mem.topic}`}
                  data-testid={`embed-memory-forget-${mem.id}`}
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => onForget(mem.id)}
                  className="shrink-0 text-foreground-muted hover:text-danger"
                >
                  <Trash2 className="size-3.5" />
                </IconButton>
              ) : null}
            </div>
          );
        })
      )}
    </div>
  );
}

const CollapsibleThoughtCard = React.memo(function CollapsibleThoughtCard({
  text,
}: {
  text: string;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <div className="rounded-lg border border-border-outline bg-background-secondary/70">
      <Button
        type="button"
        variant="ghost"
        size="xs"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="h-8 w-full justify-start gap-2 rounded-lg px-2.5 text-xs font-medium text-foreground-muted hover:text-foreground"
      >
        {open ? (
          <ChevronDown className="size-3.5 shrink-0" />
        ) : (
          <ChevronRight className="size-3.5 shrink-0" />
        )}
        <Brain className="size-3.5 shrink-0" />
        <span>思考过程</span>
      </Button>
      {open ? (
        <div className="border-t border-border-outline px-3 py-2 font-mono text-xs whitespace-pre-wrap break-words text-foreground-muted">
          {text}
        </div>
      ) : null}
    </div>
  );
});

export interface CollapsibleToolStepsCardProps {
  steps: readonly EmbedToolStep[];
  /** Default collapsed (Level 0) for both running and completed groups. */
  defaultOpen?: boolean;
  /** Default hidden (Level 2) until the user explicitly toggles technical details. */
  defaultShowTechnicalDetails?: boolean;
}

export const CollapsibleToolStepsCard = React.memo(
  function CollapsibleToolStepsCard({
    steps,
    defaultOpen = false,
    defaultShowTechnicalDetails = false,
  }: CollapsibleToolStepsCardProps) {
    const [open, setOpen] = React.useState(defaultOpen);
    const [showTechDetails, setShowTechDetails] = React.useState(
      defaultShowTechnicalDetails,
    );

    const summary = React.useMemo(
      () => summarizeEmbedToolSteps(steps),
      [steps],
    );

    const handleToggleOpen = React.useCallback(() => {
      setOpen((prev) => {
        const next = !prev;
        if (!next) {
          setShowTechDetails(false);
        }
        return next;
      });
    }, []);

    return (
      <div
        data-testid="embed-tool-progress"
        data-state={summary.state}
        className="rounded-lg border border-border-outline bg-background-secondary/60"
      >
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={handleToggleOpen}
          aria-expanded={open}
          data-testid="embed-tool-progress-trigger"
          className="h-8 w-full justify-start gap-2 rounded-lg px-2.5 text-xs font-medium text-foreground-muted hover:text-foreground"
        >
          {summary.state === "running" ? (
            <Spinner
              data-testid="embed-tool-progress-spinner"
              className="size-3 shrink-0 text-brand"
            />
          ) : summary.state === "failed" ? (
            <AlertCircle
              data-testid="embed-tool-progress-error-icon"
              className="size-3.5 shrink-0 text-danger"
            />
          ) : (
            <Check
              data-testid="embed-tool-progress-check-icon"
              className="size-3.5 shrink-0 text-success"
            />
          )}
          <span
            data-testid="embed-tool-progress-summary"
            className="min-w-0 flex-1 truncate text-left"
          >
            {summary.headline}
          </span>
          {open ? (
            <ChevronDown className="size-3.5 shrink-0 text-foreground-muted" />
          ) : (
            <ChevronRight className="size-3.5 shrink-0 text-foreground-muted" />
          )}
        </Button>

        {open ? (
          <div
            data-testid="embed-tool-progress-steps"
            className="flex flex-col gap-1.5 border-t border-border-outline px-3 py-2"
          >
            <div className="flex flex-col gap-1">
              {summary.steps.map((semanticStep) => (
                <div
                  key={semanticStep.toolCallId}
                  data-testid="embed-tool-semantic-step"
                  data-step-state={semanticStep.state}
                  className="flex items-center gap-2 text-xs text-foreground-secondary"
                >
                  {semanticStep.state === "running" ? (
                    <Spinner className="size-3 shrink-0 text-brand" />
                  ) : semanticStep.state === "failed" ? (
                    <AlertCircle className="size-3 shrink-0 text-danger" />
                  ) : (
                    <Check className="size-3 shrink-0 text-success" />
                  )}
                  <span className="min-w-0 truncate">{semanticStep.label}</span>
                  {semanticStep.detail ? (
                    <span
                      data-testid="embed-tool-semantic-detail"
                      className="min-w-0 max-w-[140px] truncate text-[11px] text-foreground-muted"
                    >
                      · {semanticStep.detail}
                    </span>
                  ) : null}
                </div>
              ))}
            </div>

            <div className="flex items-center pt-0.5">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => setShowTechDetails((v) => !v)}
                aria-expanded={showTechDetails}
                data-testid="embed-tool-tech-toggle"
                className="h-6 gap-1 px-1.5 text-[11px] text-foreground-muted hover:text-foreground"
              >
                <Code2 className="size-3 shrink-0" />
                <span>
                  {showTechDetails ? "收起技术详情" : "查看技术详情"}
                </span>
              </Button>
            </div>

            {showTechDetails ? (
              <div
                data-testid="embed-tool-tech-details"
                className="flex flex-col gap-2 border-t border-border-outline/70 pt-2"
              >
                {steps.map((step) => {
                  const tone: StatusDotTone =
                    step.status === "failed" || step.status === "error"
                      ? "err"
                      : step.status === "running" ||
                          step.status === "pending" ||
                          step.status === "in_progress"
                        ? "run"
                        : "ok";
                  return (
                    <div
                      key={`tech-${step.toolCallId}`}
                      data-testid="embed-tool-tech-step"
                      className="flex flex-col gap-1 rounded-md border border-border-outline bg-surface px-2.5 py-2"
                    >
                      <div className="flex items-center gap-2 text-xs">
                        <StatusDot tone={tone} size="xs" />
                        <span className="min-w-0 flex-1 truncate font-mono font-medium text-foreground">
                          {step.title}
                        </span>
                        <Badge variant="neutral" size="sm">
                          {step.status}
                        </Badge>
                      </div>
                      {step.content ? (
                        <pre className="m-0 max-h-40 overflow-auto rounded bg-background-secondary p-2 font-mono text-[11px] whitespace-pre-wrap break-words text-foreground-muted">
                          {step.content}
                        </pre>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  },
);

export function EmbedChatShell(): React.ReactElement {
  const { setTheme } = useTheme();
  const initialParams = React.useMemo(
    () =>
      parseEmbedUrlParams(
        typeof window !== "undefined" ? window.location.search : "",
      ),
    [],
  );

  const [embedTheme, setEmbedTheme] = React.useState<EmbedThemePreference | null>(
    initialParams.theme,
  );
  const [authReady, setAuthReady] = React.useState(false);
  const [authExpired, setAuthExpired] = React.useState(false);
  const [authError, setAuthError] = React.useState<string | null>(null);

  const [context, setContext] = React.useState<EmbedCustomerContext | null>(() => {
    if (initialParams.scopeType === "workspace") {
      return {
        scopeType: "workspace",
        customerId: "",
        entityType: initialParams.entityType ?? "workspace",
        partitionKey: initialParams.partitionKey ?? undefined,
        businessTimezone: initialParams.businessTimezone ?? undefined,
      };
    }
    const initialCustomer =
      initialParams.customer && initialParams.customer !== FORBIDDEN_MAGIC_ALL_ID
        ? initialParams.customer
        : initialParams.entityId && initialParams.entityId !== FORBIDDEN_MAGIC_ALL_ID
          ? initialParams.entityId
          : null;
    if (initialCustomer) {
      return {
        scopeType: "entity",
        customerId: initialCustomer,
        customerName: initialParams.customerName ?? undefined,
        entityType: initialParams.entityType ?? undefined,
        entityId: initialParams.entityId ?? undefined,
        threadId: initialParams.thread ?? undefined,
        channel: initialParams.channel ?? undefined,
      };
    }
    return null;
  });

  // Workspace mode & live host status overlay state (ODK-621)
  const [workspaceHistory, setWorkspaceHistory] = React.useState<
    EmbedWorkspaceHistoryItem[]
  >([]);
  const [workspaceHistoryLoading, setWorkspaceHistoryLoading] =
    React.useState(false);
  const [workspaceHistoryOpen, setWorkspaceHistoryOpen] = React.useState(true);
  const [selectedPartitionKey, setSelectedPartitionKey] = React.useState<
    string | null
  >(initialParams.partitionKey);
  const [resolvedPartitionKey, setResolvedPartitionKey] = React.useState<
    string | null
  >(initialParams.partitionKey);
  const [todayPartitionKey, setTodayPartitionKey] = React.useState<string | null>(
    null,
  );
  const [workspaceFallbackBlock, setWorkspaceFallbackBlock] =
    React.useState<OffdeskCardsBlock | null>(null);
  const [eveningSummaryBusy, setEveningSummaryBusy] = React.useState(false);
  const [hostStatusMap, setHostStatusMap] = React.useState<
    Record<string, HostEntityStatusEntry>
  >({});

  const [sessionId, setSessionId] = React.useState<string | null>(null);
  const [resolvedCustomerName, setResolvedCustomerName] = React.useState<
    string | null
  >(null);
  const [sessionStatus, setSessionStatus] = React.useState<string>("idle");
  const [events, setEvents] = React.useState<EmbedSequencedEvent[]>([]);
  const [outputs, setOutputs] = React.useState<EmbedOutputFile[]>([]);
  const [ownLastActivityAt, setOwnLastActivityAt] = React.useState<number | null>(
    null,
  );
  const [loadingSession, setLoadingSession] = React.useState(false);
  const [sessionError, setSessionError] = React.useState<string | null>(null);
  const [forceNewCounter, setForceNewCounter] = React.useState(0);

  // Per-customer access tokens & colleague peer session state (ODK-366)
  const [customerTokensByCustomer, setCustomerTokensByCustomer] =
    React.useState<Record<string, string>>({});
  const [peerSessions, setPeerSessions] = React.useState<PeerSessionSummary[]>(
    [],
  );
  const [activePeerSessionId, setActivePeerSessionId] = React.useState<
    string | null
  >(null);
  const [viewedPeerAt, setViewedPeerAt] = React.useState<
    Record<string, number>
  >({});
  const [peerEvents, setPeerEvents] = React.useState<EmbedSequencedEvent[]>([]);
  const [peerOutputs, setPeerOutputs] = React.useState<EmbedOutputFile[]>([]);
  const [peerStatus, setPeerStatus] = React.useState<string>("idle");
  const [loadingPeerSession, setLoadingPeerSession] = React.useState(false);
  const [peerSessionError, setPeerSessionError] = React.useState<string | null>(
    null,
  );
  const [peerAccessExpired, setPeerAccessExpired] = React.useState(false);
  const [pendingContinueFrom, setPendingContinueFrom] =
    React.useState<PendingContinueFromPeer | null>(null);

  // Kitik read-only device-flow onboarding banner
  const [kitikAuth, setKitikAuth] = React.useState<KitikAuthStatusResponse | null>(
    null,
  );
  const [startingKitikAuth, setStartingKitikAuth] = React.useState(false);
  const [codeCopied, setCodeCopied] = React.useState(false);

  // Outputs drawer, blob cache & lightbox
  const [filesOpen, setFilesOpen] = React.useState(false);
  const [filesRefreshing, setFilesRefreshing] = React.useState(false);
  const [blobCacheVersion, setBlobCacheVersion] = React.useState(0);
  const [downloadingName, setDownloadingName] = React.useState<string | null>(
    null,
  );
  const [lightbox, setLightbox] = React.useState<LightboxPreview | null>(null);

  // Composer state
  const [draft, setDraft] = React.useState("");
  const [uploads, setUploads] = React.useState<UploadedChip[]>([]);
  const [uploading, setUploading] = React.useState(false);
  const [sending, setSending] = React.useState(false);
  const [dragActive, setDragActive] = React.useState(false);
  const [composerError, setComposerError] = React.useState<string | null>(null);

  // Read-only cross-Bot consult dialog state
  const [consultOpen, setConsultOpen] = React.useState(false);
  const [consultTargets, setConsultTargets] = React.useState<
    EmbedConsultTarget[]
  >([]);
  const [consultTargetHandle, setConsultTargetHandle] = React.useState("");
  const [consults, setConsults] = React.useState<EmbedConsultationDto[]>([]);
  const [consultQuestion, setConsultQuestion] = React.useState("");
  const [consultBusy, setConsultBusy] = React.useState(false);
  const [consultLoading, setConsultLoading] = React.useState(false);
  const [consultError, setConsultError] = React.useState<string | null>(null);

  const allowedOriginsRef = React.useRef<string[]>(buildAllowedEmbedOrigins([]));
  const parentOriginRef = React.useRef<string | null>(
    resolveInitialParentOrigin(allowedOriginsRef.current),
  );
  const bootstrapStartedRef = React.useRef(false);
  const resolveReqIdRef = React.useRef(0);
  const maxSeqRef = React.useRef(0);
  const unsubscribeRef = React.useRef<(() => void) | null>(null);
  const peerReqIdRef = React.useRef(0);
  const peerMaxSeqRef = React.useRef(0);
  const peerUnsubscribeRef = React.useRef<(() => void) | null>(null);
  const customerTokensRef = React.useRef<Record<string, string>>({});
  const lastResolvedTokenRef = React.useRef<Record<string, string | null>>({});
  const lastExpiredNotifyKeyRef = React.useRef<string | null>(null);
  const userManuallySelectedViewRef = React.useRef(false);
  const draftRef = React.useRef("");
  const ownEventsLenRef = React.useRef(0);
  const isWorkspaceModeRef = React.useRef(
    initialParams.scopeType === "workspace",
  );
  const autoBriefingAttemptedRef = React.useRef<Set<string>>(new Set());
  const statusQueryCounterRef = React.useRef(0);
  const visibleStatusEntitiesRef = React.useRef<EmbedQueryStatusEntity[]>([]);
  const blobCacheRef = React.useRef<EmbedOutputBlobCache | null>(null);
  if (blobCacheRef.current === null) {
    blobCacheRef.current = new EmbedOutputBlobCache();
  }
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const composerTextareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const streamContainerRef = React.useRef<HTMLElement | null>(null);
  const streamEndRef = React.useRef<HTMLDivElement | null>(null);
  const scrollStateRef = React.useRef<EmbedScrollControllerState>(
    createInitialEmbedScrollState(),
  );

  React.useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  React.useEffect(() => {
    ownEventsLenRef.current = events.length;
  }, [events.length]);

  // Subscribe to authenticated blob cache updates & dispose on unmount
  React.useEffect(() => {
    const cache = blobCacheRef.current;
    if (!cache) return;
    const unsub = cache.subscribe(() => {
      setBlobCacheVersion((v) => v + 1);
    });
    return () => {
      unsub();
    };
  }, []);

  const notifyCustomerAccessExpired = React.useCallback((cid: string) => {
    if (isWorkspaceModeRef.current || !cid) return;
    const currentTok = customerTokensRef.current[cid] ?? "";
    const key = `${cid}:${currentTok}`;
    if (lastExpiredNotifyKeyRef.current === key) return;
    lastExpiredNotifyKeyRef.current = key;
    sendEmbedCustomerAccessExpired(
      cid,
      parentOriginRef.current,
      allowedOriginsRef.current,
    );
  }, []);

  const queryHostEntityStatuses = React.useCallback(
    (entities: readonly EmbedQueryStatusEntity[]) => {
      if (entities.length === 0) return;
      statusQueryCounterRef.current += 1;
      const requestId = `qs_${statusQueryCounterRef.current}_${Date.now()}`;
      sendEmbedQueryStatus(
        { requestId, entities },
        parentOriginRef.current,
        allowedOriginsRef.current,
      );
    },
    [],
  );

  const revokeAllBlobs = React.useCallback(() => {
    blobCacheRef.current?.clear();
  }, []);

  React.useEffect(() => {
    return () => {
      unsubscribeRef.current?.();
      unsubscribeRef.current = null;
      peerUnsubscribeRef.current?.();
      peerUnsubscribeRef.current = null;
      blobCacheRef.current?.dispose();
    };
  }, []);

  // Sync theme with initial ?theme= and live kitik:context.theme
  React.useEffect(() => {
    if (!embedTheme) return;
    setTheme(parseTheme(embedTheme));
  }, [embedTheme, setTheme]);

  // Subscribe to global 401 auth expiration -> notify parent window
  React.useEffect(() => {
    return onEmbedAuthExpired(() => {
      setAuthExpired(true);
      sendEmbedAuthExpired(parentOriginRef.current, allowedOriginsRef.current);
    });
  }, []);

  // Listen to Host/Kitik -> Offdesk bridge:
  // - Web iframe: window `message` listener with strict `isAllowedEmbedOrigin` check (zero weakening).
  // - Native React Native WebView (top-level only): `window.__kitikReceiveNativeMessage` & `window.__offdeskReceiveNativeMessage`.
  React.useEffect(() => {
    const applyHostContext = (parsed: KitikContextMessage) => {
      if (parsed.theme) {
        setEmbedTheme(parsed.theme);
      }

      const nextScope: EmbedScopeType =
        parsed.scopeType === "workspace" ? "workspace" : "entity";

      if (nextScope === "workspace") {
        isWorkspaceModeRef.current = true;
        if (parsed.partitionKey !== undefined) {
          setSelectedPartitionKey(parsed.partitionKey);
        }
        setContext((prev) => {
          if (
            prev &&
            prev.scopeType === "workspace" &&
            prev.entityType === (parsed.entityType ?? "workspace") &&
            prev.partitionKey === parsed.partitionKey &&
            prev.businessTimezone === parsed.businessTimezone
          ) {
            return prev;
          }
          return {
            scopeType: "workspace",
            customerId: "",
            entityType: parsed.entityType ?? "workspace",
            partitionKey: parsed.partitionKey,
            businessTimezone: parsed.businessTimezone,
          };
        });
        return;
      }

      isWorkspaceModeRef.current = false;

      if (parsed.customerAccessToken) {
        const prevToken = customerTokensRef.current[parsed.customerId];
        if (prevToken !== parsed.customerAccessToken) {
          customerTokensRef.current[parsed.customerId] =
            parsed.customerAccessToken;
          if (
            lastExpiredNotifyKeyRef.current?.startsWith(
              `${parsed.customerId}:`,
            )
          ) {
            lastExpiredNotifyKeyRef.current = null;
          }
          setCustomerTokensByCustomer((prev) =>
            prev[parsed.customerId] === parsed.customerAccessToken
              ? prev
              : {
                  ...prev,
                  [parsed.customerId]: parsed.customerAccessToken!,
                },
          );
        }
      }

      setContext((prev) => {
        if (
          prev &&
          prev.scopeType === "entity" &&
          prev.customerId === parsed.customerId &&
          prev.customerName === parsed.customerName &&
          prev.entityType === parsed.entityType &&
          prev.entityId === parsed.entityId &&
          prev.threadId === parsed.threadId &&
          prev.channel === parsed.channel
        ) {
          return prev;
        }
        return {
          scopeType: "entity",
          customerId: parsed.customerId,
          customerName: parsed.customerName,
          entityType: parsed.entityType,
          entityId: parsed.entityId,
          threadId: parsed.threadId,
          channel: parsed.channel,
        };
      });
    };

    const handleInboundHostMessage = (parsed: HostInboundMessage) => {
      if (parsed.type === "host:entity_updated") {
        // Hint only: NEVER mutate local card status directly. Immediately re-query authoritative status!
        queryHostEntityStatuses([
          { entityType: parsed.entityType, entityId: parsed.entityId },
        ]);
        return;
      }
      if (parsed.type === "host:status_result") {
        setHostStatusMap((prev) => mergeHostStatusMap(prev, parsed.statuses));
        return;
      }
      applyHostContext(parsed);
    };

    const handleMessage = (event: MessageEvent) => {
      if (!isAllowedEmbedOrigin(event.origin, allowedOriginsRef.current)) {
        return;
      }
      const parsed = parseHostInboundMessage(event.data);
      if (!parsed) return;

      parentOriginRef.current = event.origin;
      handleInboundHostMessage(parsed);
    };

    window.addEventListener("message", handleMessage);

    let receiveNative: ((raw: unknown) => void) | null = null;
    if (isReactNativeWebViewHost(window)) {
      receiveNative = (raw: unknown) => {
        const parsed =
          parseNativeHostMessage(raw) ?? parseNativeKitikContextMessage(raw);
        if (!parsed) return;
        handleInboundHostMessage(parsed);
      };
      window.__kitikReceiveNativeMessage = receiveNative;
      window.__offdeskReceiveNativeMessage = receiveNative;
    }

    return () => {
      window.removeEventListener("message", handleMessage);
      if (
        receiveNative &&
        window.__kitikReceiveNativeMessage === receiveNative
      ) {
        delete window.__kitikReceiveNativeMessage;
      }
      if (
        receiveNative &&
        window.__offdeskReceiveNativeMessage === receiveNative
      ) {
        delete window.__offdeskReceiveNativeMessage;
      }
    };
  }, [queryHostEntityStatuses]);

  // Initial auth bootstrap: redeem ?code= once, strip code from URL, send offdesk:ready
  React.useEffect(() => {
    if (bootstrapStartedRef.current) return;
    bootstrapStartedRef.current = true;

    const bootstrap = async () => {
      if (initialParams.code) {
        stripEmbedCodeFromUrl();
        try {
          const redeemed = await redeemEmbedSsoCode(initialParams.code);
          allowedOriginsRef.current = buildAllowedEmbedOrigins(
            redeemed.allowedOrigins,
          );
          if (!parentOriginRef.current) {
            parentOriginRef.current = resolveInitialParentOrigin(
              allowedOriginsRef.current,
            );
          }
          setAuthExpired(false);
          setAuthError(null);
          setAuthReady(true);
          sendEmbedReady(parentOriginRef.current, allowedOriginsRef.current);
        } catch (err) {
          const message =
            err instanceof Error ? err.message : "单点登录凭证兑换失败";
          setAuthExpired(true);
          setAuthError(message);
          sendEmbedAuthExpired(
            parentOriginRef.current,
            allowedOriginsRef.current,
          );
        }
        return;
      }

      if (getEmbedToken()) {
        setAuthReady(true);
        sendEmbedReady(parentOriginRef.current, allowedOriginsRef.current);
        return;
      }

      sendEmbedReady(parentOriginRef.current, allowedOriginsRef.current);
      setAuthExpired(true);
      setAuthError("缺少登录凭证，请从 Kitik 重新打开。");
      sendEmbedAuthExpired(parentOriginRef.current, allowedOriginsRef.current);
    };

    void bootstrap();
  }, [initialParams.code]);

  // Check Kitik CLI read-only auth status once authenticated
  React.useEffect(() => {
    if (!authReady || authExpired) return;
    let cancelled = false;
    void getKitikAuthStatus()
      .then((res) => {
        if (!cancelled) setKitikAuth(res);
      })
      .catch(() => {
        // Non-fatal: leave banner hidden unless server reports unauthenticated
      });
    return () => {
      cancelled = true;
    };
  }, [authReady, authExpired]);

  // Poll Kitik auth status every 3s while device code is shown until authenticated
  React.useEffect(() => {
    if (
      !authReady ||
      authExpired ||
      !kitikAuth ||
      kitikAuth.authenticated ||
      !kitikAuth.userCode
    ) {
      return;
    }
    let cancelled = false;
    const timer = window.setInterval(() => {
      void getKitikAuthStatus()
        .then((res) => {
          if (cancelled) return;
          setKitikAuth((prev) =>
            res.authenticated
              ? res
              : {
                  ...prev,
                  ...res,
                  userCode: res.userCode ?? prev?.userCode,
                  verificationUrl: res.verificationUrl ?? prev?.verificationUrl,
                },
          );
        })
        .catch(() => {
          // Keep polling quietly
        });
    }, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [authReady, authExpired, kitikAuth]);

  const refreshOutputs = React.useCallback(async (activeSessionId: string) => {
    try {
      const res = await listEmbedOutputs(activeSessionId);
      setOutputs(res.files ?? []);
    } catch {
      // Ignore transient output listing failure
    }
  }, []);

  const refreshPeerOutputs = React.useCallback(
    async (
      targetPeerSessionId: string,
      activeCustomerId: string,
      token: string | null,
    ) => {
      try {
        const res = await listEmbedOutputs(targetPeerSessionId, {
          customerAccessToken: token,
        });
        setPeerOutputs(res.files ?? []);
      } catch (err) {
        if (isCustomerAccessExpiredError(err)) {
          setPeerAccessExpired(true);
          notifyCustomerAccessExpired(activeCustomerId);
        }
      }
    },
    [notifyCustomerAccessExpired],
  );

  // Resolve entity OR workspace session & subscribe to SSE when scope/target changes
  const scopeType: EmbedScopeType = context?.scopeType ?? "entity";
  const isWorkspaceMode = scopeType === "workspace";
  const customerId = !isWorkspaceMode && context?.customerId ? context.customerId : null;
  const hasActiveScope = isWorkspaceMode || Boolean(customerId);
  const customerName = context?.customerName;
  const threadId = context?.threadId;
  const channel = context?.channel;
  const entityType = context?.entityType;
  const entityId = context?.entityId;
  const businessTimezone = context?.businessTimezone;
  const activePartitionRequest = isWorkspaceMode
    ? (selectedPartitionKey ?? context?.partitionKey ?? undefined)
    : undefined;
  const activeCustomerToken =
    !isWorkspaceMode && customerId
      ? (customerTokensByCustomer[customerId] ?? null)
      : null;

  React.useEffect(() => {
    isWorkspaceModeRef.current = isWorkspaceMode;
  }, [isWorkspaceMode]);

  const refreshWorkspaceHistory = React.useCallback(async () => {
    if (!authReady || authExpired || !isWorkspaceModeRef.current) return;
    setWorkspaceHistoryLoading(true);
    try {
      const items = await listEmbedWorkspaceHistory(14);
      setWorkspaceHistory(items);
    } catch {
      // Non-fatal: keep existing history list
    } finally {
      setWorkspaceHistoryLoading(false);
    }
  }, [authExpired, authReady]);

  React.useEffect(() => {
    if (!authReady || authExpired || !isWorkspaceMode) return;
    void refreshWorkspaceHistory();
  }, [authExpired, authReady, isWorkspaceMode, refreshWorkspaceHistory]);

  React.useEffect(() => {
    if (!authReady || authExpired || !hasActiveScope) {
      return;
    }

    const reqId = resolveReqIdRef.current + 1;
    resolveReqIdRef.current = reqId;

    // Tear down old SSE streams and reset per-session state smoothly
    unsubscribeRef.current?.();
    unsubscribeRef.current = null;
    peerUnsubscribeRef.current?.();
    peerUnsubscribeRef.current = null;
    peerReqIdRef.current += 1;
    userManuallySelectedViewRef.current = false;
    revokeAllBlobs();
    setLightbox(null);
    setFilesOpen(false);
    setFilesRefreshing(false);
    setPeerSessions([]);
    setActivePeerSessionId(null);
    setViewedPeerAt({});
    setPeerEvents([]);
    setPeerOutputs([]);
    setPeerStatus("idle");
    setLoadingPeerSession(false);
    setPeerSessionError(null);
    setPeerAccessExpired(false);
    setPendingContinueFrom(null);
    setOwnLastActivityAt(null);
    setResolvedCustomerName(null);
    setWorkspaceFallbackBlock(null);
    setConsultOpen(false);
    setConsultTargets([]);
    setConsults([]);
    setConsultError(null);
    setUploads([]);
    setComposerError(null);
    setSessionError(null);
    setLoadingSession(true);
    setSessionStatus("loading");

    const shouldForceNew = !isWorkspaceMode && forceNewCounter > 0;
    const customerToken =
      !isWorkspaceMode && customerId
        ? (customerTokensRef.current[customerId] ?? null)
        : null;
    if (!isWorkspaceMode && customerId) {
      lastResolvedTokenRef.current[customerId] = customerToken;
    }

    const resolveReq = isWorkspaceMode
      ? {
          scopeType: "workspace" as const,
          entityType: entityType ?? "workspace",
          ...(activePartitionRequest ? { partitionKey: activePartitionRequest } : {}),
          ...(businessTimezone ? { businessTimezone } : {}),
        }
      : {
          customerId: customerId!,
          ...(entityType ? { entityType } : {}),
          ...(entityId ? { entityId } : {}),
          customerName,
          threadId,
          channel,
          ...(shouldForceNew ? { forceNew: true } : {}),
        };

    const briefingAbortController = new AbortController();
    let briefingTimeoutId: ReturnType<typeof setTimeout> | null = null;

    void resolveEmbedSession(
      resolveReq,
      isWorkspaceMode ? undefined : { customerAccessToken: customerToken },
    )
      .then((res) => {
        if (resolveReqIdRef.current !== reqId) return;
        const initialEvents = res.events ?? [];
        const nextPeers = isWorkspaceMode ? [] : (res.peerSessions ?? []);
        setSessionId(res.sessionId);
        setResolvedCustomerName(res.customerName?.trim() || null);
        setSessionStatus(res.status || "idle");
        setEvents(initialEvents);
        setOutputs(res.outputs ?? []);
        setPeerSessions(nextPeers);
        setOwnLastActivityAt(res.lastTurnAt ?? null);
        const highestSeq = computeHighestLoadedSeq(initialEvents);
        maxSeqRef.current = highestSeq;
        setLoadingSession(false);

        if (isWorkspaceMode) {
          const nextPartition =
            res.partitionKey ?? activePartitionRequest ?? null;
          setResolvedPartitionKey(nextPartition);
          let resolvedToday = todayPartitionKey;
          if (!activePartitionRequest && nextPartition) {
            resolvedToday = nextPartition;
            setTodayPartitionKey(nextPartition);
          }
          const isViewingToday =
            !activePartitionRequest ||
            (resolvedToday !== null && nextPartition === resolvedToday);
          const runs = res.workspaceRuns ?? [];

          if (
            shouldAutoTriggerMorningBriefing({
              scopeType: "workspace",
              sessionId: res.sessionId,
              partitionKey: nextPartition,
              isViewingToday,
              runs,
              eventCount: initialEvents.length,
              attemptedKeys: autoBriefingAttemptedRef.current,
            }) &&
            nextPartition
          ) {
            autoBriefingAttemptedRef.current.add(
              `${res.sessionId}:${nextPartition}`,
            );
            briefingTimeoutId = setTimeout(() => {
              briefingAbortController.abort();
            }, 25_000);
            void triggerEmbedWorkspaceRun(
              {
                sessionId: res.sessionId,
                kind: "morning_briefing",
                partitionKey: nextPartition,
                ...(businessTimezone ? { businessTimezone } : {}),
                trigger: "on_first_open",
              },
              { signal: briefingAbortController.signal },
            )
              .then((runRes) => {
                if (briefingTimeoutId) clearTimeout(briefingTimeoutId);
                if (resolveReqIdRef.current !== reqId) return;
                if (runRes.fallback) {
                  setWorkspaceFallbackBlock(
                    buildFallbackBriefingBlock(runRes.fallbackReason ?? undefined),
                  );
                } else if (runRes.triggered) {
                  setSessionStatus("working");
                }
                void refreshWorkspaceHistory();
              })
              .catch((err) => {
                if (briefingTimeoutId) clearTimeout(briefingTimeoutId);
                if (resolveReqIdRef.current !== reqId) return;
                const reason =
                  err instanceof Error && err.name === "AbortError"
                    ? "晨报生成超时，请直接提问或稍后重试。"
                    : err instanceof Error
                      ? err.message
                      : undefined;
                setWorkspaceFallbackBlock(buildFallbackBriefingBlock(reason));
              });
          } else {
            void refreshWorkspaceHistory();
          }
        } else {
          if (res.customerAccessExpired && customerId) {
            notifyCustomerAccessExpired(customerId);
          }

          const defaultView = resolveDefaultActiveView(
            initialEvents,
            nextPeers,
            {
              forceNew: shouldForceNew,
            },
          );
          if (defaultView.mode === "peer") {
            setActivePeerSessionId(defaultView.peerSessionId);
            setPeerStatus(nextPeers[0]?.status || "idle");
          } else {
            setActivePeerSessionId(null);
          }

          // Load read-only consult targets quietly (non-fatal on older Hubs)
          void listEmbedConsultTargets(res.sessionId)
            .then((tRes) => {
              if (resolveReqIdRef.current !== reqId) return;
              const list = tRes.targets ?? [];
              setConsultTargets(list);
              setConsultTargetHandle(list[0]?.handle ?? "");
            })
            .catch(() => {
              if (resolveReqIdRef.current === reqId) setConsultTargets([]);
            });
        }

        const unsub = subscribeEmbedEvents(res.sessionId, highestSeq, {
          onEvent: (incoming) => {
            if (resolveReqIdRef.current !== reqId) return;
            if (incoming.seq <= maxSeqRef.current) return;
            maxSeqRef.current = incoming.seq;
            setEvents((prev) => [...prev, incoming]);
            if (incoming.event.type === "agent_message_chunk") {
              setWorkspaceFallbackBlock(null);
            }
            if (incoming.event.type === "user_message") {
              setOwnLastActivityAt(Date.now());
            } else if (incoming.event.type === "turn_ended") {
              setSessionStatus("idle");
              setOwnLastActivityAt(Date.now());
              void refreshOutputs(res.sessionId);
              if (isWorkspaceModeRef.current) {
                void refreshWorkspaceHistory();
              }
            } else if (
              incoming.event.type === "agent_message_chunk" ||
              incoming.event.type === "thought_chunk" ||
              incoming.event.type === "tool_call"
            ) {
              setSessionStatus("working");
            }
          },
          onStatus: (nextStatus) => {
            if (resolveReqIdRef.current !== reqId) return;
            setSessionStatus(nextStatus);
            if (nextStatus === "idle") {
              void refreshOutputs(res.sessionId);
            }
          },
          onError: (err) => {
            if (resolveReqIdRef.current !== reqId) return;
            if (
              err instanceof EmbedApiError &&
              err.status === 401 &&
              !isCustomerAccessExpiredError(err)
            ) {
              setAuthExpired(true);
              return;
            }
          },
          onAuthExpired: () => {
            if (resolveReqIdRef.current !== reqId) return;
            setAuthExpired(true);
          },
        });
        unsubscribeRef.current = unsub;
      })
      .catch((err) => {
        if (resolveReqIdRef.current !== reqId) return;
        setLoadingSession(false);
        setSessionStatus("error");
        setSessionError(
          err instanceof Error
            ? err.message
            : isWorkspaceMode
              ? "加载工作区会话失败"
              : "加载客户会话失败",
        );
      });

    return () => {
      if (briefingTimeoutId) clearTimeout(briefingTimeoutId);
      briefingAbortController.abort();
      if (resolveReqIdRef.current === reqId) {
        unsubscribeRef.current?.();
        unsubscribeRef.current = null;
      }
    };
    // We intentionally only re-resolve on scopeType/customerId/partitionKey/forceNewCounter!
    // Metadata updates (customerName/threadId/channel) are forwarded with turns,
    // and async customerAccessToken refreshes are handled seamlessly below without wiping draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    authReady,
    authExpired,
    scopeType,
    customerId,
    activePartitionRequest,
    forceNewCounter,
    notifyCustomerAccessExpired,
    refreshOutputs,
    refreshWorkspaceHistory,
    revokeAllBlobs,
  ]);

  // Seamlessly refresh peerSessions when a fresh customerAccessToken arrives for the active customer
  // without wiping the user's draft input or resetting their own active SSE stream.
  React.useEffect(() => {
    if (
      !authReady ||
      authExpired ||
      isWorkspaceMode ||
      !customerId ||
      !activeCustomerToken ||
      !sessionId
    ) {
      return;
    }
    if (lastResolvedTokenRef.current[customerId] === activeCustomerToken) {
      return;
    }
    lastResolvedTokenRef.current[customerId] = activeCustomerToken;

    let cancelled = false;
    void resolveEmbedSession(
      {
        customerId,
        customerName,
        threadId,
        channel,
      },
      { customerAccessToken: activeCustomerToken },
    )
      .then((res) => {
        if (cancelled) return;
        const nextPeers = res.peerSessions ?? [];
        setPeerSessions(nextPeers);
        if (res.customerName?.trim()) {
          setResolvedCustomerName(res.customerName.trim());
        }
        if (res.lastTurnAt !== undefined && res.lastTurnAt !== null) {
          setOwnLastActivityAt(res.lastTurnAt);
        }
        if (res.customerAccessExpired) {
          notifyCustomerAccessExpired(customerId);
        }
        setActivePeerSessionId((prevActive) => {
          if (prevActive) {
            return nextPeers.some((p) => p.sessionId === prevActive)
              ? prevActive
              : null;
          }
          if (
            !userManuallySelectedViewRef.current &&
            ownEventsLenRef.current === 0 &&
            !draftRef.current.trim() &&
            nextPeers.length > 0
          ) {
            setPeerStatus(nextPeers[0].status || "idle");
            return nextPeers[0].sessionId;
          }
          return null;
        });
        setComposerError((prev) =>
          prev && prev.includes("访问凭证") ? null : prev,
        );
      })
      .catch(() => {
        // Non-fatal: keep existing own session untouched
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeCustomerToken,
    authExpired,
    authReady,
    channel,
    customerId,
    customerName,
    notifyCustomerAccessExpired,
    sessionId,
    threadId,
  ]);

  // Load colleague peer session events + outputs + live SSE when viewing a peer session
  React.useEffect(() => {
    if (!authReady || authExpired || !customerId || !activePeerSessionId) {
      peerUnsubscribeRef.current?.();
      peerUnsubscribeRef.current = null;
      return;
    }

    const reqId = peerReqIdRef.current + 1;
    peerReqIdRef.current = reqId;
    peerUnsubscribeRef.current?.();
    peerUnsubscribeRef.current = null;

    const token = customerTokensRef.current[customerId] ?? activeCustomerToken;
    setLoadingPeerSession(true);
    setPeerSessionError(null);
    setPeerAccessExpired(false);
    setPeerEvents([]);
    setPeerOutputs([]);

    void Promise.all([
      fetchEmbedSessionEvents(activePeerSessionId, {
        fromSeq: 0,
        customerAccessToken: token,
      }),
      listEmbedOutputs(activePeerSessionId, {
        customerAccessToken: token,
      }).catch((err) => {
        if (isCustomerAccessExpiredError(err)) throw err;
        return { files: [] as EmbedOutputFile[] };
      }),
    ])
      .then(([eventsRes, outputsRes]) => {
        if (peerReqIdRef.current !== reqId) return;
        const initialPeerEvents = eventsRes.events ?? [];
        const highestSeq = computeHighestLoadedSeq(initialPeerEvents);
        peerMaxSeqRef.current = highestSeq;
        setPeerEvents(initialPeerEvents);
        setPeerOutputs(outputsRes.files ?? []);
        setLoadingPeerSession(false);
        setViewedPeerAt((prev) => ({
          ...prev,
          [activePeerSessionId]: Date.now(),
        }));

        const unsub = subscribeEmbedEvents(
          activePeerSessionId,
          highestSeq,
          {
            onEvent: (incoming) => {
              if (peerReqIdRef.current !== reqId) return;
              if (incoming.seq <= peerMaxSeqRef.current) return;
              peerMaxSeqRef.current = incoming.seq;
              setPeerEvents((prev) => [...prev, incoming]);
              if (incoming.event.type === "turn_ended") {
                setPeerStatus("idle");
                setPeerSessions((prev) =>
                  prev.map((p) =>
                    p.sessionId === activePeerSessionId
                      ? { ...p, status: "idle", lastTurnAt: Date.now() }
                      : p,
                  ),
                );
                void refreshPeerOutputs(activePeerSessionId, customerId, token);
              } else if (
                incoming.event.type === "agent_message_chunk" ||
                incoming.event.type === "thought_chunk" ||
                incoming.event.type === "tool_call"
              ) {
                setPeerStatus("working");
                setPeerSessions((prev) =>
                  prev.map((p) =>
                    p.sessionId === activePeerSessionId
                      ? { ...p, status: "working" }
                      : p,
                  ),
                );
              }
            },
            onStatus: (nextStatus) => {
              if (peerReqIdRef.current !== reqId) return;
              setPeerStatus(nextStatus);
              setPeerSessions((prev) =>
                prev.map((p) =>
                  p.sessionId === activePeerSessionId
                    ? { ...p, status: nextStatus }
                    : p,
                ),
              );
              if (nextStatus === "idle") {
                void refreshPeerOutputs(activePeerSessionId, customerId, token);
              }
            },
            onCustomerAccessExpired: () => {
              if (peerReqIdRef.current !== reqId) return;
              setPeerAccessExpired(true);
              notifyCustomerAccessExpired(customerId);
            },
            onError: (err) => {
              if (peerReqIdRef.current !== reqId) return;
              if (isCustomerAccessExpiredError(err)) {
                setPeerAccessExpired(true);
                notifyCustomerAccessExpired(customerId);
                return;
              }
              if (err instanceof EmbedApiError && err.status === 401) {
                setAuthExpired(true);
              }
            },
            onAuthExpired: () => {
              if (peerReqIdRef.current !== reqId) return;
              setAuthExpired(true);
            },
          },
          { customerAccessToken: token },
        );
        peerUnsubscribeRef.current = unsub;
      })
      .catch((err) => {
        if (peerReqIdRef.current !== reqId) return;
        setLoadingPeerSession(false);
        if (isCustomerAccessExpiredError(err)) {
          setPeerAccessExpired(true);
          notifyCustomerAccessExpired(customerId);
          return;
        }
        setPeerSessionError(
          err instanceof Error ? err.message : "加载同事对话失败",
        );
      });

    return () => {
      if (peerReqIdRef.current === reqId) {
        peerUnsubscribeRef.current?.();
        peerUnsubscribeRef.current = null;
      }
    };
  }, [
    activeCustomerToken,
    activePeerSessionId,
    authExpired,
    authReady,
    customerId,
    notifyCustomerAccessExpired,
    refreshPeerOutputs,
  ]);

  const activePeerSession = React.useMemo(
    () =>
      activePeerSessionId
        ? (peerSessions.find((p) => p.sessionId === activePeerSessionId) ??
          null)
        : null,
    [activePeerSessionId, peerSessions],
  );
  const isViewingPeer = activePeerSession !== null;
  const viewedSessionId = activePeerSession?.sessionId ?? sessionId;
  const viewedEvents = isViewingPeer ? peerEvents : events;
  const viewedOutputs = isViewingPeer ? peerOutputs : outputs;
  const viewedStatus = isViewingPeer ? peerStatus : sessionStatus;
  const viewedSessionError = isViewingPeer ? peerSessionError : sessionError;
  const viewedLoading = isViewingPeer ? loadingPeerSession : loadingSession;
  const viewedCustomerAccessToken = isViewingPeer ? activeCustomerToken : null;

  // Close lightbox when switching between own and colleague peer sessions
  React.useEffect(() => {
    setLightbox(null);
  }, [activePeerSessionId]);

  const handleOutputBlobError = React.useCallback(
    (err: unknown) => {
      if (isCustomerAccessExpiredError(err) && customerId) {
        setPeerAccessExpired(true);
        notifyCustomerAccessExpired(customerId);
      }
    },
    [customerId, notifyCustomerAccessExpired],
  );

  const outputModifiedByName = React.useMemo(() => {
    const map = new Map<string, string | number>();
    for (const file of viewedOutputs) {
      map.set(file.name, file.modifiedAt);
    }
    return map;
  }, [viewedOutputs]);

  // Refresh outputs list when the Files drawer opens
  const handleRefreshViewedOutputs = React.useCallback(async () => {
    if (!viewedSessionId) return;
    setFilesRefreshing(true);
    try {
      if (isViewingPeer && customerId) {
        await refreshPeerOutputs(
          viewedSessionId,
          customerId,
          viewedCustomerAccessToken,
        );
      } else {
        await refreshOutputs(viewedSessionId);
      }
    } finally {
      setFilesRefreshing(false);
    }
  }, [
    customerId,
    isViewingPeer,
    refreshOutputs,
    refreshPeerOutputs,
    viewedCustomerAccessToken,
    viewedSessionId,
  ]);

  React.useEffect(() => {
    if (!filesOpen || !viewedSessionId) return;
    void handleRefreshViewedOutputs();
  }, [filesOpen, handleRefreshViewedOutputs, viewedSessionId]);

  // Load thumbnails when Files drawer is open, refresh stale cached images,
  // and retry images that previously 404'd before the file appeared in viewedOutputs.
  React.useEffect(() => {
    const cache = blobCacheRef.current;
    if (!cache || !viewedSessionId || viewedOutputs.length === 0) return;
    const imageFiles = viewedOutputs.filter((file) => isEmbedImageOutput(file));
    for (const file of imageFiles) {
      const existing = cache.get(viewedSessionId, file.name);
      const isStale =
        existing !== null &&
        existing.modifiedAt !== null &&
        existing.modifiedAt !== file.modifiedAt;
      const hadError =
        !peerAccessExpired && cache.getError(viewedSessionId, file.name) !== null;
      if (filesOpen || isStale || hadError) {
        void cache.load(viewedSessionId, file.name, {
          customerAccessToken: viewedCustomerAccessToken,
          modifiedAt: file.modifiedAt,
          force: hadError,
          onError: handleOutputBlobError,
        });
      }
    }
  }, [
    filesOpen,
    handleOutputBlobError,
    peerAccessExpired,
    viewedCustomerAccessToken,
    viewedOutputs,
    viewedSessionId,
  ]);

  const chatItems: EmbedChatItem[] = React.useMemo(
    () => buildEmbedChatItems(viewedEvents),
    [viewedEvents],
  );

  // Collect entities across visible assistant messages (offdesk-cards + kitik://customer links)
  // for live authoritative host status overlay queries.
  const visibleStatusEntities = React.useMemo(() => {
    const markdowns: string[] = [];
    for (const item of chatItems) {
      if (item.kind === "assistant" && item.text) {
        markdowns.push(item.text);
      }
    }
    return collectQueryStatusEntities(markdowns);
  }, [chatItems]);

  const visibleStatusEntitiesKey = React.useMemo(
    () =>
      visibleStatusEntities
        .map(
          (e) =>
            `${e.entityType}:${e.entityId}:${e.since ?? ""}:${e.issueVersion ?? ""}`,
        )
        .join("|"),
    [visibleStatusEntities],
  );

  React.useEffect(() => {
    visibleStatusEntitiesRef.current = visibleStatusEntities;
  }, [visibleStatusEntities]);

  // Live Status Query Trigger 1: initial render & when new messages with cards/customer links arrive
  React.useEffect(() => {
    if (!authReady || authExpired || visibleStatusEntities.length === 0) return;
    queryHostEntityStatuses(visibleStatusEntities);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, authExpired, visibleStatusEntitiesKey, queryHostEntityStatuses]);

  // Live Status Query Trigger 2: re-query authoritative status when document becomes visible
  React.useEffect(() => {
    if (typeof document === "undefined") return;
    const handleVisibilityChange = () => {
      if (document.visibilityState !== "visible") return;
      if (visibleStatusEntitiesRef.current.length === 0) return;
      queryHostEntityStatuses(visibleStatusEntitiesRef.current);
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [queryHostEntityStatuses]);

  const ownTurnCount = React.useMemo(
    () => computeOwnTurnCount(events),
    [events],
  );

  const isWorking =
    sessionStatus === "working" ||
    sessionStatus === "running" ||
    sessionStatus === "thinking" ||
    sessionStatus === "starting";
  const isViewedWorking =
    viewedStatus === "working" ||
    viewedStatus === "running" ||
    viewedStatus === "thinking" ||
    viewedStatus === "starting";

  const interruptedTurn = React.useMemo(
    () => (viewedLoading ? null : detectInterruptedTurn(viewedEvents, viewedStatus)),
    [viewedEvents, viewedLoading, viewedStatus],
  );
  const hasInterruptedTurn = Boolean(interruptedTurn);

  const scrollConversationKey = React.useMemo(
    () =>
      buildEmbedScrollConversationKey({
        customerId: isWorkspaceMode
          ? `workspace:${resolvedPartitionKey ?? activePartitionRequest ?? ""}`
          : customerId,
        viewedSessionId,
        activePeerSessionId,
      }),
    [
      activePartitionRequest,
      activePeerSessionId,
      customerId,
      isWorkspaceMode,
      resolvedPartitionKey,
      viewedSessionId,
    ],
  );
  const lastViewedEventSeq =
    viewedEvents.length > 0 ? viewedEvents[viewedEvents.length - 1]!.seq : 0;

  const handleStreamScroll = React.useCallback(() => {
    const el = streamContainerRef.current;
    if (!el) return;
    scrollStateRef.current = updateEmbedScrollNearBottom(
      scrollStateRef.current,
      el,
    );
  }, []);

  const armForceScrollBottom = React.useCallback(() => {
    scrollStateRef.current = markEmbedUserSentMessage(scrollStateRef.current);
    performEmbedStreamScrollToBottom(
      streamContainerRef.current,
      streamEndRef.current,
    );
  }, []);

  // Instant bottom snap on mount / customer / session / peer switch (before paint,
  // zero top flash or smooth animation), plus sticky-bottom auto-follow for
  // same-session streaming only when near bottom or right after user send.
  useIsomorphicLayoutEffect(() => {
    const { nextState, action } = resolveEmbedScrollTransition(
      scrollStateRef.current,
      {
        conversationKey: scrollConversationKey,
        eventCount: viewedEvents.length,
        lastEventSeq: lastViewedEventSeq,
        isLoading: viewedLoading,
      },
    );
    scrollStateRef.current = nextState;

    if (action === "none") {
      return;
    }

    performEmbedStreamScrollToBottom(
      streamContainerRef.current,
      streamEndRef.current,
    );

    if (action === "instant" && typeof window !== "undefined") {
      const rafId = window.requestAnimationFrame(() => {
        if (scrollStateRef.current.isNearBottom) {
          performEmbedStreamScrollToBottom(
            streamContainerRef.current,
            streamEndRef.current,
          );
        }
      });
      return () => {
        window.cancelAnimationFrame(rafId);
      };
    }
  }, [
    scrollConversationKey,
    viewedEvents.length,
    lastViewedEventSeq,
    viewedLoading,
    isViewedWorking,
    hasInterruptedTurn,
  ]);

  const statusIndicator = resolveStatusIndicator(
    viewedStatus,
    authExpired,
    Boolean(viewedSessionError),
    Boolean(interruptedTurn),
  );

  const handleSwitchToOwn = React.useCallback(() => {
    userManuallySelectedViewRef.current = true;
    setActivePeerSessionId(null);
  }, []);

  const handleSelectPeerSession = React.useCallback(
    (peer: PeerSessionSummary) => {
      userManuallySelectedViewRef.current = true;
      setActivePeerSessionId(peer.sessionId);
      setPeerStatus(peer.status || "idle");
      setViewedPeerAt((prev) => ({ ...prev, [peer.sessionId]: Date.now() }));
    },
    [],
  );

  const handleContinueFromPeer = React.useCallback(
    (peer: Pick<PeerSessionSummary, "sessionId" | "displayName">) => {
      userManuallySelectedViewRef.current = true;
      setActivePeerSessionId(null);
      setPendingContinueFrom({
        sessionId: peer.sessionId,
        displayName: peer.displayName,
      });
      setComposerError(null);
      if (typeof window !== "undefined") {
        window.requestAnimationFrame(() => {
          composerTextareaRef.current?.focus();
        });
      }
    },
    [],
  );

  const handleStartKitikAuth = React.useCallback(async () => {
    setStartingKitikAuth(true);
    try {
      const res = await startKitikAuth();
      setKitikAuth(res);
    } catch (err) {
      setKitikAuth((prev) => ({
        authenticated: false,
        userCode: prev?.userCode,
        verificationUrl: prev?.verificationUrl,
        error: err instanceof Error ? err.message : "启动 Kitik 授权失败",
      }));
    } finally {
      setStartingKitikAuth(false);
    }
  }, []);

  const handleCopyKitikCode = React.useCallback(async (code: string) => {
    const ok = await copyTextToClipboard(code);
    if (ok) {
      setCodeCopied(true);
      window.setTimeout(() => setCodeCopied(false), 1800);
    }
  }, []);

  const handleUploadFiles = React.useCallback(
    async (fileList: readonly File[]) => {
      if (!sessionId || fileList.length === 0) return;
      setUploading(true);
      setComposerError(null);
      try {
        for (let i = 0; i < fileList.length; i += 1) {
          const file = fileList[i];
          const dataBase64 = await fileToBase64(file);
          const name = file.name?.trim() || buildPastedFileName(file, i);
          const uploaded = await uploadEmbedFile(sessionId, {
            name,
            dataBase64,
          });
          setUploads((prev) => [
            ...prev,
            {
              id: `${uploaded.filename}-${Date.now()}-${i}`,
              filename: uploaded.filename,
              path: uploaded.path || `./uploads/${uploaded.filename}`,
              size: uploaded.size,
            },
          ]);
        }
      } catch (err) {
        setComposerError(
          err instanceof Error ? err.message : "附件上传失败",
        );
      } finally {
        setUploading(false);
      }
    },
    [sessionId],
  );

  const handlePaste = React.useCallback(
    (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
      const items = event.clipboardData?.items;
      if (!items || items.length === 0) return;
      const files: File[] = [];
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (item.kind === "file") {
          const file = item.getAsFile();
          if (file) {
            const renamed =
              file.name && file.name !== "image.png"
                ? file
                : new File([file], buildPastedFileName(file, files.length), {
                    type: file.type || "image/png",
                  });
            files.push(renamed);
          }
        }
      }
      if (files.length > 0) {
        event.preventDefault();
        void handleUploadFiles(files);
      }
    },
    [handleUploadFiles],
  );

  const handleFileInputChange = React.useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const picked = event.target.files ? Array.from(event.target.files) : [];
      event.target.value = "";
      if (picked.length > 0) {
        void handleUploadFiles(picked);
      }
    },
    [handleUploadFiles],
  );

  const handleDrop = React.useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      setDragActive(false);
      const dropped = event.dataTransfer?.files
        ? Array.from(event.dataTransfer.files)
        : [];
      if (dropped.length > 0) {
        void handleUploadFiles(dropped);
      }
    },
    [handleUploadFiles],
  );

  const handleSend = React.useCallback(async () => {
    if (!sessionId || sending || uploading || authExpired || isViewingPeer) {
      return;
    }
    const trimmed = draft.trim();
    if (!trimmed && uploads.length === 0) return;

    const uploadRefs = uploads.map((chip) =>
      chip.path.startsWith("./uploads/")
        ? chip.path
        : `./uploads/${chip.filename}`,
    );
    const fullText = [trimmed, ...uploadRefs].filter(Boolean).join("\n");
    const continueTarget = pendingContinueFrom;
    const customerToken =
      continueTarget && customerId
        ? (customerTokensRef.current[customerId] ?? activeCustomerToken)
        : null;

    setSending(true);
    setComposerError(null);
    setDraft("");
    const previousUploads = uploads;
    setUploads([]);
    setPendingContinueFrom(null);
    setSessionStatus("working");
    setOwnLastActivityAt(Date.now());
    userManuallySelectedViewRef.current = true;
    armForceScrollBottom();

    try {
      await sendEmbedTurn(
        sessionId,
        {
          text: fullText,
          customerName: context?.customerName,
          threadId: context?.threadId,
          channel: context?.channel,
          ...(continueTarget
            ? { continueFromSessionId: continueTarget.sessionId }
            : {}),
        },
        continueTarget ? { customerAccessToken: customerToken } : undefined,
      );
    } catch (err) {
      setDraft(trimmed);
      setUploads(previousUploads);
      setPendingContinueFrom(continueTarget);
      setSessionStatus("idle");
      if (isCustomerAccessExpiredError(err) && customerId) {
        notifyCustomerAccessExpired(customerId);
        setComposerError(
          "同事对话访问凭证已过期，正在自动刷新，请稍后重试发送。",
        );
      } else {
        setComposerError(
          err instanceof Error ? err.message : "发送消息失败",
        );
      }
    } finally {
      setSending(false);
    }
  }, [
    activeCustomerToken,
    armForceScrollBottom,
    authExpired,
    context?.channel,
    context?.customerName,
    context?.threadId,
    customerId,
    draft,
    isViewingPeer,
    notifyCustomerAccessExpired,
    pendingContinueFrom,
    sending,
    sessionId,
    uploading,
    uploads,
  ]);

  const handleCancel = React.useCallback(async () => {
    if (!sessionId || isViewingPeer) return;
    try {
      await cancelEmbedSession(sessionId);
      setSessionStatus("idle");
    } catch (err) {
      setComposerError(err instanceof Error ? err.message : "停止生成失败");
    }
  }, [isViewingPeer, sessionId]);

  const handleQuickRetryTurn = React.useCallback(
    async (textToSend: string) => {
      const trimmed = textToSend.trim();
      if (
        !sessionId ||
        !trimmed ||
        sending ||
        uploading ||
        authExpired ||
        isViewingPeer
      ) {
        return;
      }
      setSending(true);
      setComposerError(null);
      setSessionStatus("working");
      setOwnLastActivityAt(Date.now());
      userManuallySelectedViewRef.current = true;
      armForceScrollBottom();
      try {
        await sendEmbedTurn(sessionId, {
          text: trimmed,
          customerName: context?.customerName ?? resolvedCustomerName ?? undefined,
          threadId: context?.threadId,
          channel: context?.channel,
        });
      } catch (err) {
        setSessionStatus("disconnected");
        setComposerError(
          err instanceof Error ? err.message : "重新发送失败",
        );
      } finally {
        setSending(false);
      }
    },
    [
      armForceScrollBottom,
      authExpired,
      context?.channel,
      context?.customerName,
      context?.threadId,
      isViewingPeer,
      resolvedCustomerName,
      sending,
      sessionId,
      uploading,
    ],
  );

  const handleDownloadOutputByName = React.useCallback(
    async (outputName: string) => {
      if (!viewedSessionId) return;
      const downloadName = outputName.split("/").pop() || outputName;
      const cached = blobCacheRef.current?.get(viewedSessionId, outputName);
      if (cached) {
        triggerBlobDownload(cached.blob, downloadName);
        return;
      }
      setDownloadingName(outputName);
      try {
        const result = await fetchEmbedOutputBlob(viewedSessionId, outputName, {
          customerAccessToken: viewedCustomerAccessToken,
        });
        triggerBlobDownload(result.blob, downloadName);
        URL.revokeObjectURL(result.url);
      } catch (err) {
        if (isCustomerAccessExpiredError(err) && customerId) {
          setPeerAccessExpired(true);
          notifyCustomerAccessExpired(customerId);
        } else if (isViewingPeer) {
          setPeerSessionError(
            err instanceof Error ? err.message : "下载文件失败",
          );
        } else {
          setComposerError(err instanceof Error ? err.message : "下载文件失败");
        }
      } finally {
        setDownloadingName((curr) => (curr === outputName ? null : curr));
      }
    },
    [
      customerId,
      isViewingPeer,
      notifyCustomerAccessExpired,
      viewedCustomerAccessToken,
      viewedSessionId,
    ],
  );

  const handleDownloadOutput = React.useCallback(
    async (file: EmbedOutputFile) => {
      await handleDownloadOutputByName(file.name);
    },
    [handleDownloadOutputByName],
  );

  const handlePreviewOutputByName = React.useCallback(
    (outputName: string, label?: string) => {
      if (!viewedSessionId) return;
      const cache = blobCacheRef.current;
      if (!cache) return;
      const downloadName = outputName.split("/").pop() || outputName;
      const cached = cache.get(viewedSessionId, outputName);
      // Open the Lightbox immediately so uncached image links show MediaLightbox's
      // loading spinner right away instead of appearing unresponsive while fetching.
      setLightbox({
        outputName,
        name: label || outputName,
        downloadName,
        ...(cached ? { url: cached.url, blob: cached.blob } : {}),
      });
      if (!cached) {
        void cache.load(viewedSessionId, outputName, {
          customerAccessToken: viewedCustomerAccessToken,
          modifiedAt: outputModifiedByName.get(outputName) ?? null,
          onError: handleOutputBlobError,
        });
      }
    },
    [
      handleOutputBlobError,
      outputModifiedByName,
      viewedCustomerAccessToken,
      viewedSessionId,
    ],
  );

  const lightboxState = React.useMemo<{
    items: MediaLightboxItem[];
    activeIndex: number;
  } | null>(() => {
    if (!lightbox) return null;
    const cache = blobCacheRef.current;
    const makeResolveUrl = (fileName: string) =>
      viewedSessionId && cache
        ? async () => {
            const hit = cache.get(viewedSessionId, fileName);
            if (hit) return hit.url;
            const loaded = await cache.load(viewedSessionId, fileName, {
              customerAccessToken: viewedCustomerAccessToken,
              modifiedAt: outputModifiedByName.get(fileName) ?? null,
              force: Boolean(cache.getError(viewedSessionId, fileName)),
              onError: handleOutputBlobError,
            });
            if (!loaded) {
              throw new Error(
                cache.getError(viewedSessionId, fileName) || "图片加载失败",
              );
            }
            return loaded.url;
          }
        : undefined;

    const imageOutputs = viewedOutputs.filter((file) =>
      isEmbedImageOutput(file),
    );
    const items: MediaLightboxItem[] = imageOutputs.map((file) => {
      const cachedEntry =
        viewedSessionId && cache ? cache.get(viewedSessionId, file.name) : null;
      const resolvedSrc =
        file.name === lightbox.outputName
          ? (lightbox.url ?? cachedEntry?.url)
          : cachedEntry?.url;
      const fileDownloadName = file.name.split("/").pop() || file.name;
      return {
        id: file.name,
        name:
          file.name === lightbox.outputName ? lightbox.name : fileDownloadName,
        subtitle: file.name,
        kind: "image",
        src: resolvedSrc,
        resolveUrl: resolvedSrc ? undefined : makeResolveUrl(file.name),
        onDownload: async () => {
          await handleDownloadOutputByName(file.name);
        },
      };
    });

    let activeIndex = items.findIndex((it) => it.id === lightbox.outputName);
    if (activeIndex < 0) {
      const cachedEntry =
        viewedSessionId && cache
          ? cache.get(viewedSessionId, lightbox.outputName)
          : null;
      const resolvedSrc = lightbox.url ?? cachedEntry?.url;
      const fallbackBlob = lightbox.blob ?? cachedEntry?.blob;
      items.unshift({
        id: lightbox.outputName,
        name: lightbox.name,
        subtitle: lightbox.outputName,
        kind: "image",
        src: resolvedSrc,
        resolveUrl: resolvedSrc
          ? undefined
          : makeResolveUrl(lightbox.outputName),
        onDownload: async () => {
          if (fallbackBlob) {
            triggerBlobDownload(fallbackBlob, lightbox.downloadName);
            return;
          }
          await handleDownloadOutputByName(lightbox.outputName);
        },
      });
      activeIndex = 0;
    }

    return { items, activeIndex };
  }, [
    handleDownloadOutputByName,
    handleOutputBlobError,
    lightbox,
    outputModifiedByName,
    viewedCustomerAccessToken,
    viewedOutputs,
    viewedSessionId,
  ]);

  const embedOutputsResolver = React.useMemo<
    EmbedOutputsImageResolver | undefined
  >(() => {
    // Reference blobCacheVersion so AssistantMarkdownContent re-renders when cached blobs resolve
    void blobCacheVersion;
    if (!viewedSessionId) return undefined;
    const cache = blobCacheRef.current;
    if (!cache) return undefined;
    return {
      matchOutputName: (src: string) =>
        resolveEmbedOutputName(src, viewedOutputs, {
          sessionId: viewedSessionId,
        }),
      getState: (outputName: string) =>
        cache.getState(viewedSessionId, outputName),
      ensureLoaded: (outputName: string, opts?: { force?: boolean }) => {
        void cache.load(viewedSessionId, outputName, {
          customerAccessToken: viewedCustomerAccessToken,
          modifiedAt: outputModifiedByName.get(outputName) ?? null,
          force: opts?.force,
          onError: handleOutputBlobError,
        });
      },
      onPreview: (outputName: string, label?: string) => {
        handlePreviewOutputByName(outputName, label);
      },
      onDownload: (outputName: string) => {
        void handleDownloadOutputByName(outputName);
      },
    };
  }, [
    blobCacheVersion,
    handleDownloadOutputByName,
    handleOutputBlobError,
    handlePreviewOutputByName,
    outputModifiedByName,
    viewedCustomerAccessToken,
    viewedOutputs,
    viewedSessionId,
  ]);

  const handleComposerKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (
        event.key === "Enter" &&
        !event.shiftKey &&
        !event.nativeEvent.isComposing &&
        event.keyCode !== 229
      ) {
        event.preventDefault();
        void handleSend();
      }
    },
    [handleSend],
  );

  // Refresh consult list whenever consult dialog opens
  const refreshConsults = React.useCallback(async () => {
    if (!sessionId) return;
    setConsultLoading(true);
    setConsultError(null);
    try {
      const res = await listEmbedConsults(sessionId);
      setConsults(res.consults ?? []);
    } catch (err) {
      setConsultError(err instanceof Error ? err.message : "加载协查记录失败");
    } finally {
      setConsultLoading(false);
    }
  }, [sessionId]);

  React.useEffect(() => {
    if (consultOpen && sessionId) {
      void refreshConsults();
    }
  }, [consultOpen, refreshConsults, sessionId]);

  const handleCreateConsult = React.useCallback(async () => {
    if (!sessionId || !consultTargetHandle || !consultQuestion.trim() || consultBusy) {
      return;
    }
    setConsultBusy(true);
    setConsultError(null);
    try {
      const res = await createEmbedConsult(sessionId, {
        targetHandle: consultTargetHandle,
        question: consultQuestion.trim(),
        customerId: context?.customerId,
        waitTimeoutMs: 30_000,
      });
      setConsultQuestion("");
      setConsults((prev) => [
        res.consult,
        ...prev.filter((item) => item.id !== res.consult.id),
      ]);
    } catch (err) {
      setConsultError(err instanceof Error ? err.message : "发起协查失败");
    } finally {
      setConsultBusy(false);
    }
  }, [
    consultBusy,
    consultQuestion,
    consultTargetHandle,
    context?.customerId,
    sessionId,
  ]);

  const handleKitikNavigate = React.useCallback(
    (nav: ParsedKitikUri) => {
      if (nav.target === "customer") {
        sendEmbedNavigate(
          {
            target: "customer",
            customerId: nav.customerId,
            targetType: "customer",
            targetId: nav.customerId,
            channel: nav.channel,
            threadId: nav.threadId,
          },
          parentOriginRef.current,
          allowedOriginsRef.current,
        );
        return;
      }
      sendEmbedNavigate(
        {
          target: "message",
          messageId: nav.messageId,
          customerId: context?.customerId || undefined,
          channel: nav.channel,
          threadId: nav.threadId,
        },
        parentOriginRef.current,
        allowedOriginsRef.current,
      );
    },
    [context?.customerId],
  );

  const handleCardNavigate = React.useCallback((item: OffdeskCardItem) => {
    const input = resolveCardNavigateInput(item);
    if (!input) return;
    sendEmbedNavigate(
      input,
      parentOriginRef.current,
      allowedOriginsRef.current,
    );
  }, []);

  const handleRetryMorningBriefing = React.useCallback(async () => {
    if (!sessionId || !isWorkspaceMode || authExpired) return;
    setWorkspaceFallbackBlock(null);
    setComposerError(null);
    try {
      const res = await triggerEmbedWorkspaceRun({
        sessionId,
        kind: "morning_briefing",
        ...(resolvedPartitionKey ? { partitionKey: resolvedPartitionKey } : {}),
        ...(businessTimezone ? { businessTimezone } : {}),
        trigger: "manual",
      });
      if (res.fallback) {
        setWorkspaceFallbackBlock(
          buildFallbackBriefingBlock(res.fallbackReason ?? undefined),
        );
      } else if (res.triggered) {
        setSessionStatus("working");
      }
      void refreshWorkspaceHistory();
    } catch (err) {
      setWorkspaceFallbackBlock(
        buildFallbackBriefingBlock(
          err instanceof Error ? err.message : undefined,
        ),
      );
    }
  }, [
    authExpired,
    businessTimezone,
    isWorkspaceMode,
    refreshWorkspaceHistory,
    resolvedPartitionKey,
    sessionId,
  ]);

  const handleTriggerEveningSummary = React.useCallback(async () => {
    if (!sessionId || !isWorkspaceMode || authExpired || eveningSummaryBusy) {
      return;
    }
    setEveningSummaryBusy(true);
    setComposerError(null);
    try {
      const res = await triggerEmbedWorkspaceRun({
        sessionId,
        kind: "evening_summary",
        ...(resolvedPartitionKey ? { partitionKey: resolvedPartitionKey } : {}),
        ...(businessTimezone ? { businessTimezone } : {}),
        trigger: "manual",
      });
      if (res.fallback) {
        setComposerError(
          res.fallbackReason || "日终总结暂无法生成，请稍后重试。",
        );
      } else if (res.triggered) {
        setSessionStatus("working");
      }
      void refreshWorkspaceHistory();
    } catch (err) {
      setComposerError(
        err instanceof Error ? err.message : "生成日终总结失败",
      );
    } finally {
      setEveningSummaryBusy(false);
    }
  }, [
    authExpired,
    businessTimezone,
    eveningSummaryBusy,
    isWorkspaceMode,
    refreshWorkspaceHistory,
    resolvedPartitionKey,
    sessionId,
  ]);

  const consultTargetItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const target of consultTargets) {
      map[target.handle] = `${target.name} (@${target.handle})`;
    }
    return map;
  }, [consultTargets]);

  const showKitikBanner =
    authReady && !authExpired && kitikAuth !== null && !kitikAuth.authenticated;

  const customerLabel = resolveEmbedCustomerLabel(
    context?.customerName,
    resolvedCustomerName,
    context?.customerId,
  );

  return (
    <div
      data-testid="embed-chat-shell"
      className="flex h-dvh w-full flex-col overflow-hidden bg-background font-sans text-foreground"
      onDragOver={(e) => {
        if (isViewingPeer) return;
        e.preventDefault();
        if (!dragActive) setDragActive(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragActive(false);
      }}
      onDrop={(e) => {
        if (isViewingPeer) {
          e.preventDefault();
          setDragActive(false);
          return;
        }
        handleDrop(e);
      }}
    >
      {/* Minimal embed top bar (320px–520px narrow-pane safe, no @botHandle placeholder) */}
      <EmbedTopBar
        statusIndicator={statusIndicator}
        customerLabel={customerLabel}
        channel={context?.channel}
        showConsult={Boolean(
          !isWorkspaceMode && sessionId && !authExpired && consultTargets.length > 0,
        )}
        showFiles={Boolean(viewedSessionId && !authExpired)}
        filesCount={viewedOutputs.length}
        filesOpen={filesOpen}
        newChatDisabled={!authReady || authExpired || !customerId || loadingSession}
        onOpenConsult={() => setConsultOpen(true)}
        onToggleFiles={() => setFilesOpen((v) => !v)}
        onNewChat={() => {
          userManuallySelectedViewRef.current = true;
          setActivePeerSessionId(null);
          setPendingContinueFrom(null);
          setForceNewCounter((n) => n + 1);
        }}
        isWorkspaceMode={isWorkspaceMode}
        readOnlyBadge={isWorkspaceMode}
        partitionKey={resolvedPartitionKey}
        historyOpen={workspaceHistoryOpen}
        onToggleHistory={() => setWorkspaceHistoryOpen((v) => !v)}
        onTriggerEveningSummary={() => void handleTriggerEveningSummary()}
        eveningSummaryBusy={eveningSummaryBusy}
        eveningSummaryDisabled={
          !authReady || authExpired || !sessionId || loadingSession || isWorking
        }
      />

      {/* Mobile collapsible top history drawer in workspace mode (< 768px) */}
      {isWorkspaceMode && workspaceHistoryOpen && !authExpired ? (
        <WorkspaceHistoryPanel
          items={workspaceHistory}
          activePartitionKey={resolvedPartitionKey}
          todayPartitionKey={todayPartitionKey}
          loading={workspaceHistoryLoading}
          variant="mobile"
          onSelectPartition={(pk) => {
            setSelectedPartitionKey(pk);
            setWorkspaceHistoryOpen(false);
          }}
          onRefresh={() => void refreshWorkspaceHistory()}
        />
      ) : null}

      {/* Compact single-row colleague session switcher (320px-safe, entity mode only) */}
      {!authExpired && !isWorkspaceMode ? (
        <PeerSessionSwitcherBar
          peerSessions={peerSessions}
          activePeerSessionId={activePeerSessionId}
          ownTurnCount={ownTurnCount}
          ownLastActivityAt={ownLastActivityAt}
          viewedPeerAt={viewedPeerAt}
          onSelectOwn={handleSwitchToOwn}
          onSelectPeer={handleSelectPeerSession}
        />
      ) : null}

      {/* Read-only colleague view top banner */}
      {activePeerSession && !authExpired && !isWorkspaceMode ? (
        <PeerReadOnlyBanner
          peer={activePeerSession}
          accessExpired={peerAccessExpired}
          onContinue={() => handleContinueFromPeer(activePeerSession)}
        />
      ) : null}

      {/* Auth expired notice */}
      {authExpired ? (
        <div className="shrink-0 px-3 pt-2.5">
          <NoticeBanner
            data-testid="embed-auth-expired-banner"
            tone="danger"
            icon={<AlertCircle className="size-4 text-danger" />}
            title="登录状态已过期"
            description={
              authError || "已通知父页面刷新凭证，请稍候或在 Kitik 中重新打开。"
            }
          />
        </div>
      ) : null}

      {/* First-time Kitik read-only device login onboarding banner */}
      {showKitikBanner && kitikAuth ? (
        <div className="shrink-0 px-3 pt-2.5">
          <NoticeBanner
            data-testid="embed-kitik-auth-banner"
            tone="brand"
            icon={<ShieldAlert className="size-4 text-brand" />}
            title={
              kitikAuth.userCode
                ? "请在 Kitik 页面输入设备码完成只读授权"
                : "首次使用需授权只读 Kitik 账号"
            }
            description={
              <div className="flex flex-col gap-1">
                {kitikAuth.userCode ? (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <span className="text-foreground-muted">设备码：</span>
                    <Badge
                      variant="mono"
                      size="lg"
                      className="px-2 py-0.5 text-sm font-semibold tracking-widest text-foreground"
                    >
                      {kitikAuth.userCode}
                    </Badge>
                    <Spinner className="size-3 text-brand" />
                    <span className="text-[11px] text-foreground-muted">
                      等待授权完成…
                    </span>
                  </div>
                ) : null}
                <span className="font-medium text-warning">
                  仅勾选只读权限，切勿勾选发送/开票
                </span>
                {kitikAuth.error ? (
                  <span className="text-danger">{kitikAuth.error}</span>
                ) : null}
              </div>
            }
            actions={
              kitikAuth.userCode ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() =>
                      void handleCopyKitikCode(kitikAuth.userCode!)
                    }
                    className="gap-1"
                  >
                    {codeCopied ? (
                      <>
                        <Check className="size-3 text-success" />
                        <span>已复制</span>
                      </>
                    ) : (
                      <>
                        <Copy className="size-3" />
                        <span>复制授权码</span>
                      </>
                    )}
                  </Button>
                  {kitikAuth.verificationUrl ? (
                    <a
                      href={kitikAuth.verificationUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-6 items-center gap-1 rounded-md border border-brand/30 bg-brand px-2.5 text-xs font-medium text-on-brand no-underline transition-opacity hover:opacity-90"
                    >
                      <span>前往 Kitik 授权</span>
                      <ExternalLink className="size-3" />
                    </a>
                  ) : null}
                </>
              ) : (
                <Button
                  type="button"
                  variant="primary"
                  size="xs"
                  disabled={startingKitikAuth}
                  onClick={() => void handleStartKitikAuth()}
                  className="gap-1.5"
                >
                  {startingKitikAuth ? <Spinner className="size-3" /> : null}
                  <span>一键授权只读 Kitik</span>
                </Button>
              )
            }
          />
        </div>
      ) : null}

      {/* Main area: optional collapsible left workspace history rail on desktop + pure chat stream */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {isWorkspaceMode && workspaceHistoryOpen && !authExpired ? (
          <WorkspaceHistoryPanel
            items={workspaceHistory}
            activePartitionKey={resolvedPartitionKey}
            todayPartitionKey={todayPartitionKey}
            loading={workspaceHistoryLoading}
            variant="desktop"
            onSelectPartition={(pk) => setSelectedPartitionKey(pk)}
            onRefresh={() => void refreshWorkspaceHistory()}
          />
        ) : null}

        <main
          ref={streamContainerRef}
          onScroll={handleStreamScroll}
          className="flex min-h-0 flex-1 flex-col overflow-y-auto scroll-auto px-3 py-3 min-[520px]:px-4"
        >
        {viewedSessionError ? (
          <div className="mb-3">
            <NoticeBanner
              data-testid="embed-session-error-banner"
              tone="danger"
              icon={<AlertCircle className="size-4 text-danger" />}
              title={isViewingPeer ? "同事会话加载失败" : "会话加载失败"}
              description={viewedSessionError}
            />
          </div>
        ) : null}

        {!authReady && !authExpired ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 text-xs text-foreground-muted">
            <Spinner className="size-5" />
            <span>正在验证身份…</span>
          </div>
        ) : !hasActiveScope ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-1.5 px-6 text-center">
            <p className="m-0 text-sm font-medium text-foreground">
              等待客户上下文
            </p>
            <p className="m-0 text-xs text-foreground-muted">
              在 Kitik 左侧选择任意客户对话后，将自动加载该客户的专属上下文与历史记录。
            </p>
          </div>
        ) : viewedLoading ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 text-xs text-foreground-muted">
            <Spinner className="size-5" />
            <span>
              {isViewingPeer
                ? "正在加载同事对话…"
                : isWorkspaceMode
                  ? "正在加载今日工作区…"
                  : "正在加载客户会话…"}
            </span>
          </div>
        ) : (
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-3.5">
            {chatItems.length === 0 && !workspaceFallbackBlock ? (
              <div className="py-10 text-center text-xs text-foreground-muted">
                {isViewingPeer
                  ? peerAccessExpired
                    ? "访问凭证正在刷新，稍后将自动加载同事对话记录。"
                    : `暂无 ${activePeerSession?.displayName ?? "同事"} 的可展示对话记录。`
                  : isWorkspaceMode
                    ? "工作区已就绪，可直接提问查询今日待办与跨客户汇总，或点击顶部生成日终总结。"
                    : `已关联客户「${customerLabel}」，直接输入问题、粘贴截图或拖拽文件开始对话。`}
              </div>
            ) : null}

            {workspaceFallbackBlock ? (
              <div
                data-testid="embed-workspace-fallback-card"
                className={EMBED_ASSISTANT_MESSAGE_CLASS}
              >
                <OffdeskCardsBlockView
                  block={workspaceFallbackBlock}
                  hostStatusMap={hostStatusMap}
                  onNavigate={handleCardNavigate}
                  onRetry={() => void handleRetryMorningBriefing()}
                />
              </div>
            ) : null}

            {chatItems.map((item) => {
              switch (item.kind) {
                case "user":
                  return (
                    <div key={item.id} className="flex justify-end">
                      <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-brand px-3.5 py-2 text-sm whitespace-pre-wrap break-words text-on-brand shadow-xs">
                        {item.text}
                      </div>
                    </div>
                  );
                case "thought":
                  return (
                    <CollapsibleThoughtCard key={item.id} text={item.text} />
                  );
                case "tools":
                  return (
                    <CollapsibleToolStepsCard
                      key={item.id}
                      steps={item.steps}
                    />
                  );
                case "assistant":
                  return (
                    <div
                      key={item.id}
                      data-testid="embed-assistant-message"
                      className={EMBED_ASSISTANT_MESSAGE_CLASS}
                    >
                      <AssistantMarkdownContent
                        text={item.text}
                        embedOutputsResolver={embedOutputsResolver}
                        onKitikNavigate={handleKitikNavigate}
                        hostStatusMap={hostStatusMap}
                        onCardNavigate={handleCardNavigate}
                        onRetryBriefing={
                          isWorkspaceMode
                            ? () => void handleRetryMorningBriefing()
                            : undefined
                        }
                      />
                    </div>
                  );
                case "error":
                  return (
                    <NoticeBanner
                      key={item.id}
                      tone="danger"
                      icon={<AlertCircle className="size-4 text-danger" />}
                      title="执行出错"
                      description={item.message}
                    />
                  );
              }
            })}

            {isViewedWorking ? (
              <div className="flex items-center gap-2 px-1 text-xs text-foreground-muted">
                <Spinner className="size-3.5" />
                <span>
                  {isViewingPeer
                    ? `${activePeerSession?.displayName ?? "同事"} 的助手正在处理…`
                    : "助手正在处理…"}
                </span>
              </div>
            ) : null}

            {interruptedTurn ? (
              <NoticeBanner
                data-testid="embed-interrupted-turn-banner"
                tone="danger"
                icon={<AlertCircle className="size-4 text-danger" />}
                title="本轮生成被中断"
                description={
                  interruptedTurn.reason ||
                  (interruptedTurn.hasToolSteps
                    ? "工具步骤已执行但最终回复未输出（服务重启或连接断开），可点击继续完成或重试上一问。"
                    : "连接闪断或服务重启导致本轮未收到回复，可点击重试上一问。")
                }
                actions={
                  !isViewingPeer && !authExpired ? (
                    <>
                      {interruptedTurn.hasToolSteps ? (
                        <Button
                          type="button"
                          variant="primary"
                          size="xs"
                          disabled={sending || uploading}
                          data-testid="embed-continue-interrupted-btn"
                          onClick={() =>
                            void handleQuickRetryTurn(
                              "请基于刚才已执行的步骤继续完成回复。",
                            )
                          }
                          className="gap-1"
                        >
                          <CornerDownRight className="size-3" />
                          <span>继续完成</span>
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        variant={interruptedTurn.hasToolSteps ? "outline" : "primary"}
                        size="xs"
                        disabled={sending || uploading || !interruptedTurn.lastUserText.trim()}
                        data-testid="embed-retry-last-turn-btn"
                        onClick={() =>
                          void handleQuickRetryTurn(interruptedTurn.lastUserText)
                        }
                        className="gap-1"
                      >
                        <RefreshCw className="size-3" />
                        <span>重试上一问</span>
                      </Button>
                    </>
                  ) : undefined
                }
              />
            ) : null}

            <div ref={streamEndRef} />
          </div>
        )}
      </main>
      </div>

      {/* Composer footer (or read-only peer action bar) */}
      {activePeerSession ? (
        <PeerReadOnlyFooter
          onSwitchToOwn={handleSwitchToOwn}
          onContinue={() => handleContinueFromPeer(activePeerSession)}
        />
      ) : (
        <footer
          className={cn(
            "shrink-0 border-t border-border-outline bg-background-secondary/80 px-3 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] transition-colors",
            dragActive && "border-brand bg-brand/5",
          )}
        >
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-2">
            {dragActive ? (
              <div className="flex items-center justify-center gap-1.5 rounded-lg border border-dashed border-brand bg-brand/5 py-2 text-xs font-medium text-brand">
                <Upload className="size-3.5" />
                <span>松开以上传图片或 PDF 附件</span>
              </div>
            ) : null}

            {composerError ? (
              <NoticeBanner
                tone="danger"
                icon={<AlertCircle className="size-3.5 text-danger" />}
                title={composerError}
                actions={
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => setComposerError(null)}
                  >
                    关闭
                  </Button>
                }
              />
            ) : null}

            {pendingContinueFrom ? (
              <ContinueContextChip
                pending={pendingContinueFrom}
                onDismiss={() => setPendingContinueFrom(null)}
              />
            ) : null}

            {uploads.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {uploads.map((chip) => (
                  <Badge
                    key={chip.id}
                    variant="secondary"
                    size="default"
                    className="gap-1.5 py-1 pr-1 pl-2"
                  >
                    <Paperclip className="size-3 shrink-0" />
                    <span className="max-w-[180px] truncate font-mono text-[11px]">
                      {chip.filename}
                    </span>
                    <IconButton
                      aria-label={`移除 ${chip.filename}`}
                      variant="ghost"
                      size="icon-xs"
                      className="size-4"
                      onClick={() =>
                        setUploads((prev) =>
                          prev.filter((item) => item.id !== chip.id),
                        )
                      }
                    >
                      <X className="size-3" />
                    </IconButton>
                  </Badge>
                ))}
              </div>
            ) : null}

            <div className="flex items-end gap-2">
              <FileInput
                inputRef={fileInputRef}
                multiple
                accept="image/*,.pdf,.txt,.md,.csv,.json,.xlsx,.docx"
                onChange={handleFileInputChange}
              />
              <IconButton
                aria-label="上传附件"
                variant="outline"
                size="icon-sm"
                disabled={!sessionId || authExpired || uploading}
                onClick={() => fileInputRef.current?.click()}
                className="mb-0.5 shrink-0"
              >
                {uploading ? (
                  <Spinner className="size-3.5" />
                ) : (
                  <Paperclip className="size-3.5" />
                )}
              </IconButton>

              <div className="min-w-0 flex-1">
                <Textarea
                  ref={composerTextareaRef}
                  size="sm"
                  rows={2}
                  value={draft}
                  disabled={!sessionId || authExpired}
                  placeholder={
                    sessionId
                      ? "输入消息（Enter 发送，Shift+Enter 换行，支持粘贴截图或拖拽文件）"
                      : "等待会话就绪…"
                  }
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={handleComposerKeyDown}
                  onPaste={handlePaste}
                  className="max-h-36 min-h-[44px] resize-none"
                />
              </div>

              {isWorking ? (
                <Button
                  type="button"
                  variant="destructive-outline"
                  size="sm"
                  onClick={() => void handleCancel()}
                  className="mb-0.5 shrink-0 gap-1"
                >
                  <Square className="size-3.5" />
                  <span>停止</span>
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={
                    !sessionId ||
                    authExpired ||
                    sending ||
                    uploading ||
                    (!draft.trim() && uploads.length === 0)
                  }
                  onClick={() => void handleSend()}
                  className="mb-0.5 shrink-0 gap-1"
                >
                  {sending ? (
                    <Spinner className="size-3.5" />
                  ) : (
                    <Send className="size-3.5" />
                  )}
                  <span>发送</span>
                </Button>
              )}
            </div>
          </div>
        </footer>
      )}

      {/* Session Output Files Drawer Dialog (same pattern as Memory dialog) */}
      <Dialog
        open={filesOpen}
        onOpenChange={setFilesOpen}
        maxWidth="md"
        aria-label="生成的文件"
        data-testid="embed-files-dialog"
      >
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <span>生成的文件</span>
            <Badge variant="brand" size="sm">
              {viewedOutputs.length}
            </Badge>
            {activePeerSession ? (
              <Badge variant="neutral" size="sm">
                {activePeerSession.displayName} · 只读
              </Badge>
            ) : null}
          </DialogTitle>
          <DialogDescription>
            {activePeerSession
              ? `查看 ${activePeerSession.displayName} 在当前客户会话中生成的输出文件（outputs，只读）。`
              : "查看当前客户会话生成的输出文件（outputs），支持图片预览与原文件下载。"}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <EmbedFilesDrawerContent
            files={viewedOutputs}
            refreshing={filesRefreshing}
            downloadingName={downloadingName}
            peerDisplayName={activePeerSession?.displayName ?? null}
            getImageState={(outputName) =>
              viewedSessionId && blobCacheRef.current
                ? blobCacheRef.current.getState(viewedSessionId, outputName)
                : { outputName, status: "loading" }
            }
            onRefresh={() => void handleRefreshViewedOutputs()}
            onRetryImage={(outputName) => {
              if (!viewedSessionId || !blobCacheRef.current) return;
              void blobCacheRef.current.load(viewedSessionId, outputName, {
                customerAccessToken: viewedCustomerAccessToken,
                modifiedAt: outputModifiedByName.get(outputName) ?? null,
                force: true,
                onError: handleOutputBlobError,
              });
            }}
            onPreviewImage={(file) =>
              handlePreviewOutputByName(file.name, file.name)
            }
            onDownload={(file) => void handleDownloadOutput(file)}
          />
        </DialogBody>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setFilesOpen(false)}
          >
            关闭
          </Button>
        </DialogFooter>
      </Dialog>

      {/* Controlled Read-Only Cross-Bot Consult Dialog */}
      <Dialog
        open={consultOpen}
        onOpenChange={setConsultOpen}
        maxWidth="md"
        aria-label="同空间只读协查"
        data-testid="embed-consult-dialog"
      >
        <DialogHeader>
          <DialogTitle>同空间只读协查</DialogTitle>
          <DialogDescription>
            针对客户「{customerLabel}」向已授权的内部 Bot 发起只读核查（严禁触发任何对外发送或写操作）。
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3">
          {consultError ? (
            <NoticeBanner
              tone="danger"
              icon={<AlertCircle className="size-4 text-danger" />}
              title={consultError}
            />
          ) : null}

          <div className="flex flex-col gap-2 rounded-lg border border-border-outline bg-background-secondary/50 p-3">
            {consultTargets.length > 1 ? (
              <Select
                items={consultTargetItems}
                value={consultTargetHandle}
                onValueChange={(val) => {
                  if (val) setConsultTargetHandle(val);
                }}
              >
                <SelectTrigger size="sm" data-testid="embed-consult-target-select">
                  <SelectValue placeholder="选择协查 Bot">
                    {consultTargetItems[consultTargetHandle] ?? "选择协查 Bot"}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {consultTargets.map((t) => (
                    <SelectItem key={t.id} value={t.handle}>
                      {consultTargetItems[t.handle]}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            ) : consultTargets[0] ? (
              <div className="flex items-center gap-1.5 text-xs">
                <span className="text-foreground-muted">协查对象：</span>
                <Badge variant="mono" size="sm">
                  @{consultTargets[0].handle}
                </Badge>
                <span className="truncate font-medium text-foreground">
                  {consultTargets[0].name}
                </span>
              </div>
            ) : null}

            <Textarea
              rows={3}
              size="sm"
              value={consultQuestion}
              onChange={(e) => setConsultQuestion(e.target.value)}
              placeholder="输入需要核查的问题（如：该客户最近一笔样品单的出货进度与物流单号？）"
              data-testid="embed-consult-question"
            />
            <div className="flex items-center justify-between gap-2">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={consultLoading}
                onClick={() => void refreshConsults()}
                className="gap-1"
              >
                <RefreshCw className="size-3" />
                <span>刷新回复</span>
              </Button>
              <Button
                type="button"
                variant="primary"
                size="xs"
                disabled={
                  consultBusy ||
                  !consultTargetHandle ||
                  !consultQuestion.trim()
                }
                onClick={() => void handleCreateConsult()}
                data-testid="embed-consult-submit"
                className="gap-1"
              >
                {consultBusy ? (
                  <Spinner className="size-3" />
                ) : (
                  <Send className="size-3" />
                )}
                <span>{consultBusy ? "等待只读回复…" : "发起只读协查"}</span>
              </Button>
            </div>
          </div>

          <div className="flex max-h-64 flex-col gap-2 overflow-y-auto">
            {consultLoading && consults.length === 0 ? (
              <div className="flex items-center gap-2 py-4 text-xs text-foreground-muted">
                <Spinner className="size-3.5" />
                <span>正在加载协查记录…</span>
              </div>
            ) : consults.length === 0 ? (
              <div className="py-4 text-center text-xs text-foreground-muted">
                当前客户会话暂无协查记录。
              </div>
            ) : (
              consults.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-col gap-1.5 rounded-lg border border-border-outline bg-surface p-2.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant="mono" size="sm">
                      @{item.targetBotHandle}
                    </Badge>
                    <Badge
                      variant={
                        item.status === "replied" ? "success" : "warning"
                      }
                      size="sm"
                    >
                      {item.status === "replied"
                        ? "已回复"
                        : item.status === "pending"
                          ? "处理中"
                          : item.status}
                    </Badge>
                  </div>
                  <div className="font-medium text-foreground">
                    问：{item.questionText}
                  </div>
                  {item.replyText ? (
                    <div className="whitespace-pre-wrap rounded-md bg-background-secondary px-2.5 py-1.5 text-foreground-secondary">
                      答：{item.replyText}
                    </div>
                  ) : (
                    <div className="text-[11px] text-foreground-muted">
                      协查已发出，正在等待内部 Bot 返回只读结论，可稍后点击“刷新回复”。
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setConsultOpen(false)}
          >
            关闭
          </Button>
        </DialogFooter>
      </Dialog>

      {/* Image output WeChat/Feishu-style fullscreen lightbox */}
      {lightboxState ? (
        <MediaLightbox
          open
          items={lightboxState.items}
          activeIndex={lightboxState.activeIndex}
          onSelectIndex={(nextIdx) => {
            const nextItem = lightboxState.items[nextIdx];
            if (nextItem) {
              handlePreviewOutputByName(nextItem.id, nextItem.name);
            }
          }}
          onClose={() => setLightbox(null)}
          isZh
          testId="embed-lightbox-dialog"
        />
      ) : null}
    </div>
  );
}
