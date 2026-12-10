// The 助理 page: a conversation list (dispatcher pinned, Bots by latest activity), the thread of
// the chosen one and a composer. It is its own page next to the workbench and never takes over the
// workbench's <main>. Messages come from the Bot's terminal transcript, the same source as the
// terminal chat view; asks come from the Needs-you API. See docs/plans/2026-12-05-assistant-page-spec.md.

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from "react";
import type { SpaceInfo, TerminalInfo } from "@offdesk/shared";
import {
  ArrowLeft,
  ArrowRightLeft,
  ArrowUp,
  Bot,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Info,
  MessageCircle,
  PanelRight,
  Paperclip,
  Plus,
  Settings as SettingsIcon,
  SquareTerminal,
} from "lucide-react";

import {
  DISPATCHER_EMPTY_PREVIEW,
  DISPATCHER_ROLE_LINE,
  buildAssistantRows,
  buildAssistantSections,
  type AssistantSection,
  buildThreadItems,
  composerBlock,
  composerPlaceholder,
  dispatcherMenuState,
  type DispatcherMenuState,
  matchDeliveredSends,
  transcriptFetchMode,
  listPreview,
  liveRowActivity,
  mergeArtifactRefs,
  replaceHandles,
  listTimeLabel,
  rowMark,
  stepVerbZh,
  stripOwnerPrefix,
  systemLineText,
  threadArtifacts,
  threadTimeLabel,
  activityAt,
  type ArtifactRef,
  type ThreadItem,
} from "@/lib/assistantModel";
import { describeBotError } from "@/lib/botErrors";
import {
  ASSISTANT_IMAGE_ACCEPT,
  attachMessageFits,
  buildAttachMessage,
  extractClipboardImageFiles,
} from "@/lib/assistantAttach";
import { lastMentionCards } from "@/lib/assistantDrafts";
import { botStatus } from "@/lib/botsModel";
import { openBotDialog, refreshBots, useTerminalBots } from "@/lib/botsStore";
import type { NeedsYouItem } from "@/lib/orchestrationApi";
import {
  markBotSeen,
  sendToBot,
  sendToDispatcher,
  wakeBot,
  type BotSleepState,
  type TerminalBot,
} from "@/lib/terminalBotsApi";
import {
  getTerminalTranscript,
  mergeTranscriptMessages,
  type TerminalTranscriptMessage,
} from "@/lib/terminalTranscriptApi";
import { useNeedsYou } from "@/lib/useNeedsYou";
import { ActivityStepList } from "./AgentActivityFeed.web";
import { ArtifactCard, ArtifactPreviewModal, DraftMentionCards, useMentionedDrafts } from "./AssistantArtifacts.web";
import {
  AttachmentStrip,
  OwnerBubble,
  useAttachments,
  type SentImage,
} from "./AssistantAttachments.web";
import { AssistantAvatar } from "./AssistantAvatar.web";
import { AssistantRail } from "./AssistantRail.web";
import { DraftArtifactPreview } from "./DraftArtifactPreview.web";
import { isLongProposal, proposalTitle } from "./NeedsYouCards.web";
import { spaceTitle, useTeamPolling } from "./TeamRows.web";
import { TodoCountBadge } from "./todos/TodoCountBadge.web";
import "./AssistantPage.css";

const POLL_MS = 1500;
const INITIAL_LIMIT = 120;
const DISPATCHER = "dispatcher";
const RAIL_KEY = "offdesk:assistant-rail";
/** Below this width the detail rail is a sheet opened from the thread header. */
const RAIL_WIDE_QUERY = "(min-width: 1100px)";

export interface AssistantPageProps {
  spaces: SpaceInfo[];
  activeSpaceId: string | null;
  onSelectSpace: (spaceId: string | null) => void;
  terminals: TerminalInfo[];
  deviceId: string | null;
  /** Online machines, the preferred one first: where a new dispatcher starts. */
  machineIds: string[];
  /** Take the machine's control lease if this device does not hold it. */
  ensureControl: (machineId: string) => Promise<void>;
  /** Machine id to name, for the rail's 电脑 section. */
  machineNames: Record<string, string>;
  /** 查看终端: the workbench, on this Bot's terminal, in raw terminal mode. */
  onOpenTerminal: (bot: TerminalBot) => void;
  onOpenWorkbench: () => void;
  onOpenSettings: () => void;
  /** Opens the Todos sheet; the list head has a button for it when given. */
  onOpenTodos?: () => void;
  /** Open todos due today, overdue included. */
  todosCount?: number;
  todosOverdue?: boolean;
  /** Phone: one pane at a time (list, then thread with ← back), the detail rail as a bottom sheet. */
  phone?: boolean;
}

// What was last open per Space, kept while the page is away (it unmounts, the workbench does not).
const lastSelected = new Map<string, string>();

function useRailWide(): boolean {
  const [wide, setWide] = useState(() => typeof window === "undefined" || window.matchMedia(RAIL_WIDE_QUERY).matches);
  useEffect(() => {
    const query = window.matchMedia(RAIL_WIDE_QUERY);
    const on = () => setWide(query.matches);
    on();
    query.addEventListener("change", on);
    return () => query.removeEventListener("change", on);
  }, []);
  return wide;
}

function readRailOpen(): boolean {
  try {
    return window.localStorage.getItem(RAIL_KEY) === "open";
  } catch {
    return false;
  }
}

interface PendingSend {
  id: string;
  /** A Bot id, or `dispatcher:<space>` before the dispatcher exists. */
  key: string;
  text: string;
  atMs: number;
  /** Last transcript message when it was sent: only later ones can deliver it. */
  afterId?: string;
  /** Images sent with it, for the optimistic bubble. */
  images?: SentImage[];
}

interface AnsweredAsk {
  key: string;
  botId: string;
  text: string;
  /** Full dim line; overrides the default "你选了：{text}". */
  line?: string;
}

export function AssistantPage({
  spaces,
  activeSpaceId,
  onSelectSpace,
  terminals,
  deviceId,
  machineIds,
  machineNames,
  ensureControl,
  onOpenTerminal,
  onOpenWorkbench,
  onOpenSettings,
  onOpenTodos,
  todosCount = 0,
  todosOverdue = false,
  phone = false,
}: AssistantPageProps) {
  useTeamPolling();
  const { bots } = useTerminalBots();
  const spaceKey = activeSpaceId ?? "default";
  const rows = useMemo(() => buildAssistantRows(bots, activeSpaceId), [bots, activeSpaceId]);
  // 全部 Space: the list spans every Space. Local to this page (it never moves the app's active Space);
  // the phone opens on it every time, desktop keeps the active Space.
  const [allSpaces, setAllSpaces] = useState(phone);

  const [selected, setSelectedState] = useState<string>(() => lastSelected.get(spaceKey) ?? DISPATCHER);
  const setSelected = useCallback(
    (id: string) => {
      lastSelected.set(spaceKey, id);
      setSelectedState(id);
    },
    [spaceKey],
  );
  // Phone: which pane shows. Desktop shows both, so this stays "thread" there.
  const [phoneView, setPhoneView] = useState<"list" | "thread">("list");
  const view: "list" | "thread" = phone ? phoneView : "thread";
  // Another Space: its own last choice, else its dispatcher.
  const spaceRef = useRef(spaceKey);
  useEffect(() => {
    if (spaceRef.current === spaceKey) return;
    spaceRef.current = spaceKey;
    setSelectedState(lastSelected.get(spaceKey) ?? DISPATCHER);
    setPhoneView("list");
  }, [spaceKey]);

  // A Bot from another Space (全部 Space) is found by id among all live Bots.
  const bot: TerminalBot | null =
    selected === DISPATCHER
      ? rows.dispatcher
      : (rows.members.find((b) => b.id === selected) ??
        bots.find((b) => b.id === selected && !b.archived_at) ??
        null);
  const isDispatcher = selected === DISPATCHER || bot?.is_manager === true;
  const threadKey = bot?.id ?? `${DISPATCHER}:${spaceKey}`;
  // A Bot that left (archived, moved) falls back to the dispatcher row.
  useEffect(() => {
    if (
      selected !== DISPATCHER &&
      !rows.members.some((b) => b.id === selected) &&
      selected !== rows.dispatcher?.id &&
      !bots.some((b) => b.id === selected && !b.archived_at)
    ) {
      setSelectedState(DISPATCHER);
    }
  }, [selected, rows, bots]);

  // Wide: the rail sits beside the thread and the device remembers it. Narrow: a sheet, closed until asked.
  const wideScreen = useRailWide();
  const wide = wideScreen && !phone;
  const [railPinned, setRailPinned] = useState(readRailOpen);
  const [sheetOpen, setSheetOpen] = useState(false);
  const railOpen = wide ? railPinned : sheetOpen;
  const toggleRail = useCallback(() => {
    if (!wide) {
      setSheetOpen((open) => !open);
      return;
    }
    setRailPinned((open) => {
      try {
        window.localStorage.setItem(RAIL_KEY, open ? "closed" : "open");
      } catch {
        /* the choice lasts this session */
      }
      return !open;
    });
  }, [wide]);
  useEffect(() => {
    if (wide || !sheetOpen) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setSheetOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [wide, sheetOpen]);
  // Another thread: the sheet closes.
  useEffect(() => setSheetOpen(false), [selected]);

  const [previewing, setPreviewing] = useState<ArtifactRef | null>(null);

  // On the phone's list nothing is open: no transcript to poll and nothing to mark seen.
  const transcript = useBotTranscript(view === "thread" ? bot : null);
  // Drafts the thread names by id (not by a CLI line) join the 资料库 once the drafts API knows them.
  const draftTexts = useMemo(
    () => transcript.messages
        .filter((m) => m.role === "agent" || (m.role === "user" && !stripOwnerPrefix(m.text) && systemLineText(m.text) !== null))
        .map((m) => m.text),
    [transcript.messages],
  );
  const mentionedDrafts = useMentionedDrafts(draftTexts);
  const library = useMemo(
    () => mergeArtifactRefs(threadArtifacts(transcript.messages), mentionedDrafts),
    [transcript.messages, mentionedDrafts],
  );

  // The hub's list preview refreshes on a timer; the open thread often knows better. Use its newest
  // agent text for that row's preview and time, and ask the hub once.
  const live = useMemo(
    () => (bot ? liveRowActivity(bot, transcript.messages) : null),
    [bot, transcript.messages],
  );
  const refreshedLive = useRef("");
  useEffect(() => {
    if (!bot || !live) return;
    const stamp = `${bot.id}:${live.id}`;
    if (refreshedLive.current === stamp) return;
    refreshedLive.current = stamp;
    void refreshBots();
  }, [bot, live]);
  const listBots = useMemo(
    () =>
      bots.map((b) => {
        const shown =
          bot && live && b.id === bot.id
            ? { ...b, last_text: live.text, last_role: "assistant" as const, last_at: live.atMs }
            : b;
        // A hand-off line names the dispatcher by its auto-generated handle; show its name.
        return shown.last_text ? { ...shown, last_text: replaceHandles(shown.last_text, bots) } : shown;
      }),
    [bots, bot, live],
  );
  const listRows = useMemo(() => buildAssistantRows(listBots, activeSpaceId), [listBots, activeSpaceId]);
  const sections = useMemo(
    () => (allSpaces ? buildAssistantSections(listBots, spaces, activeSpaceId) : null),
    [allSpaces, listBots, spaces, activeSpaceId],
  );
  const [pending, setPending] = useState<PendingSend[]>([]);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [focusNonce, setFocusNonce] = useState(0);

  // Opening a thread marks it seen; so does a new message arriving while it is open.
  const seenRef = useRef("");
  useEffect(() => {
    if (!bot || view !== "thread") return;
    const stamp = `${bot.id}:${bot.unread ? bot.last_at ?? 0 : "read"}`;
    if (seenRef.current === stamp) return;
    seenRef.current = stamp;
    void markBotSeen(bot.id)
      .then(() => refreshBots())
      .catch(() => undefined);
  }, [bot?.id, bot?.unread, bot?.last_at, view]); // eslint-disable-line react-hooks/exhaustive-deps

  // Asks: this Bot's open `offdesk ask` cards, plus a line for each one answered here.
  const needs = useNeedsYou({ terminals, deviceId, activeSpaceId, allSpacesInitial: allSpaces });
  // A thread opened from another Space still needs that Bot's asks: follow the list's scope.
  const setNeedsAllSpaces = needs.setAllSpaces;
  useEffect(() => setNeedsAllSpaces(allSpaces), [allSpaces, setNeedsAllSpaces]);
  const [answered, setAnswered] = useState<AnsweredAsk[]>([]);
  const openAsks = useMemo(
    () =>
      bot
        ? needs.items.filter((i) => i.kind === "bot_ask" && i.bot_id === bot.id && i.delivery_status == null)
        : [],
    [needs.items, bot],
  );
  const undeliveredAnswers = useMemo(
    () =>
      bot
        ? needs.items.filter((i) => i.kind === "bot_ask" && i.bot_id === bot.id && i.delivery_status != null)
        : [],
    [needs.items, bot],
  );
  const openProposals = useMemo(
    () =>
      bot
        ? needs.items.filter(
            (i) => (i.kind === "bot_soul" || i.kind === "bot_rule") && i.bot_id === bot.id && i.delivery_status == null,
          )
        : [],
    [needs.items, bot],
  );
  const answerAsk = useCallback(
    async (item: NeedsYouItem, opts: { optionId?: string; text?: string; skip?: boolean }) => {
      const label = opts.skip
        ? "跳过"
        : opts.optionId
          ? (item.options?.find((o) => o.id === opts.optionId)?.label ?? opts.optionId)
          : (opts.text ?? "");
      await needs.sendReply(item, opts);
      if (item.bot_id) {
        const line = proposalLine(item, opts.optionId);
        setAnswered((prev) => [...prev, { key: item.id, botId: item.bot_id!, text: label, line }]);
      }
    },
    [needs],
  );

  const hasMachine = machineIds.length > 0;
  const block = composerBlock(bot, hasMachine);
  const [retryWakeBusy, setRetryWakeBusy] = useState(false);

  const handleRetryWake = useCallback(async () => {
    if (!bot || retryWakeBusy) return;
    setRetryWakeBusy(true);
    setComposerError(null);
    try {
      await wakeBot(bot.id);
      void refreshBots();
      transcript.pollSoon();
    } catch (err) {
      setComposerError(describeBotError(err, "唤醒失败").message);
    } finally {
      setRetryWakeBusy(false);
    }
  }, [bot, retryWakeBusy, transcript]);

  const openBotTerminal = useCallback(
    (target: TerminalBot) => {
      if (
        (target.sleep_state === "hibernated" || target.sleep_state === "wake_failed") &&
        target.machine_online !== false
      ) {
        void wakeBot(target.id)
          .then(() => refreshBots())
          .catch(() => undefined);
      }
      onOpenTerminal(target);
    },
    [onOpenTerminal],
  );

  const send = useCallback(
    async (text: string, uploaded: { path: string; image: SentImage }[] = []): Promise<boolean> => {
      const trimmed = buildAttachMessage(
        text,
        uploaded.map((u) => u.path),
      );
      if (!trimmed) return false;
      if (uploaded.length > 0 && !attachMessageFits(text, uploaded.map((u) => u.path))) {
        setComposerError("这条消息太长了，图片说明请写短一点，或少附几张。");
        return false;
      }
      const entry: PendingSend = {
        id: `pending-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        key: threadKey,
        text: trimmed,
        atMs: Date.now(),
        afterId: transcript.lastId(),
        images: uploaded.length > 0 ? uploaded.map((u) => u.image) : undefined,
      };
      setComposerError(null);
      setPending((prev) => [...prev, entry]);
      try {
        if (isDispatcher) {
          let machineId: string | undefined;
          if (!bot) {
            machineId = machineIds[0];
            if (!machineId) throw new Error("没有在线的电脑，暂时没法启动调度。");
            await ensureControl(machineId);
          }
          const result = await sendToDispatcher(bot ? (bot.space_id ?? null) : activeSpaceId, trimmed, machineId, deviceId ?? undefined);
          if (result.created) {
            setPending((prev) => prev.map((p) => (p.id === entry.id ? { ...p, key: result.bot.id } : p)));
          }
        } else if (bot) {
          await sendToBot(bot.id, trimmed);
        }
        void refreshBots();
        transcript.pollSoon();
        return true;
      } catch (err) {
        setPending((prev) => prev.filter((p) => p.id !== entry.id));
        setComposerError(describeBotError(err, "没发出去").message);
        return false;
      }
    },
    [activeSpaceId, bot, deviceId, ensureControl, isDispatcher, machineIds, threadKey, transcript],
  );

  const newConversation = useCallback(() => {
    setSelected(DISPATCHER);
    setPhoneView("thread");
    setFocusNonce((n) => n + 1);
  }, [setSelected]);
  const newBot = useCallback(() => {
    openBotDialog({ kind: "create", isManager: false });
  }, []);
  const importTerminal = useCallback(() => {
    openBotDialog({ kind: "import", defaultSpaceId: activeSpaceId });
  }, [activeSpaceId]);
  const onActiveDispatcher =
    selected === DISPATCHER || (rows.dispatcher !== null && selected === rows.dispatcher.id);
  const dispatcherAction = useMemo(
    () => dispatcherMenuState(rows.dispatcher, { onActiveDispatcher, hasMachine }),
    [rows.dispatcher, onActiveDispatcher, hasMachine],
  );
  const openRow = useCallback(
    (id: string) => {
      setSelected(id);
      setPhoneView("thread");
    },
    [setSelected],
  );

  return (
    <div
      className="odk-as"
      data-testid="assistant-page"
      data-space={spaceKey}
      data-phone={phone ? "true" : undefined}
      data-view={phone ? view : undefined}
    >
      <AssistantList
        spaces={spaces}
        activeSpaceId={activeSpaceId}
        onSelectSpace={onSelectSpace}
        allSpaces={allSpaces}
        onAllSpaces={setAllSpaces}
        sections={sections}
        dispatcher={listRows.dispatcher}
        members={listRows.members}
        selected={phone ? "" : allSpaces ? (bot?.id ?? "") : isDispatcher ? DISPATCHER : selected}
        phone={phone}
        onSelect={openRow}
        onNew={newConversation}
        onNewBot={newBot}
        onImportTerminal={importTerminal}
        dispatcherAction={dispatcherAction}
        onOpenWorkbench={onOpenWorkbench}
        onOpenSettings={onOpenSettings}
        onOpenTodos={onOpenTodos}
        todosCount={todosCount}
        todosOverdue={todosOverdue}
      />
      <section className="odk-as-thread" data-testid="assistant-thread" data-thread={threadKey}>
        <ThreadHeader
          bot={bot}
          isDispatcher={isDispatcher}
          railOpen={railOpen}
          onToggleRail={toggleRail}
          phone={phone}
          onBack={() => setPhoneView("list")}
        />
        <ThreadBody
          bot={bot}
          isDispatcher={isDispatcher}
          threadKey={threadKey}
          machineId={bot?.machine_id ?? machineIds[0] ?? ""}
          bots={bots}
          messages={transcript.messages}
          found={transcript.found}
          error={transcript.error}
          pending={pending}
          onPendingDelivered={(ids) => setPending((prev) => prev.filter((p) => !ids.includes(p.id)))}
          openAsks={openAsks}
          openProposals={openProposals}
          answered={answered.filter((a) => bot && a.botId === bot.id)}
          undeliveredAnswers={undeliveredAnswers}
          askDrafts={needs.drafts}
          askBusyId={needs.busyId}
          askError={needs.error}
          onAskDraft={needs.setDraft}
          onAskReply={answerAsk}
          onOpenTerminal={bot ? () => openBotTerminal(bot) : undefined}
          onOpenArtifact={setPreviewing}
        />
        <AssistantComposer
          key={threadKey}
          name={bot?.name ?? "调度"}
          sleepState={bot?.sleep_state}
          block={block}
          error={composerError}
          focusNonce={focusNonce}
          onSubmit={send}
          machineId={bot?.machine_id ?? machineIds[0] ?? ""}
          phone={phone}
          onOpenTerminal={bot ? () => openBotTerminal(bot) : undefined}
          onRetryWake={
            bot && bot.sleep_state === "wake_failed" && bot.machine_online !== false
              ? () => void handleRetryWake()
              : undefined
          }
          retryWakeBusy={retryWakeBusy}
        />
      </section>
      {railOpen && !wide && (
        <div className="odk-as-rail-scrim" data-testid="assistant-rail-scrim" onClick={() => setSheetOpen(false)} />
      )}
      {railOpen && (
        <aside className="odk-as-rail" data-testid="assistant-rail" aria-label="详情">
          {phone && <div className="odk-as-sheet-grip" aria-hidden />}
          <AssistantRail
            bot={bot}
            isDispatcher={isDispatcher}
            fallbackId={threadKey}
            library={library}
            machineName={bot ? (machineNames[bot.machine_id] ?? null) : null}
            onOpenArtifact={setPreviewing}
            onOpenTerminal={openBotTerminal}
          />
        </aside>
      )}
      {previewing && (
        <ArtifactPreviewModal
          artifact={previewing}
          machineId={bot?.machine_id ?? machineIds[0] ?? ""}
          onClose={() => setPreviewing(null)}
        />
      )}
    </div>
  );
}

// --- transcript polling (the terminal chat view's data layer) --------------------------------

function useBotTranscript(bot: TerminalBot | null) {
  const [messages, setMessages] = useState<TerminalTranscriptMessage[]>([]);
  const [found, setFound] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const lastIdRef = useRef<string | undefined>(undefined);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  const terminalId = bot?.terminal_id ?? null;
  const machineId = bot?.machine_id ?? null;
  const fetchMode = transcriptFetchMode(bot);

  useEffect(() => {
    setMessages([]);
    setFound(null);
    setError(null);
    lastIdRef.current = undefined;
  }, [terminalId, machineId]);

  useEffect(() => {
    if (!terminalId || !machineId || fetchMode === "none") return;
    let cancelled = false;
    let inFlight = false;
    let controller: AbortController | null = null;
    const poll = async () => {
      if (cancelled || inFlight || document.hidden) return;
      inFlight = true;
      controller = new AbortController();
      try {
        const res = await getTerminalTranscript(machineId, terminalId, {
          after: lastIdRef.current,
          limit: INITIAL_LIMIT,
          signal: controller.signal,
        });
        if (cancelled) return;
        setFound(res.found);
        setError(null);
        if (res.messages.length > 0) {
          setMessages((prev) => {
            const next = mergeTranscriptMessages(prev, res.messages);
            if (next.length > 0) lastIdRef.current = next[next.length - 1].id;
            return next;
          });
        }
      } catch (err) {
        if (cancelled || (err instanceof DOMException && err.name === "AbortError")) return;
        setError(err instanceof Error ? err.message : "读不到对话");
      } finally {
        inFlight = false;
      }
    };
    void poll();
    const interval = fetchMode === "poll" ? window.setInterval(poll, POLL_MS) : null;
    return () => {
      cancelled = true;
      if (interval !== null) window.clearInterval(interval);
      controller?.abort();
    };
  }, [terminalId, machineId, fetchMode, tick]);

  const pollSoon = useCallback(() => {
    window.setTimeout(() => setTick((t) => t + 1), 350);
    window.setTimeout(() => setTick((t) => t + 1), 1200);
  }, []);
  const lastId = useCallback(() => {
    const list = messagesRef.current;
    return list.length > 0 ? list[list.length - 1].id : undefined;
  }, []);

  return useMemo(
    () => ({ messages, found, error, pollSoon, lastId }),
    [messages, found, error, pollSoon, lastId],
  );
}

// --- list column -----------------------------------------------------------------------------

export function AssistantNewMenu({
  dispatcherAction,
  onNewBot,
  onImportTerminal,
  onNewDispatcher,
}: {
  dispatcherAction: DispatcherMenuState;
  onNewBot: () => void;
  onImportTerminal?: () => void;
  onNewDispatcher: () => void;
}) {
  return (
    <div className="odk-as-menu odk-as-menu--end" role="menu" data-testid="assistant-new-menu">
      <button type="button" role="menuitem" data-testid="assistant-new-bot" onClick={onNewBot}>
        <Bot size={15} aria-hidden />
        <span>新建 Bot</span>
      </button>
      {onImportTerminal && (
        <button type="button" role="menuitem" data-testid="assistant-import-terminal" onClick={onImportTerminal}>
          <SquareTerminal size={15} aria-hidden />
          <span>从已有终端导入…</span>
        </button>
      )}
      <button
        type="button"
        role="menuitem"
        data-testid="assistant-new-dispatcher"
        disabled={dispatcherAction.disabled}
        title={dispatcherAction.reason ?? undefined}
        onClick={onNewDispatcher}
      >
        <MessageCircle size={15} aria-hidden />
        <span>找调度</span>
        {dispatcherAction.meta && <span className="odk-as-menu-meta">{dispatcherAction.meta}</span>}
      </button>
    </div>
  );
}

export function AssistantList({
  spaces,
  activeSpaceId,
  onSelectSpace,
  allSpaces,
  onAllSpaces,
  sections,
  dispatcher,
  members,
  selected,
  onSelect,
  onNew,
  onNewBot,
  onImportTerminal,
  dispatcherAction,
  onOpenWorkbench,
  onOpenSettings,
  onOpenTodos,
  todosCount,
  todosOverdue,
  phone,
}: {
  onOpenTodos?: () => void;
  todosCount: number;
  todosOverdue: boolean;
  phone: boolean;
  spaces: SpaceInfo[];
  activeSpaceId: string | null;
  onSelectSpace: (spaceId: string | null) => void;
  allSpaces: boolean;
  onAllSpaces: (all: boolean) => void;
  /** Set in 全部 Space: one section per Space, replacing dispatcher/members. */
  sections: AssistantSection[] | null;
  dispatcher: TerminalBot | null;
  members: TerminalBot[];
  selected: string;
  onSelect: (id: string) => void;
  onNew: () => void;
  onNewBot: () => void;
  onImportTerminal?: () => void;
  dispatcherAction: DispatcherMenuState;
  onOpenWorkbench: () => void;
  onOpenSettings: () => void;
}) {
  const [openMenu, setOpenMenu] = useState<"space" | "new" | null>(null);
  const headRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!openMenu) return;
    const close = (event: MouseEvent) => {
      if (!headRef.current?.contains(event.target as Node)) setOpenMenu(null);
    };
    const esc = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setOpenMenu(null);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [openMenu]);
  useEffect(() => {
    if (phone && openMenu === "new") setOpenMenu(null);
  }, [phone, openMenu]);

  return (
    <nav className="odk-as-list" data-testid="assistant-list" aria-label="助理">
      <div className="odk-as-list-head" ref={headRef}>
        <button
          type="button"
          className="odk-as-space"
          data-testid="assistant-space-switcher"
          aria-haspopup="menu"
          aria-expanded={openMenu === "space"}
          onClick={() => setOpenMenu((m) => (m === "space" ? null : "space"))}
        >
          <span>{allSpaces ? "全部 Space" : spaceTitle(spaces, activeSpaceId)}</span>
          <ChevronDown size={14} aria-hidden />
        </button>
        <span style={{ flex: 1 }} />
        {onOpenTodos && (
          <button
            type="button"
            className="odk-as-icon odk-as-todos"
            data-testid="assistant-todos"
            aria-label="待办"
            title="待办"
            onClick={onOpenTodos}
          >
            <CheckSquare size={phone ? 22 : 18} aria-hidden />
            <TodoCountBadge testId="assistant-todos-badge" count={todosCount} overdue={todosOverdue} />
          </button>
        )}
        {phone && (
          // The Team panel is gone from the phone; this is where a worker Bot is created in one tap.
          <button
            type="button"
            className="odk-as-textbtn"
            data-testid="assistant-new-bot"
            aria-label="新建 Bot"
            title="新建 Bot"
            onClick={onNewBot}
          >
            新建 Bot
          </button>
        )}
        <button
          type="button"
          className="odk-as-icon"
          data-testid="assistant-new"
          aria-label={phone ? "新对话" : "新建"}
          title={phone ? "新对话" : "新建"}
          aria-haspopup={phone ? undefined : "menu"}
          aria-expanded={phone ? undefined : openMenu === "new"}
          onClick={phone ? onNew : () => setOpenMenu((m) => (m === "new" ? null : "new"))}
        >
          <Plus size={phone ? 22 : 18} aria-hidden />
        </button>
        {openMenu === "space" && (
          <div className="odk-as-menu" role="menu" data-testid="assistant-space-menu">
            <button
              type="button"
              role="menuitemradio"
              data-testid="assistant-space-all"
              aria-checked={allSpaces}
              onClick={() => {
                setOpenMenu(null);
                onAllSpaces(true);
              }}
            >
              全部 Space
            </button>
            {[{ id: null as string | null, name: "Default" }, ...spaces.map((s) => ({ id: s.id as string | null, name: s.name }))].map(
              (space) => (
                <button
                  key={space.id ?? "default"}
                  type="button"
                  role="menuitemradio"
                  aria-checked={!allSpaces && space.id === activeSpaceId}
                  onClick={() => {
                    setOpenMenu(null);
                    onAllSpaces(false);
                    onSelectSpace(space.id);
                  }}
                >
                  {space.name}
                </button>
              ),
            )}
          </div>
        )}
        {!phone && openMenu === "new" && (
          <AssistantNewMenu
            dispatcherAction={dispatcherAction}
            onNewBot={() => {
              setOpenMenu(null);
              onNewBot();
            }}
            onImportTerminal={
              onImportTerminal
                ? () => {
                    setOpenMenu(null);
                    onImportTerminal();
                  }
                : undefined
            }
            onNewDispatcher={() => {
              setOpenMenu(null);
              onNew();
            }}
          />
        )}
      </div>

      <div className="odk-as-rows">
        {sections ? (
          <>
            {sections.map((section) => {
              const key = section.spaceId ?? "default";
              return (
                <div key={key} className="odk-as-section" data-testid={`assistant-section-${key}`}>
                  <div className="odk-as-section-head" data-testid="assistant-section-head">
                    <span>{section.name}</span>
                    {section.waiting > 0 && <span className="odk-as-section-wait">{section.waiting} 等你</span>}
                  </div>
                  {section.spaceId === activeSpaceId ? (
                    // The active Space always has its dispatcher row (a ghost starts one), as in the single-Space list.
                    <ListRow
                      testId="assistant-row-dispatcher"
                      id={section.dispatcher?.id ?? "dispatcher"}
                      name={section.dispatcher?.name ?? "调度"}
                      bot={section.dispatcher}
                      isDispatcher
                      phone={phone}
                      selected={selected === DISPATCHER || (!!section.dispatcher && selected === section.dispatcher.id)}
                      onClick={() => onSelect(DISPATCHER)}
                    />
                  ) : (
                    section.dispatcher && (
                      <ListRow
                        testId={`assistant-row-dispatcher-${key}`}
                        id={section.dispatcher.id}
                        name={section.dispatcher.name}
                        bot={section.dispatcher}
                        isDispatcher
                        phone={phone}
                        selected={selected === section.dispatcher.id}
                        onClick={() => onSelect(section.dispatcher!.id)}
                      />
                    )
                  )}
                  {section.members.map((member) => (
                    <ListRow
                      key={member.id}
                      testId={`assistant-row-${member.name}`}
                      id={member.id}
                      name={member.name}
                      bot={member}
                      isDispatcher={false}
                      phone={phone}
                      selected={selected === member.id}
                      onClick={() => onSelect(member.id)}
                    />
                  ))}
                </div>
              );
            })}
          </>
        ) : (
          <>
            <ListRow
              testId="assistant-row-dispatcher"
              id={dispatcher?.id ?? "dispatcher"}
              name={dispatcher?.name ?? "调度"}
              bot={dispatcher}
              isDispatcher
              phone={phone}
              selected={selected === DISPATCHER}
              onClick={() => onSelect(DISPATCHER)}
            />
            {members.map((member) => (
              <ListRow
                key={member.id}
                testId={`assistant-row-${member.name}`}
                id={member.id}
                name={member.name}
                bot={member}
                isDispatcher={false}
                phone={phone}
                selected={selected === member.id}
                onClick={() => onSelect(member.id)}
              />
            ))}
          </>
        )}
      </div>

      <div className="odk-as-list-foot">
        <button type="button" className="odk-as-foot-link" data-testid="assistant-to-workbench" onClick={onOpenWorkbench}>
          <SquareTerminal size={15} aria-hidden />
          终端
        </button>
        <span style={{ flex: 1 }} />
        <button
          type="button"
          className="odk-as-icon"
          data-testid="assistant-settings"
          aria-label="设置"
          title="设置"
          onClick={onOpenSettings}
        >
          <SettingsIcon size={16} aria-hidden />
        </button>
      </div>
    </nav>
  );
}

function ListRow({
  testId,
  id,
  name,
  bot,
  isDispatcher,
  selected,
  phone,
  onClick,
}: {
  phone: boolean;
  testId: string;
  id: string;
  name: string;
  bot: TerminalBot | null;
  isDispatcher: boolean;
  selected: boolean;
  onClick: () => void;
}) {
  const status = bot ? botStatus(bot) : null;
  const unread = Boolean(bot?.unread) && !selected;
  const mark = rowMark(status?.key, unread);
  const preview = bot ? listPreview(bot, isDispatcher) : DISPATCHER_EMPTY_PREVIEW;
  const time = bot && bot.last_at ? listTimeLabel(activityAt(bot)) : "";
  return (
    <button
      type="button"
      className="odk-as-row"
      data-testid={testId}
      data-selected={selected ? "true" : undefined}
      data-unread={unread ? "true" : undefined}
      data-mark={mark}
      aria-current={selected ? "true" : undefined}
      onClick={onClick}
    >
      <AssistantAvatar id={id} name={name} size={phone ? 44 : 36} />
      <span className="odk-as-row-main">
        <span className="odk-as-row-line">
          <span className="odk-as-row-name">{name}</span>
          <span className="odk-as-row-time">{time}</span>
        </span>
        <span className="odk-as-row-line">
          <span className="odk-as-row-preview" data-testid="assistant-row-preview">{preview}</span>
          {mark === "unread" && <span className="odk-as-row-mark"><span className="odk-as-dot" data-testid="assistant-unread-dot" /></span>}
          {mark === "waiting" && (
            <span className="odk-as-row-mark" data-testid="assistant-waiting-mark">
              <span className="odk-as-dot odk-as-dot--err" />
              等你
            </span>
          )}
          {mark === "working" && (
            <span className="odk-as-row-mark" data-testid="assistant-working-mark" aria-label="在做">
              <WorkingDots />
            </span>
          )}
        </span>
      </span>
    </button>
  );
}

function WorkingDots() {
  return (
    <span className="odk-as-working" aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

// --- thread ----------------------------------------------------------------------------------

function ThreadHeader({
  bot,
  isDispatcher,
  railOpen,
  onToggleRail,
  phone,
  onBack,
}: {
  bot: TerminalBot | null;
  isDispatcher: boolean;
  railOpen: boolean;
  onToggleRail: () => void;
  phone: boolean;
  onBack: () => void;
}) {
  const status = bot ? botStatus(bot) : null;
  const name = bot?.name ?? "调度";
  return (
    <header className="odk-as-thread-head" data-testid="assistant-thread-header">
      {phone && (
        <button
          type="button"
          className="odk-as-icon odk-as-back"
          data-testid="assistant-back"
          aria-label="返回"
          onClick={onBack}
        >
          <ArrowLeft size={22} aria-hidden />
        </button>
      )}
      <AssistantAvatar id={bot?.id ?? "dispatcher"} name={name} size={28} />
      <span className="odk-as-thread-name" data-testid="assistant-thread-name">{name}</span>
      <span className="odk-as-thread-status" data-testid="assistant-thread-status" data-key={status?.key}>
        {bot ? status?.label ?? "" : isDispatcher ? "还没开始" : ""}
      </span>
      <span style={{ flex: 1 }} />
      <button
        type="button"
        className="odk-as-icon"
        data-testid="assistant-rail-toggle"
        aria-label="详情"
        title="详情"
        aria-pressed={railOpen}
        onClick={onToggleRail}
      >
        {phone ? <Info size={22} aria-hidden /> : <PanelRight size={18} aria-hidden />}
      </button>
    </header>
  );
}

function ThreadBody({
  bot,
  isDispatcher,
  threadKey,
  machineId,
  bots,
  messages,
  found,
  error,
  pending,
  onPendingDelivered,
  openAsks,
  openProposals,
  answered,
  undeliveredAnswers,
  askDrafts,
  askBusyId,
  askError,
  onAskDraft,
  onAskReply,
  onOpenTerminal,
  onOpenArtifact,
}: {
  bot: TerminalBot | null;
  isDispatcher: boolean;
  threadKey: string;
  /** Where this thread's attached images live. */
  machineId: string;
  /** The Bots list: system lines show a Bot's name where the line has its handle. */
  bots: TerminalBot[];
  messages: TerminalTranscriptMessage[];
  found: boolean | null;
  error: string | null;
  pending: PendingSend[];
  onPendingDelivered: (ids: string[]) => void;
  openAsks: NeedsYouItem[];
  openProposals: NeedsYouItem[];
  answered: AnsweredAsk[];
  undeliveredAnswers: NeedsYouItem[];
  askDrafts: Record<string, string>;
  askBusyId: string | null;
  askError: string | null;
  onAskDraft: (itemId: string, text: string) => void;
  onAskReply: (item: NeedsYouItem, opts: { optionId?: string; text?: string; skip?: boolean }) => void | Promise<void>;
  onOpenTerminal?: () => void;
  onOpenArtifact: (artifact: ArtifactRef) => void;
}) {
  const status = bot ? botStatus(bot) : null;
  const botWorking = status?.key === "working" || status?.key === "starting";
  const items = useMemo(() => buildThreadItems(messages, { working: botWorking }), [messages, botWorking]);

  // A draft named by id gets one card per thread, at its last mention.
  const mentionTexts = useMemo(
    () =>
      items.flatMap((item) =>
        item.kind === "assistant" || item.kind === "system" ? [item.text] : [],
      ),
    [items],
  );
  const resolvedDrafts = useMentionedDrafts(mentionTexts);
  const mentionCards = useMemo(
    () =>
      lastMentionCards(
        items.map((item) => ({
          key: item.key,
          text: item.kind === "assistant" || item.kind === "system" ? item.text : "",
          explicit: item.kind === "assistant" || item.kind === "fold" ? item.artifacts : [],
        })),
        resolvedDrafts,
      ),
    [items, resolvedDrafts],
  );

  // Which of this thread's sends the transcript already shows.
  const mine = useMemo(() => pending.filter((p) => p.key === threadKey), [pending, threadKey]);
  const { queued, delivered } = useMemo(() => matchDeliveredSends(messages, mine), [messages, mine]);
  useEffect(() => {
    if (delivered.length > 0) onPendingDelivered(delivered);
  }, [delivered, onPendingDelivered]);

  const working = botWorking || (!bot && queued.length > 0);

  // The scroller is a column-reverse box: the bottom is where it rests, new messages and late
  // markdown stay anchored there, and scrolling up simply leaves it (no JS pinning to fight with).
  const scrollRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [threadKey]);

  const empty = items.length === 0 && queued.length === 0 && openAsks.length === 0 && openProposals.length === 0;

  return (
    <div
      className={`odk-as-scroll${empty ? " odk-as-scroll--empty" : ""}`}
      ref={scrollRef}
      data-testid="assistant-messages"
    >
      <div className="odk-as-col">
        {empty && (
          <div className="odk-as-empty" data-testid="assistant-empty">
            <AssistantAvatar id={bot?.id ?? "dispatcher"} name={bot?.name ?? "调度"} size={56} />
            {isDispatcher ? (
              <>
                <strong>{bot?.name ?? "调度"}</strong>
                <span>{DISPATCHER_ROLE_LINE}。跟我说第一件事，我来安排。</span>
              </>
            ) : error ? (
              <span>读不到对话：{error}</span>
            ) : found === false ? (
              <>
                <span>这里还没有看到 agent 的对话。</span>
                {onOpenTerminal && (
                  <button type="button" className="odk-as-link" onClick={onOpenTerminal}>
                    去终端看看
                  </button>
                )}
              </>
            ) : (
              <span>{found === null && transcriptFetchMode(bot) !== "none" ? "正在读取对话…" : "还没有消息。"}</span>
            )}
          </div>
        )}

        {items.map((item) => (
          <ThreadRow
            key={item.key}
            item={item}
            machineId={machineId}
            bots={bots}
            drafts={mentionCards.get(item.key) ?? []}
            onOpenArtifact={onOpenArtifact}
          />
        ))}

        {undeliveredAnswers.map((ask) => (
          <SystemLine key={`undelivered-${ask.id}`} icon="info">
            你回答：{ask.answer_text ?? ""}（还没送达）
          </SystemLine>
        ))}
        {answered.map((a) => (
          <SystemLine key={`answered-${a.key}`} icon="info">
            {a.line ?? `你选了：${a.text}`}
          </SystemLine>
        ))}

        {queued.map((p) => (
          <div key={p.id} className="odk-as-item odk-as-item--owner" data-testid="assistant-owner-message" data-queued="true">
            <OwnerBubble text={p.text} machineId={machineId} sent={p.images} />
            <span className="odk-as-queued" data-testid="assistant-queued">排队中</span>
          </div>
        ))}

        {openAsks.map((ask) => (
          <AskCard
            key={ask.id}
            item={ask}
            busy={askBusyId === ask.id}
            draft={askDrafts[ask.id] ?? ""}
            onDraft={(text) => onAskDraft(ask.id, text)}
            onReply={(opts) => void onAskReply(ask, opts)}
          />
        ))}
        {openProposals.map((p) => (
          <ProposalCard key={p.id} item={p} busy={askBusyId === p.id} onReply={(opts) => void onAskReply(p, opts)} />
        ))}
        {askError && (
          <div className="odk-as-error" role="alert" style={{ marginTop: 8 }}>
            {askError}
          </div>
        )}

        {working && (
          <div className="odk-as-item" data-testid="assistant-working" aria-label="在做">
            <WorkingDots />
          </div>
        )}
        <div style={{ height: 16, flex: "none" }} />
      </div>
    </div>
  );
}

/** One dim line; a click opens the full text (hand-offs carry paragraphs meant for the Bot). */
function SystemLine({
  icon,
  lead,
  full,
  children,
}: {
  icon: "handoff" | "info";
  lead?: string;
  full?: string;
  children?: React.ReactNode;
}) {
  const Glyph = icon === "handoff" ? ArrowRightLeft : Info;
  const [open, setOpen] = useState(false);
  const expandable = full !== undefined && lead !== undefined && full.trim() !== lead.trim();
  const text = children ?? (open ? full : lead);
  return (
    <div
      className={`odk-as-system${expandable ? " odk-as-system--click" : ""}`}
      data-testid="assistant-system-line"
      data-open={open ? "true" : undefined}
      role={expandable ? "button" : undefined}
      tabIndex={expandable ? 0 : undefined}
      aria-expanded={expandable ? open : undefined}
      title={expandable && !open ? full : undefined}
      onClick={expandable ? () => setOpen((v) => !v) : undefined}
      onKeyDown={
        expandable
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                setOpen((v) => !v);
              }
            }
          : undefined
      }
    >
      <Glyph size={13} aria-hidden />
      <span>{text}</span>
    </div>
  );
}

function ArtifactCards({ artifacts, onOpen }: { artifacts: ArtifactRef[]; onOpen: (artifact: ArtifactRef) => void }) {
  if (artifacts.length === 0) return null;
  return (
    <div className="odk-as-cards" data-testid="assistant-artifact-cards">
      {artifacts.map((artifact) => (
        <ArtifactCard key={artifact.key} artifact={artifact} onOpen={onOpen} />
      ))}
    </div>
  );
}

function ThreadRow({
  item,
  machineId,
  bots,
  drafts,
  onOpenArtifact,
}: {
  item: ThreadItem;
  machineId: string;
  bots: TerminalBot[];
  drafts: ArtifactRef[];
  onOpenArtifact: (artifact: ArtifactRef) => void;
}) {
  switch (item.kind) {
    case "time":
      return (
        <div className="odk-as-time" data-testid="assistant-time">
          {threadTimeLabel(item.atMs)}
        </div>
      );
    case "owner":
      return (
        <div className="odk-as-item odk-as-item--owner" data-testid="assistant-owner-message">
          <OwnerBubble text={item.text} machineId={machineId} />
        </div>
      );
    case "assistant":
      return (
        <div className="odk-as-item" data-testid="assistant-message">
          {item.text.trim() && (
            <div className="odk-as-prose">
              <DraftArtifactPreview content={item.text} compact noTags />
            </div>
          )}
          <ArtifactCards artifacts={item.artifacts} onOpen={onOpenArtifact} />
          <DraftMentionCards drafts={drafts} onOpen={onOpenArtifact} />
        </div>
      );
    case "progress":
      return (
        <div className="odk-as-progress" data-testid="assistant-progress" title={item.text}>
          正在… {item.text}
        </div>
      );
    case "plan":
      return <PlanCard steps={item.steps} />;
    case "system":
      return (
        <>
          <SystemLine
            icon={item.icon}
            lead={replaceHandles(item.lead, bots)}
            full={replaceHandles(item.text, bots)}
          />
          <div className="odk-as-item">
            <DraftMentionCards drafts={drafts} onOpen={onOpenArtifact} />
          </div>
        </>
      );
    case "fold":
      return (
        <>
          <Fold steps={item.steps} summary={item.summary} />
          {item.artifacts.length > 0 && (
            <div className="odk-as-item">
              <ArtifactCards artifacts={item.artifacts} onOpen={onOpenArtifact} />
            </div>
          )}
        </>
      );
    case "question":
      return (
        <div className="odk-as-item odk-as-prose" data-testid="assistant-question">
          {item.questions.map((q, i) => (
            <div key={i}>
              <strong style={{ color: "rgb(var(--color-fg-0))", fontWeight: 600 }}>{q.question}</strong>
              {q.options.length > 0 && <div style={{ color: "rgb(var(--color-fg-2))" }}>{q.options.map((o) => o.label).join(" · ")}</div>}
            </div>
          ))}
        </div>
      );
  }
}

const PLAN_WINDOW = 2;

/** The live plan: current step emphasised, long lists cut to the current step and a few around it. */
function PlanCard({ steps }: { steps: Array<{ title: string; status: "pending" | "in_progress" | "completed" }> }) {
  const done = steps.filter((st) => st.status === "completed").length;
  let cur = steps.findIndex((st) => st.status === "in_progress");
  if (cur < 0) cur = Math.min(done, steps.length - 1);
  const from = Math.max(0, cur - PLAN_WINDOW);
  const to = Math.min(steps.length, cur + PLAN_WINDOW + 1);
  const hidden = steps.length - (to - from);
  return (
    <div className="odk-as-plan" data-testid="assistant-plan">
      <div className="odk-as-plan-head">
        计划 · {done}/{steps.length}
      </div>
      {steps.slice(from, to).map((st, i) => (
        <div
          key={from + i}
          className={`odk-as-plan-step odk-as-plan-step--${st.status}`}
          data-testid="assistant-plan-step"
          data-status={st.status}
        >
          <span aria-hidden>{st.status === "completed" ? "✓" : st.status === "in_progress" ? "▸" : "○"}</span>
          <span className="odk-as-plan-title">{st.title}</span>
        </div>
      ))}
      {hidden > 0 && <div className="odk-as-plan-more">还有 {hidden} 步</div>}
    </div>
  );
}

function Fold({ steps, summary }: { steps: Array<React.ComponentProps<typeof ActivityStepList>["steps"][number]>; summary: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="odk-as-fold" data-testid="assistant-fold">
      <button
        type="button"
        className="odk-as-fold-btn"
        aria-expanded={open}
        data-testid="assistant-fold-toggle"
        onClick={() => setOpen((v) => !v)}
      >
        {summary}
        {open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
      </button>
      {open && <ActivityStepList steps={steps} verbFor={stepVerbZh} />}
    </div>
  );
}

// --- ask card ----------------------------------------------------------------------------------

function AskCard({
  item,
  busy,
  draft,
  onDraft,
  onReply,
}: {
  item: NeedsYouItem;
  busy: boolean;
  draft: string;
  onDraft: (text: string) => void;
  onReply: (opts: { optionId?: string; text?: string; skip?: boolean }) => void;
}) {
  return (
    <div className="odk-as-ask" data-testid="assistant-ask">
      <div className="odk-as-ask-q">{item.prompt || item.title}</div>
      {item.options && item.options.length > 0 && (
        <div className="odk-as-ask-opts">
          {item.options.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className="odk-as-opt"
              data-testid="assistant-ask-option"
              disabled={busy}
              title={opt.detail ?? undefined}
              onClick={() => onReply({ optionId: opt.id })}
            >
              {opt.label}
              {item.recommended === opt.id && <small>推荐</small>}
            </button>
          ))}
        </div>
      )}
      <div className="odk-as-ask-reply">
        {item.allow_free_text !== false && (
          <input
            type="text"
            data-testid="assistant-ask-free-text"
            value={draft}
            disabled={busy}
            placeholder="或者直接写回答…"
            onChange={(e) => onDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (draft.trim()) onReply({ text: draft.trim() });
              }
            }}
          />
        )}
        <button type="button" className="odk-as-link" data-testid="assistant-ask-skip" disabled={busy} onClick={() => onReply({ skip: true })}>
          跳过
        </button>
      </div>
    </div>
  );
}

function proposalLine(item: NeedsYouItem, optionId?: string): string | undefined {
  if (item.kind !== "bot_soul" && item.kind !== "bot_rule") return undefined;
  const soul = item.kind === "bot_soul";
  if (optionId === "reject") return soul ? "你没采用它的 SOUL" : "你没采用这条规矩";
  return soul ? "你确认了它的 SOUL" : "你确认了这条规矩";
}

/** A Bot's drafted SOUL or proposed rule: confirm or decline, no skip / free text. */
function ProposalCard({
  item,
  busy,
  onReply,
}: {
  item: NeedsYouItem;
  busy: boolean;
  onReply: (opts: { optionId: string }) => void;
}) {
  const text = item.prompt ?? "";
  const long = isLongProposal(text);
  const [expanded, setExpanded] = useState(false);
  const collapsed = long && !expanded;
  return (
    <div className="odk-as-ask" data-testid="assistant-proposal" data-kind={item.kind}>
      <div className="odk-as-ask-q" data-testid="assistant-proposal-title">
        {proposalTitle(item)}
      </div>
      <div
        data-testid="assistant-proposal-text"
        style={{
          fontSize: 14,
          lineHeight: 1.5,
          whiteSpace: "pre-wrap",
          overflowWrap: "anywhere",
          ...(collapsed
            ? { maxHeight: "6.5em", overflow: "hidden", WebkitMaskImage: "linear-gradient(#000 60%, transparent)" }
            : null),
        }}
      >
        {text}
      </div>
      {long && (
        <button
          type="button"
          className="odk-as-link"
          data-testid="assistant-proposal-toggle"
          style={{ alignSelf: "flex-start" }}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? "收起" : "展开全文"}
        </button>
      )}
      {item.options && item.options.length > 0 && (
        <div className="odk-as-ask-opts">
          {item.options.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className="odk-as-opt"
              data-testid="assistant-proposal-option"
              data-option={opt.id}
              disabled={busy}
              title={opt.detail ?? undefined}
              onClick={() => onReply({ optionId: opt.id })}
            >
              {opt.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// --- composer ----------------------------------------------------------------------------------

export function AssistantComposer({
  name,
  sleepState,
  block,
  error,
  focusNonce,
  onSubmit,
  onOpenTerminal,
  onRetryWake,
  retryWakeBusy = false,
  machineId,
  phone,
}: {
  name: string;
  sleepState?: BotSleepState;
  block: string | null;
  error: string | null;
  focusNonce: number;
  onSubmit: (text: string, uploaded?: { path: string; image: SentImage }[]) => Promise<boolean>;
  onOpenTerminal?: () => void;
  onRetryWake?: () => void;
  retryWakeBusy?: boolean;
  /** Where attached images are uploaded: the Bot's machine, or the one a new dispatcher will start on. */
  machineId: string;
  phone: boolean;
}) {
  const [draft, setDraft] = useState("");
  const [dragging, setDragging] = useState(false);
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const attach = useAttachments(machineId);
  const disabled = block !== null;
  const canAttach = !disabled && machineId !== "";
  const hasImages = attach.items.length > 0;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`;
  }, [draft]);
  useEffect(() => {
    if (focusNonce > 0) ref.current?.focus();
  }, [focusNonce]);

  const canSend =
    !disabled && (draft.trim() !== "" || hasImages) && !attach.uploading && !attach.failed;

  const submit = useCallback(async () => {
    const text = draft.trim();
    if (!canSend) return;
    const taken = attach.take();
    setDraft("");
    const ok = await onSubmit(
      text,
      taken.flatMap((it) =>
        it.path ? [{ path: it.path, image: { name: it.name, previewUrl: it.previewUrl } }] : [],
      ),
    );
    if (!ok) {
      setDraft((current) => current || text);
      attach.restore(taken);
    }
  }, [attach, canSend, draft, onSubmit]);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void submit();
  };

  const onPaste = (event: ClipboardEvent<HTMLDivElement>) => {
    if (!canAttach) return;
    const files = extractClipboardImageFiles(event.clipboardData);
    if (files.length === 0) return;
    event.preventDefault();
    attach.add(files);
  };
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    setDragging(false);
    if (!canAttach) return;
    const files = extractClipboardImageFiles(event.dataTransfer);
    if (files.length === 0) return;
    event.preventDefault();
    attach.add(files);
  };
  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!canAttach || !Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault();
    setDragging(true);
  };

  const shownError = error ?? attach.notice;

  return (
    <div
      className="odk-as-composer"
      data-testid="assistant-composer"
      data-dragging={dragging ? "true" : undefined}
      onPaste={onPaste}
      onDrop={onDrop}
      onDragOver={onDragOver}
      onDragLeave={() => setDragging(false)}
    >
      {block && (
        <div className="odk-as-reason" data-testid="assistant-composer-reason">
          <span>{block}</span>
          {onRetryWake && (
            <button
              type="button"
              className="odk-as-link"
              data-testid="assistant-composer-retry-wake"
              disabled={retryWakeBusy}
              onClick={onRetryWake}
            >
              {retryWakeBusy ? "正在唤醒…" : "重试唤醒"}
            </button>
          )}
          {onOpenTerminal && (
            <button type="button" className="odk-as-link" data-testid="assistant-composer-terminal" onClick={onOpenTerminal}>
              查看终端
            </button>
          )}
        </div>
      )}
      {!block && sleepState === "waking" && (
        <div className="odk-as-reason odk-as-reason--waking" data-testid="assistant-composer-waking" role="status">
          <WorkingDots />
          <span>正在唤醒 {name}，消息将在就绪后送达…</span>
        </div>
      )}
      {shownError && (
        <div className="odk-as-error" role="alert" data-testid="assistant-composer-error">
          {shownError}
        </div>
      )}
      <div className="odk-as-field">
        <AttachmentStrip items={attach.items} phone={phone} onRemove={attach.remove} onRetry={(id) => void attach.retry(id)} />
        <div className="odk-as-input-row">
          <button
            type="button"
            className="odk-as-attach"
            data-testid="assistant-attach"
            aria-label="添加图片"
            title="添加图片（也可以直接粘贴或拖进来）"
            disabled={!canAttach}
            onClick={() => fileRef.current?.click()}
          >
            <Paperclip size={phone ? 22 : 18} aria-hidden />
          </button>
          <input
            ref={fileRef}
            type="file"
            hidden
            multiple
            accept={ASSISTANT_IMAGE_ACCEPT}
            data-testid="assistant-attach-input"
            onChange={(e) => {
              attach.add(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          <textarea
            ref={ref}
            rows={1}
            data-testid="assistant-input"
            aria-label={`跟 ${name} 说`}
            placeholder={composerPlaceholder(name, sleepState)}
            value={draft}
            disabled={disabled}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
          />
          <button
            type="button"
            className="odk-as-send"
            data-testid="assistant-send"
            aria-label="发送"
            disabled={!canSend}
            onClick={() => void submit()}
          >
            <ArrowUp size={18} aria-hidden />
          </button>
        </div>
      </div>
    </div>
  );
}
