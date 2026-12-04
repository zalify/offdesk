import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  AtSign,
  Bot,
  BookOpen,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Copy,
  Crown,
  FileText,
  Hash,
  ImagePlus,
  KeyRound,
  ListTodo,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Sparkles,
  Square,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import type { MachineInfo, SpaceInfo } from "@offdesk/shared";
import { DraftArtifactPreview } from "./DraftArtifactPreview.web";
import { AgentActivityFeed, type ActivityStep } from "./AgentActivityFeed.web";
import { BotsManagerSetup, type ManagerSetupInput } from "./BotsManagerSetup.web";
import {
  createBotItem,
  deleteBotItem,
  formatBotHandle,
  getBotMemory,
  getBotSoul,
  listAllBotItems,
  listBotItems,
  patchBotProfile,
  putBotMemory,
  putBotSoul,
  sortBotItems,
  updateBotItem,
  type BotItemInfo,
  type BotItemStatus,
} from "@/lib/botsApi";
import {
  channelSlug,
  findSpaceForChannel,
  getSpaceCoordinator,
  promoteSpaceCoordinator,
  provisionSpaceCoordinator,
  unsetSpaceCoordinator,
  type CoordinatorBotSessionInfo,
  type SpaceCoordinatorResponse,
} from "@/lib/spaceCoordinatorApi";
import {
  cancelBotSession,
  createBotSession,
  createSpace,
  createTodo,
  createVaultSecret,
  upsertDraft,
  deleteBotSession,
  deleteVaultSecret,
  getBotSessionEvents,
  listBotSessions,
  listChannelMessages,
  listChatChannels,
  listSpaces,
  listVaultSecrets,
  promptBotSession,
  requestControl,
  resumeBotSession,
  revealVaultSecret,
  sendChannelMessage,
  updateSpace,
  uploadAbort,
  uploadBegin,
  uploadChunk,
  uploadEnd,
  type AgentMessageInfo,
  type BotAgentKind,
  type BotEventEntry,
  type VaultCategory,
  type VaultSecretSummary,
} from "@/lib/api";
import { colors, colorAlpha } from "@/lib/colors";
import { isTauri, isTauriMobile } from "@/lib/platform";
import { mergeBotEventEntry, subscribeBotSyncEvents } from "@/lib/botEvents";
import { uploadToDirectory } from "@/lib/fileManager";
import { extractClipboardImageFiles } from "@/lib/todoImagePaste";
import { BOTS_LEGACY_FEATURES_ENABLED } from "@/lib/botsFeatureFlags";
import { describeBotError } from "@/lib/botErrors";

interface BotChatWorkspaceProps {
  open: boolean;
  isCompact: boolean;
  machines: MachineInfo[];
  machineOnline: Record<string, boolean>;
  activeMachineId: string | null;
  deviceId: string | null;
  onClose: () => void;
}

type Selection =
  | { kind: "bot"; sessionId: string }
  | { kind: "channel"; channel: string }
  | { kind: "vault" };

type InspectorTab = "items" | "soul" | "memory";

type TimelineItem =
  | { key: string; kind: "user"; text: string; pending?: boolean }
  | { key: string; kind: "assistant"; text: string }
  | { key: string; kind: "error"; text: string }
  | { key: string; kind: "activity"; steps: ActivityStep[] };

const PROSE_FONT =
  'system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", sans-serif';

function buildTimeline(entries: BotEventEntry[]): TimelineItem[] {
  const flat: Array<
    | { key: string; kind: "user" | "assistant" | "error"; text: string }
    | ActivityStep
  > = [];
  const toolIndex = new Map<string, number>();

  for (const entry of entries) {
    const ev = entry.event;
    const type = typeof ev.type === "string" ? ev.type : "";
    if (type === "user_message" && typeof ev.text === "string") {
      flat.push({ key: `u-${entry.seq}`, kind: "user", text: ev.text });
    } else if (type === "agent_message_chunk" && typeof ev.text === "string") {
      const prev = flat[flat.length - 1];
      if (prev && prev.kind === "assistant") prev.text += ev.text;
      else flat.push({ key: `a-${entry.seq}`, kind: "assistant", text: ev.text });
    } else if (type === "thought_chunk" && typeof ev.text === "string") {
      const prev = flat[flat.length - 1];
      if (prev && prev.kind === "thought") prev.text += ev.text;
      else flat.push({ key: `th-${entry.seq}`, kind: "thought", title: "Thinking", text: ev.text });
    } else if (type === "tool_call") {
      const id = String(ev.tool_call_id ?? entry.seq);
      toolIndex.set(id, flat.length);
      flat.push({
        key: `tc-${entry.seq}`,
        kind: "tool",
        title: String(ev.title ?? "Running step"),
        status: String(ev.status ?? "running"),
        text: "",
      });
    } else if (type === "tool_call_update") {
      const idx = toolIndex.get(String(ev.tool_call_id ?? ""));
      if (idx !== undefined) {
        const target = flat[idx];
        if (target && target.kind === "tool") {
          if (typeof ev.status === "string") target.status = ev.status;
          if (typeof ev.content === "string") target.text = ev.content;
        }
      }
    } else if (type === "error" && typeof ev.message === "string") {
      flat.push({ key: `e-${entry.seq}`, kind: "error", text: ev.message });
    }
  }

  // Group consecutive thought + tool steps into a single collapsible Activity block
  const grouped: TimelineItem[] = [];
  for (const item of flat) {
    if (item.kind === "thought" || item.kind === "tool") {
      const prev = grouped[grouped.length - 1];
      if (prev && prev.kind === "activity") {
        prev.steps.push(item);
      } else {
        grouped.push({ key: `act-${item.key}`, kind: "activity", steps: [item] });
      }
    } else if (item.kind === "user") {
      grouped.push({ key: item.key, kind: "user", text: item.text });
    } else if (item.kind === "assistant") {
      grouped.push({ key: item.key, kind: "assistant", text: item.text });
    } else {
      grouped.push({ key: item.key, kind: "error", text: item.text });
    }
  }
  return grouped;
}

function statusDotColor(status: string): string {
  switch (status) {
    case "starting":
    case "working":
      return colors.accent;
    case "idle":
    case "done":
      return colors.ok;
    case "asked":
    case "needs_you":
      return colors.warn;
    case "error":
    case "failed":
      return colors.err;
    default:
      return colors.fg3;
  }
}

function itemStatusTone(status: BotItemStatus): { bg: string; fg: string; label: string } {
  switch (status) {
    case "needs_you":
      return { bg: "rgba(245, 158, 11, 0.14)", fg: colors.warn, label: "Needs you" };
    case "working":
      return { bg: colorAlpha.accentSoft, fg: colors.accent, label: "Working" };
    case "done":
      return { bg: "rgba(34, 197, 94, 0.14)", fg: colors.ok, label: "Done" };
    case "failed":
      return { bg: "rgba(239, 68, 68, 0.14)", fg: colors.err, label: "Failed" };
    default:
      return { bg: colors.bg2, fg: colors.fg2, label: "Open" };
  }
}

function formatAge(ms: number): string {
  const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (sec < 60) return "just now";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h`;
  return `${Math.floor(hr / 24)}d`;
}

function formatElapsed(sec: number): string {
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${s}s`;
}

function extractRoleSummary(soulMd: string): string {
  for (const rawLine of soulMd.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith("---") || line.startsWith("```")) continue;
    const cleaned = line.replace(/^[-*]\s+/, "").replace(/\*\*/g, "").trim();
    if (cleaned.length >= 6) {
      return cleaned.length > 96 ? `${cleaned.slice(0, 95)}…` : cleaned;
    }
  }
  return "";
}

const MANAGER_SELECTION: Selection = { kind: "bot", sessionId: "" };

const ENGINE_LABELS: Record<string, string> = {
  claude: "Claude Code",
  codex: "Codex CLI",
  antigravity: "Antigravity",
  grok: "Grok",
  kimi: "Kimi",
};

/** Short role line for the header: SOUL's first meaningful paragraph, never a raw system prompt. */
function botRoleLine(bot: CoordinatorBotSessionInfo, soulMd: string): string {
  const summary = extractRoleSummary(soulMd);
  const looksLikePrompt = /^(you are|you're|你是)\b/i.test(summary) || /coordinator/i.test(summary);
  if (summary && !looksLikePrompt) return summary;
  return bot.is_coordinator ? "Space 经理" : "团队成员";
}

const STARTER_PROMPTS = [
  "看一下这个 Space 目前在推进什么",
  "梳理当前未完成的待办和风险项",
  "建一条工单，追踪接下来的重点任务",
];

export function BotChatWorkspace({
  open,
  isCompact,
  machines,
  machineOnline,
  activeMachineId,
  deviceId,
  onClose,
}: BotChatWorkspaceProps) {
  const [spaces, setSpaces] = useState<SpaceInfo[]>([]);
  const [selectedSpaceId, setSelectedSpaceId] = useState<string>("");
  const [bots, setBots] = useState<CoordinatorBotSessionInfo[]>([]);
  const [channels, setChannels] = useState<string[]>(["#general"]);
  const [allItems, setAllItems] = useState<BotItemInfo[]>([]);
  const [spaceCoord, setSpaceCoord] = useState<SpaceCoordinatorResponse | null>(null);
  // Default view is the active Space's manager (empty sessionId = "the manager").
  const [selection, setSelection] = useState<Selection>(MANAGER_SELECTION);
  const [workspaceLoaded, setWorkspaceLoaded] = useState(false);
  const [coordError, setCoordError] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("items");
  const [sidebarOpenMobile, setSidebarOpenMobile] = useState(false);

  // Active conversation data
  const [channelMessages, setChannelMessages] = useState<AgentMessageInfo[]>([]);
  const [botEvents, setBotEvents] = useState<BotEventEntry[]>([]);
  const [pendingUserMsgs, setPendingUserMsgs] = useState<Array<{ key: string; text: string; at: number }>>([]);
  const [activeBotItems, setActiveBotItems] = useState<BotItemInfo[]>([]);
  const [soulText, setSoulText] = useState("");
  const [soulDirty, setSoulDirty] = useState(false);
  const [memoryText, setMemoryText] = useState("");
  const [memoryDirty, setMemoryDirty] = useState(false);
  const [savingDoc, setSavingDoc] = useState(false);
  const [docSavedNotice, setDocSavedNotice] = useState<string | null>(null);

  // Composer & actions
  const [composerText, setComposerText] = useState("");
  const [composerFocused, setComposerFocused] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [showMentionPicker, setShowMentionPicker] = useState(false);
  const [stagedImages, setStagedImages] = useState<
    Array<{ id: string; file: File; previewUrl: string }>
  >([]);
  const [sending, setSending] = useState(false);
  const [coordBusy, setCoordBusy] = useState(false);
  const [errorBanner, setErrorBanner] = useState<{ message: string; retry?: () => void } | null>(null);
  const [turnStartedAt, setTurnStartedAt] = useState<number | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [actionToast, setActionToast] = useState<Record<string, string>>({});
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Quick work-item creation
  const [newItemTitle, setNewItemTitle] = useState("");
  const [creatingItem, setCreatingItem] = useState(false);

  // New Bot modal
  const [showNewBotModal, setShowNewBotModal] = useState(false);
  const [newBotMachineId, setNewBotMachineId] = useState<string>(activeMachineId ?? "");
  const [newBotEngine, setNewBotEngine] = useState<BotAgentKind>("claude");
  const [newBotHandle, setNewBotHandle] = useState("");
  // Only used when the active Space has no default directory yet.
  const [newBotCwd, setNewBotCwd] = useState("");
  const [newBotRole, setNewBotRole] = useState("");
  const [newBotAutoRun, setNewBotAutoRun] = useState(true);
  const [creatingBot, setCreatingBot] = useState(false);

  // New Room modal
  const [showNewRoomModal, setShowNewRoomModal] = useState(false);
  const [newRoomName, setNewRoomName] = useState("");

  // Vault state
  const [vaultSecrets, setVaultSecrets] = useState<VaultSecretSummary[]>([]);
  const [vaultName, setVaultName] = useState("");
  const [vaultCategory, setVaultCategory] = useState<VaultCategory>("api_key");
  const [vaultValue, setVaultValue] = useState("");
  const [revealedSecret, setRevealedSecret] = useState<{ id: string; value: string } | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);

  const activeSpace = useMemo(
    () => spaces.find((s) => s.id === selectedSpaceId) ?? spaces[0] ?? null,
    [spaces, selectedSpaceId],
  );

  // Ignore a coordinator response that belongs to a previously selected Space.
  const coordinator =
    spaceCoord && activeSpace && spaceCoord.space_id === activeSpace.id
      ? spaceCoord.coordinator
      : null;

  const activeBot = useMemo(() => {
    if (selection.kind !== "bot") return null;
    if (selection.sessionId) {
      const picked = bots.find((b) => b.id === selection.sessionId);
      if (picked) return picked;
    }
    if (!coordinator) return null;
    return bots.find((b) => b.id === coordinator.id) ?? coordinator;
  }, [bots, selection, coordinator]);
  const activeBotId = activeBot?.id ?? null;
  const activeBotMachineId = activeBot?.machine_id ?? null;
  const activeBotWorking = activeBot?.status === "working" || activeBot?.status === "starting";

  const onlineMachine = useMemo(
    () =>
      machines.find((m) => m.id === activeMachineId && Boolean(machineOnline[m.id])) ??
      machines.find((m) => Boolean(machineOnline[m.id])) ??
      null,
    [machines, activeMachineId, machineOnline],
  );

  const itemsByBot = useMemo(() => {
    const map = new Map<string, { open: number; needsYou: number }>();
    for (const item of allItems) {
      if (item.status === "done" || item.status === "failed") continue;
      const cur = map.get(item.bot_session_id) ?? { open: 0, needsYou: 0 };
      cur.open += 1;
      if (item.status === "needs_you") cur.needsYou += 1;
      map.set(item.bot_session_id, cur);
    }
    return map;
  }, [allItems]);

  useEffect(() => {
    if (!newBotMachineId && onlineMachine) setNewBotMachineId(onlineMachine.id);
  }, [newBotMachineId, onlineMachine]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !showNewBotModal && !showNewRoomModal) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, showNewBotModal, showNewRoomModal]);

  // Clear optimistic sends when switching selection
  useEffect(() => {
    setPendingUserMsgs([]);
    setTurnStartedAt(null);
    setElapsedSec(0);
    setShowMentionPicker(false);
    stickToBottomRef.current = true;
  }, [selection]);

  // Track elapsed seconds while a Bot turn is active or awaiting wakeup
  const isTurnActive = selection.kind === "bot" && (activeBotWorking || pendingUserMsgs.length > 0);
  useEffect(() => {
    if (!isTurnActive) {
      setTurnStartedAt(null);
      setElapsedSec(0);
      return;
    }
    const started = turnStartedAt ?? Date.now();
    if (!turnStartedAt) setTurnStartedAt(started);
    const tick = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - started) / 1000)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [isTurnActive, turnStartedAt]);

  // Auto-resize composer textarea smoothly up to 180px
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(180, Math.max(40, el.scrollHeight))}px`;
  }, [composerText]);

  const refreshWorkspace = useCallback(async () => {
    try {
      const [sessionsRes, spacesRes, channelsRes, itemsRes] = await Promise.all([
        listBotSessions().catch(() => [] as CoordinatorBotSessionInfo[]),
        listSpaces().catch(() => [] as SpaceInfo[]),
        BOTS_LEGACY_FEATURES_ENABLED
          ? listChatChannels().catch(() => [] as string[])
          : Promise.resolve([] as string[]),
        listAllBotItems().catch(() => [] as BotItemInfo[]),
      ]);
      setBots(sessionsRes as CoordinatorBotSessionInfo[]);
      setSpaces(spacesRes);
      setAllItems(itemsRes);
      setSelectedSpaceId((prev) => prev || spacesRes[0]?.id || "");
      setWorkspaceLoaded(true);
      const mergedChannels = new Set<string>(["#general"]);
      for (const s of spacesRes) {
        const slug = channelSlug(s.name);
        if (slug) mergedChannels.add(`#${slug}`);
      }
      for (const ch of channelsRes) {
        if (ch.trim()) mergedChannels.add(ch.startsWith("#") ? ch : `#${ch}`);
      }
      setChannels(Array.from(mergedChannels));
    } catch {
      // ignore transient errors
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void refreshWorkspace();
    const id = setInterval(() => void refreshWorkspace(), 4000);
    return () => clearInterval(id);
  }, [open, refreshWorkspace]);

  const refreshCoordinator = useCallback(async () => {
    if (!activeSpace) {
      setSpaceCoord(null);
      setCoordError(false);
      return;
    }
    try {
      const res = await getSpaceCoordinator(activeSpace.id);
      setSpaceCoord(res);
      setCoordError(false);
    } catch {
      // Keep the last known value: an API failure must not look like "no manager".
      setCoordError(true);
    }
  }, [activeSpace?.id]);

  useEffect(() => {
    if (!open) return;
    void refreshCoordinator();
  }, [open, refreshCoordinator]);

  const selectionKind = selection.kind;
  const selectionChannel = selection.kind === "channel" ? selection.channel : "";

  // Stable stream poller — never resets on unrelated bots-list refreshes, speeds up to 800ms while working
  const refreshActiveStream = useCallback(async () => {
    if (!open) return;
    try {
      if (selectionKind === "channel") {
        const msgs = await listChannelMessages(selectionChannel, 100);
        setChannelMessages(msgs);
        setPendingUserMsgs((prev) =>
          prev.filter((p) => !msgs.some((m) => m.body.trim() === p.text.trim()) && Date.now() - p.at < 60_000),
        );
      } else if (selectionKind === "bot" && activeBotId && activeBotMachineId) {
        const [evPage, items] = await Promise.all([
          getBotSessionEvents(activeBotMachineId, activeBotId),
          listBotItems(activeBotId).catch(() => [] as BotItemInfo[]),
        ]);
        setBotEvents(evPage.events);
        setActiveBotItems(sortBotItems(items));
        setPendingUserMsgs((prev) =>
          prev.filter(
            (p) =>
              !evPage.events.some(
                (e) =>
                  e.event?.type === "user_message" &&
                  typeof e.event.text === "string" &&
                  e.event.text.trim() === p.text.trim(),
              ) && Date.now() - p.at < 60_000,
          ),
        );
      } else if (selectionKind === "vault") {
        const secrets = await listVaultSecrets();
        setVaultSecrets(secrets);
      }
    } catch {
      // ignore transient poll failures
    }
  }, [open, selectionKind, selectionChannel, activeBotId, activeBotMachineId]);

  useEffect(() => {
    if (!open) return;
    void refreshActiveStream();
    // Real-time WebSocket push handles streaming with 0ms latency; polling stays as a light reconnect fallback.
    const intervalMs = activeBotWorking || pendingUserMsgs.length > 0 ? 3000 : 6000;
    const id = setInterval(() => void refreshActiveStream(), intervalMs);
    return () => clearInterval(id);
  }, [open, refreshActiveStream, activeBotWorking, pendingUserMsgs.length]);

  // Real-time WebSocket push for Bot session lifecycle & token-by-token events
  useEffect(() => {
    if (!open) return;
    return subscribeBotSyncEvents((ev) => {
      if (ev.type === "agent_session_created") {
        setBots((prev) =>
          prev.some((b) => b.id === ev.session.id)
            ? prev
            : [ev.session as CoordinatorBotSessionInfo, ...prev],
        );
      } else if (ev.type === "agent_session_updated") {
        setBots((prev) =>
          prev.map((b) =>
            b.id === ev.session.id ? ({ ...b, ...ev.session } as CoordinatorBotSessionInfo) : b,
          ),
        );
      } else if (ev.type === "agent_session_destroyed") {
        setBots((prev) => prev.filter((b) => b.id !== ev.session_id));
      } else if (ev.type === "agent_session_event" && ev.session_id === activeBotId) {
        setBotEvents((prev) =>
          mergeBotEventEntry(prev, {
            seq: ev.seq,
            event: ev.event,
          }),
        );
        if (ev.event?.type === "user_message" && typeof ev.event.text === "string") {
          const incomingText = ev.event.text.trim();
          setPendingUserMsgs((prev) => prev.filter((p) => p.text.trim() !== incomingText));
        }
      }
    });
  }, [open, activeBotId]);

  useEffect(() => {
    if (!open || !activeBotId) {
      setSoulText("");
      setMemoryText("");
      setSoulDirty(false);
      setMemoryDirty(false);
      return;
    }
    let cancelled = false;
    setSoulDirty(false);
    setMemoryDirty(false);
    void Promise.all([
      getBotSoul(activeBotId).catch(() => ({ content: "" })),
      getBotMemory(activeBotId).catch(() => ({ content: "" })),
    ]).then(([s, m]) => {
      if (cancelled) return;
      setSoulText(s.content ?? "");
      setMemoryText(m.content ?? "");
    });
    return () => {
      cancelled = true;
    };
  }, [open, activeBotId]);

  const timeline = useMemo(() => buildTimeline(botEvents), [botEvents]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [channelMessages.length, timeline.length, pendingUserMsgs.length, activeBotWorking, selection]);

  if (!open) return null;

  const openInspectorAt = (tab: InspectorTab) => {
    if (inspectorOpen && inspectorTab === tab) {
      setInspectorOpen(false);
    } else {
      setInspectorTab(tab);
      setInspectorOpen(true);
    }
  };

  const showError = (err: unknown, fallback: string, retry?: () => void) => {
    const info = describeBotError(err, fallback);
    setErrorBanner({ message: info.message, retry: info.retryable ? retry : undefined });
  };

  /**
   * Make sure the Space has a default directory, saving the entered one if it
   * does not. The directory always comes from the Space, never from a focused
   * terminal or $HOME.
   */
  const ensureSpaceCwd = async (space: SpaceInfo, entered: string): Promise<SpaceInfo> => {
    if (space.default_cwd?.trim()) return space;
    const cwd = entered.trim();
    if (!cwd) throw new Error("请先填写工作目录");
    const updated = await updateSpace(space.id, { default_cwd: cwd });
    setSpaces((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    return updated;
  };

  // `knownSpace` lets a retry reuse a Space that was created before a later step failed.
  const handleSetupManager = async (input: ManagerSetupInput, knownSpace?: SpaceInfo) => {
    if (!onlineMachine) return;
    let space: SpaceInfo | null = knownSpace ?? activeSpace;
    setCoordBusy(true);
    setErrorBanner(null);
    try {
      if (!space) {
        const created = await createSpace({
          name: input.spaceName ?? "",
          default_cwd: input.cwd,
        });
        space = created;
        setSpaces((prev) => (prev.some((s) => s.id === created.id) ? prev : [...prev, created]));
        setSelectedSpaceId(created.id);
      }
      space = await ensureSpaceCwd(space, input.cwd);
      const cwd = space.default_cwd?.trim();
      if (!cwd) throw new Error("请先填写工作目录");
      if (deviceId) {
        await requestControl(onlineMachine.id, deviceId).catch(() => {});
      }
      const res = await provisionSpaceCoordinator(space.id, {
        machine_id: onlineMachine.id,
        agent_kind: input.engine,
        cwd,
        title: "Offdesk Bot",
        handle: "offdesk-bot",
        device_id: deviceId ?? undefined,
      });
      setSpaceCoord(res);
      setCoordError(false);
      await refreshWorkspace();
      if (res.coordinator) {
        setSelection({ kind: "bot", sessionId: res.coordinator.id });
      }
    } catch (err) {
      const reuse = space ?? undefined;
      showError(err, "启用经理失败", () => void handleSetupManager(input, reuse));
    } finally {
      setCoordBusy(false);
    }
  };

  const handleToggleBotCoordinator = async (bot: CoordinatorBotSessionInfo) => {
    if (!activeSpace) return;
    setCoordBusy(true);
    setErrorBanner(null);
    try {
      const res = bot.is_coordinator
        ? await unsetSpaceCoordinator(activeSpace.id)
        : await promoteSpaceCoordinator(activeSpace.id, bot.id);
      setSpaceCoord(res);
      await refreshWorkspace();
    } catch (err) {
      showError(err, "更新 Space 经理失败");
    } finally {
      setCoordBusy(false);
    }
  };

  const handleCreateBot = async () => {
    if (!newBotMachineId || !activeSpace) return;
    const handleClean = formatBotHandle(newBotHandle || newBotEngine).replace(/^@/, "");
    setCreatingBot(true);
    setErrorBanner(null);
    try {
      const space = await ensureSpaceCwd(activeSpace, newBotCwd);
      const cwd = space.default_cwd?.trim();
      if (!cwd) throw new Error("请先填写工作目录");
      if (deviceId) {
        await requestControl(newBotMachineId, deviceId).catch(() => {});
      }
      const created = await createBotSession(newBotMachineId, {
        agent_kind: newBotEngine,
        cwd,
        title: handleClean,
        auto_run: newBotAutoRun,
        device_id: deviceId ?? undefined,
      });
      await patchBotProfile(created.id, {
        handle: handleClean,
        space_id: space.id,
        persistent: true,
      }).catch(() => {});
      if (newBotRole.trim()) {
        await putBotSoul(created.id, `# ${handleClean}\n\n${newBotRole.trim()}\n`).catch(() => {});
      }
      setShowNewBotModal(false);
      setNewBotHandle("");
      setNewBotRole("");
      await refreshWorkspace();
      await refreshCoordinator();
      setSelection({ kind: "bot", sessionId: created.id });
    } catch (err) {
      showError(err, "创建 Bot 失败", () => void handleCreateBot());
    } finally {
      setCreatingBot(false);
    }
  };

  const stageComposerImages = (files: File[]) => {
    if (files.length === 0) return;
    const next = files.map((file, idx) => ({
      id: `img-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      file,
      previewUrl: URL.createObjectURL(file),
    }));
    setStagedImages((prev) => [...prev, ...next]);
  };

  const removeStagedImage = (id: string) => {
    setStagedImages((prev) => {
      const target = prev.find((i) => i.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((i) => i.id !== id);
    });
  };

  const flashActionToast = (key: string, label: string) => {
    setActionToast((prev) => ({ ...prev, [key]: label }));
    setTimeout(() => {
      setActionToast((prev) => {
        if (prev[key] !== label) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }, 1800);
  };

  const handleCopyMsg = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      flashActionToast(key, "已复制");
    } catch {
      flashActionToast(key, "复制失败");
    }
  };

  const handleSaveMsgToNote = async (key: string, text: string) => {
    try {
      const firstLine =
        text
          .split(/\r?\n/)
          .map((l) => l.replace(/^#+\s*/, "").replace(/\*\*/g, "").trim())
          .find((l) => l.length > 0) ?? "Bot Note";
      const title = firstLine.length > 60 ? `${firstLine.slice(0, 59)}…` : firstLine;
      await upsertDraft({
        title,
        content: text,
        space_id: activeSpace?.id ?? null,
        force_new: true,
      });
      flashActionToast(key, "已存为 Note");
    } catch (err) {
      showError(err, "保存 Note 失败");
    }
  };

  const handleCreateTodoFromMsg = async (key: string, text: string) => {
    try {
      const firstLine =
        text
          .split(/\r?\n/)
          .map((l) => l.replace(/^#+\s*/, "").replace(/^[-*]\s+/, "").replace(/\*\*/g, "").trim())
          .find((l) => l.length > 0) ?? "Follow up";
      const title = firstLine.length > 80 ? `${firstLine.slice(0, 79)}…` : firstLine;
      await createTodo({
        title,
        notes: text.slice(0, 1200),
        space_id: activeSpace?.id ?? null,
      });
      flashActionToast(key, "已加入 Todo");
    } catch (err) {
      showError(err, "加入 Todo 失败");
    }
  };

  const handleCancelTurn = async () => {
    if (!activeBot) return;
    setErrorBanner(null);
    try {
      if (deviceId) {
        await requestControl(activeBot.machine_id, deviceId).catch(() => {});
      }
      await cancelBotSession(activeBot.machine_id, activeBot.id);
      setPendingUserMsgs([]);
      await Promise.all([refreshWorkspace(), refreshActiveStream()]);
    } catch (err) {
      showError(err, "停止执行失败");
    }
  };

  const handleRetryPending = async () => {
    const lastPending = pendingUserMsgs[pendingUserMsgs.length - 1];
    if (!lastPending || !activeBot || sending) return;
    setSending(true);
    setErrorBanner(null);
    setTurnStartedAt(Date.now());
    setElapsedSec(0);
    try {
      if (deviceId) {
        await requestControl(activeBot.machine_id, deviceId).catch(() => {});
      }
      await resumeBotSession(activeBot.machine_id, activeBot.id, deviceId ?? undefined).catch(() => {});
      await promptBotSession(activeBot.machine_id, activeBot.id, {
        text: lastPending.text,
        device_id: deviceId ?? undefined,
      });
      await Promise.all([refreshActiveStream(), refreshWorkspace()]);
    } catch (err) {
      showError(err, "重试失败", () => void handleRetryPending());
    } finally {
      setSending(false);
    }
  };

  const handleSend = async (overrideText?: string) => {
    const rawText = (overrideText ?? composerText).trim();
    const imagesToUpload = overrideText !== undefined ? [] : stagedImages;
    if ((!rawText && imagesToUpload.length === 0) || sending) return;
    // Never send into the void: without a manager (or another Bot) nobody would receive it.
    if (selection.kind === "bot" && !activeBot) return;
    setSending(true);
    setErrorBanner(null);
    setShowMentionPicker(false);

    let finalText = rawText;

    try {
      if (imagesToUpload.length > 0) {
        const targetMachineId =
          (selection.kind === "bot" ? activeBot?.machine_id : undefined) ??
          onlineMachine?.id ??
          null;
        if (!targetMachineId) {
          throw new Error("No online machine available to upload pasted image");
        }
        const uploadedPaths: string[] = [];
        for (const item of imagesToUpload) {
          const ext = item.file.type.split("/")[1]?.replace(/[^a-z0-9]/gi, "") || "png";
          const safeName =
            item.file.name && item.file.name !== "image.png"
              ? item.file.name
              : `bot-paste-${Date.now()}.${ext}`;
          const namedFile = new File([item.file], safeName, { type: item.file.type || "image/png" });
          const res = await uploadToDirectory({
            machineId: targetMachineId,
            destDir: "/tmp",
            file: namedFile,
            onConflict: "keep_both",
            api: { uploadBegin, uploadChunk, uploadEnd, uploadAbort },
          });
          uploadedPaths.push(res.path);
        }
        const attachLines = uploadedPaths
          .map((p) => `[Attached image: ${p}]`)
          .join("\n");
        finalText = finalText
          ? `${finalText}\n\n${attachLines}`
          : `Please inspect the attached image(s):\n${attachLines}`;
      }

      const optimisticKey = `opt-${Date.now()}`;
      setPendingUserMsgs((prev) => [...prev, { key: optimisticKey, text: finalText, at: Date.now() }]);
      setTurnStartedAt(Date.now());
      setElapsedSec(0);
      if (overrideText === undefined) {
        setComposerText("");
        for (const item of imagesToUpload) URL.revokeObjectURL(item.previewUrl);
        setStagedImages([]);
      }
      stickToBottomRef.current = true;

      if (selection.kind === "channel") {
        await sendChannelMessage(selection.channel, { body: finalText });
      } else if (selection.kind === "bot" && activeBot) {
        if (deviceId) {
          await requestControl(activeBot.machine_id, deviceId).catch(() => {});
        }
        if (activeBot.status === "disconnected" || activeBot.status === "error") {
          await resumeBotSession(activeBot.machine_id, activeBot.id, deviceId ?? undefined).catch(() => {});
        }
        try {
          await promptBotSession(activeBot.machine_id, activeBot.id, {
            text: finalText,
            device_id: deviceId ?? undefined,
          });
        } catch (firstErr) {
          const msg = firstErr instanceof Error ? firstErr.message : String(firstErr);
          if (msg.includes("409") || msg.toLowerCase().includes("not running")) {
            await resumeBotSession(activeBot.machine_id, activeBot.id, deviceId ?? undefined);
            await promptBotSession(activeBot.machine_id, activeBot.id, {
              text: finalText,
              device_id: deviceId ?? undefined,
            });
          } else {
            throw firstErr;
          }
        }
      }
      await Promise.all([refreshActiveStream(), refreshWorkspace()]);
    } catch (err) {
      showError(err, "发送失败", () => void handleRetryPending());
    } finally {
      setSending(false);
    }
  };

  const handleCreateWorkItem = async (botId: string) => {
    const title = newItemTitle.trim();
    if (!title || creatingItem) return;
    setCreatingItem(true);
    setErrorBanner(null);
    try {
      await createBotItem(botId, {
        title,
        status: "open",
        space_id: activeSpace?.id ?? null,
      });
      setNewItemTitle("");
      await Promise.all([refreshWorkspace(), refreshActiveStream()]);
    } catch (err) {
      showError(err, "创建工单失败");
    } finally {
      setCreatingItem(false);
    }
  };

  const handleUpdateItemStatus = async (item: BotItemInfo, status: BotItemStatus) => {
    try {
      await updateBotItem(item.id, { status });
      await Promise.all([refreshWorkspace(), refreshActiveStream()]);
    } catch (err) {
      showError(err, "更新工单失败");
    }
  };

  const handleDeleteItem = async (itemId: string) => {
    try {
      await deleteBotItem(itemId);
      await Promise.all([refreshWorkspace(), refreshActiveStream()]);
    } catch (err) {
      showError(err, "删除工单失败");
    }
  };

  const handleSaveSoul = async () => {
    if (!activeBot || savingDoc) return;
    setSavingDoc(true);
    try {
      await putBotSoul(activeBot.id, soulText);
      setSoulDirty(false);
      setDocSavedNotice("SOUL.md saved");
      setTimeout(() => setDocSavedNotice(null), 2000);
      await refreshCoordinator();
    } catch (err) {
      showError(err, "保存 SOUL.md 失败");
    } finally {
      setSavingDoc(false);
    }
  };

  const handleSaveMemory = async () => {
    if (!activeBot || savingDoc) return;
    setSavingDoc(true);
    try {
      await putBotMemory(activeBot.id, memoryText, false);
      setMemoryDirty(false);
      setDocSavedNotice("MEMORY.md saved");
      setTimeout(() => setDocSavedNotice(null), 2000);
    } catch (err) {
      showError(err, "保存 MEMORY.md 失败");
    } finally {
      setSavingDoc(false);
    }
  };

  const handleAddVaultSecret = async () => {
    if (!vaultName.trim() || !vaultValue.trim()) return;
    try {
      await createVaultSecret({
        name: vaultName.trim(),
        category: vaultCategory,
        secret_value: vaultValue.trim(),
      });
      setVaultName("");
      setVaultValue("");
      await refreshActiveStream();
    } catch (err) {
      showError(err, "保存密钥失败");
    }
  };

  const activeChannelSpace =
    selection.kind === "channel" ? findSpaceForChannel(spaces, selection.channel) : activeSpace;

  const specialistBots = bots.filter(
    (b) =>
      (!coordinator || b.id !== coordinator.id) &&
      (!activeSpace || !b.space_id || b.space_id === activeSpace.id),
  );
  const spaceItems = sortBotItems(
    allItems.filter((i) => !activeSpace || !i.space_id || i.space_id === activeSpace.id),
  );
  const activeBotRoleSummary = activeBot ? botRoleLine(activeBot, soulText) : "";
  const composerLocked = selection.kind === "bot" && !activeBot;
  const showManagerSetup = selection.kind === "bot" && !activeBot;
  const setupLoading =
    !workspaceLoaded || (Boolean(activeSpace) && !coordinator && !coordError && !spaceCoord);
  // @mention routing is part of the hidden multi-Bot room surface.
  const spaceBotsForMention: CoordinatorBotSessionInfo[] = [];
  if (BOTS_LEGACY_FEATURES_ENABLED) {
    if (coordinator) spaceBotsForMention.push(coordinator);
    for (const b of specialistBots) {
      if (!spaceBotsForMention.some((x) => x.id === b.id)) spaceBotsForMention.push(b);
    }
  }
  const desktopTitlebarOffset = isTauri() && !isTauriMobile() ? 36 : 0;

  return (
    <div
      data-testid="bot-chat-workspace"
      style={{
        position: "fixed",
        top: desktopTitlebarOffset,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 60,
        background: colors.bg0,
        color: colors.fg0,
        fontFamily: PROSE_FONT,
        display: "flex",
        flexDirection: "row",
        overflow: "hidden",
      }}
    >
      <style>{`
        @keyframes offdeskBotPulse {
          0%, 100% { opacity: 1; transform: scale(1); }
          50% { opacity: 0.4; transform: scale(0.82); }
        }
        @keyframes offdeskBotSpin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        .offdesk-bot-pulse { animation: offdeskBotPulse 1.4s ease-in-out infinite; }
        .offdesk-bot-spin { animation: offdeskBotSpin 1s linear infinite; }
        .offdesk-bot-msg-actions { opacity: 0.45; transition: opacity 0.15s ease; }
        .offdesk-bot-msg-wrap:hover .offdesk-bot-msg-actions { opacity: 1; }
        .offdesk-starter-card:hover { background: ${colors.bg2} !important; border-color: ${colors.line} !important; }
      `}</style>
      {/* LEFT RAIL */}
      {(!isCompact || sidebarOpenMobile) && (
        <aside
          style={{
            width: isCompact ? "100%" : 244,
            flexShrink: 0,
            borderRight: `1px solid ${colors.border}`,
            background: colors.bg1,
            display: "flex",
            flexDirection: "column",
            minHeight: 0,
          }}
        >
          {/* Rail Header */}
          <div
            style={{
              height: 48,
              padding: "0 14px",
              borderBottom: `1px solid ${colors.border}`,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Bot size={15} color={colors.fg1} />
              <span style={{ fontWeight: 600, fontSize: 13.5, color: colors.fg0 }}>
                Bots
              </span>
            </div>
            <button
              type="button"
              onClick={onClose}
              title="关闭 (Esc)"
              style={iconBtnStyle}
            >
              <X size={15} />
            </button>
          </div>

          {/* Space Selector */}
          {spaces.length > 0 && (
            <div style={{ padding: "10px 12px 6px" }}>
              <select
                aria-label="Space"
                data-testid="bots-space-select"
                value={activeSpace?.id ?? ""}
                onChange={(e) => {
                  setSelectedSpaceId(e.target.value);
                  setSpaceCoord(null);
                  setSelection(MANAGER_SELECTION);
                }}
                style={{
                  width: "100%",
                  background: colors.bg0,
                  color: colors.fg0,
                  border: `1px solid ${colors.border}`,
                  borderRadius: 8,
                  padding: "6px 10px",
                  fontSize: 12.5,
                  fontWeight: 500,
                  fontFamily: PROSE_FONT,
                }}
              >
                {spaces.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Scrollable Roster */}
          <div style={{ flex: 1, overflowY: "auto", padding: "10px 10px 14px", display: "flex", flexDirection: "column", gap: 18 }}>
            {/* Coordinator */}
            <div>
              <div style={sectionHeaderStyle}>
                <span>经理</span>
              </div>
              {coordinator ? (
                <button
                  type="button"
                  data-testid="bots-manager-entry"
                  onClick={() => {
                    setSelection({ kind: "bot", sessionId: coordinator.id });
                    setSidebarOpenMobile(false);
                  }}
                  style={{
                    width: "100%",
                    textAlign: "left",
                    padding: "9px 10px",
                    borderRadius: 9,
                    border: `1px solid ${
                      activeBot?.id === coordinator.id ? colors.line : "transparent"
                    }`,
                    background: activeBot?.id === coordinator.id ? colors.bg2 : "transparent",
                    color: colors.fg0,
                    cursor: "pointer",
                    display: "flex",
                    flexDirection: "column",
                    gap: 3,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                    <span style={{ fontWeight: 600, fontSize: 13, display: "inline-flex", alignItems: "center", gap: 7 }}>
                      <span
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: 99,
                          background: statusDotColor(coordinator.status),
                          flexShrink: 0,
                        }}
                      />
                      {formatBotHandle(coordinator.handle, coordinator.title)}
                    </span>
                    <Crown size={12} color={colors.accent} />
                  </div>
                  <div style={{ fontSize: 11.5, color: colors.fg3, paddingLeft: 14 }}>
                    {coordinator.status === "working"
                      ? "工作中…"
                      : (ENGINE_LABELS[coordinator.agent_kind] ?? coordinator.agent_kind)}
                  </div>
                </button>
              ) : (
                <div style={{ fontSize: 12, color: colors.fg3, padding: "4px 8px", lineHeight: 1.5 }}>
                  尚未启用，请在右侧完成设置。
                </div>
              )}
            </div>

            {/* Team Bots */}
            <div>
              <div style={sectionHeaderStyle}>
                <span>团队</span>
                {activeSpace && (
                  <button
                    type="button"
                    data-testid="bots-new-bot"
                    onClick={() => setShowNewBotModal(true)}
                    style={tinyTextBtnStyle}
                    title="新建团队成员"
                  >
                    <Plus size={12} /> 新建
                  </button>
                )}
              </div>
              {specialistBots.length === 0 ? (
                <div style={{ fontSize: 12, color: colors.fg3, padding: "4px 8px", lineHeight: 1.5 }}>
                  还没有团队成员。
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                  {specialistBots.map((bot) => {
                    const selected = selection.kind === "bot" && selection.sessionId === bot.id;
                    const counts = itemsByBot.get(bot.id);
                    return (
                      <button
                        key={bot.id}
                        type="button"
                        onClick={() => {
                          setSelection({ kind: "bot", sessionId: bot.id });
                          setSidebarOpenMobile(false);
                        }}
                        style={{
                          width: "100%",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                          padding: "7px 10px",
                          borderRadius: 8,
                          border: "none",
                          background: selected ? colors.bg2 : "transparent",
                          color: selected ? colors.fg0 : colors.fg1,
                          cursor: "pointer",
                          textAlign: "left",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                          <span
                            style={{
                              width: 7,
                              height: 7,
                              borderRadius: 99,
                              background: statusDotColor(bot.status),
                              flexShrink: 0,
                            }}
                          />
                          <span
                            style={{
                              fontSize: 13,
                              fontWeight: selected ? 600 : 400,
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {formatBotHandle(bot.handle, bot.title)}
                          </span>
                        </div>
                        {counts && counts.needsYou > 0 ? (
                          <span
                            style={{
                              fontSize: 10.5,
                              fontWeight: 600,
                              padding: "1px 6px",
                              borderRadius: 999,
                              background: "rgba(245, 158, 11, 0.16)",
                              color: colors.warn,
                            }}
                          >
                            {counts.needsYou}
                          </span>
                        ) : counts && counts.open > 0 ? (
                          <span style={{ fontSize: 11, color: colors.fg3 }}>{counts.open}</span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {BOTS_LEGACY_FEATURES_ENABLED && (
            <div>
              <div style={sectionHeaderStyle}>
                <span>ROOMS</span>
                <button
                  type="button"
                  onClick={() => setShowNewRoomModal(true)}
                  style={tinyTextBtnStyle}
                  title="New room"
                >
                  <Plus size={12} />
                </button>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                {channels.map((ch) => {
                  const selected = selection.kind === "channel" && selection.channel === ch;
                  return (
                    <button
                      key={ch}
                      type="button"
                      onClick={() => {
                        setSelection({ kind: "channel", channel: ch });
                        setSidebarOpenMobile(false);
                      }}
                      style={{
                        width: "100%",
                        display: "flex",
                        alignItems: "center",
                        gap: 7,
                        padding: "7px 10px",
                        borderRadius: 8,
                        border: "none",
                        background: selected ? colors.bg2 : "transparent",
                        color: selected ? colors.fg0 : colors.fg2,
                        fontSize: 13,
                        fontWeight: selected ? 600 : 400,
                        cursor: "pointer",
                        textAlign: "left",
                      }}
                    >
                      <Hash size={13} color={selected ? colors.fg1 : colors.fg3} />
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {ch.replace(/^#/, "")}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
            )}
          </div>

          {/* Slim Vault Footer */}
          <div style={{ padding: "8px 10px", borderTop: `1px solid ${colors.border}` }}>
            <button
              type="button"
              data-testid="chat-vault-tab"
              onClick={() => {
                setSelection({ kind: "vault" });
                setSidebarOpenMobile(false);
              }}
              style={{
                width: "100%",
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "7px 10px",
                borderRadius: 8,
                border: "none",
                background: selection.kind === "vault" ? colors.bg2 : "transparent",
                color: selection.kind === "vault" ? colors.fg0 : colors.fg3,
                fontSize: 12.5,
                cursor: "pointer",
                textAlign: "left",
              }}
            >
              <KeyRound size={13} />
              <span>密钥库</span>
            </button>
          </div>
        </aside>
      )}

      {/* CENTER STAGE */}
      {(!isCompact || !sidebarOpenMobile) && (
        <main
          onDragOver={(e) => {
            if (Array.from(e.dataTransfer.types).includes("Files")) {
              e.preventDefault();
              if (!dragActive) setDragActive(true);
            }
          }}
          onDragLeave={(e) => {
            if (e.currentTarget === e.target) setDragActive(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            const imgs = Array.from(e.dataTransfer.files ?? []).filter((f) =>
              f.type.startsWith("image/"),
            );
            if (imgs.length > 0) stageComposerImages(imgs);
          }}
          style={{
            flex: 1,
            minWidth: 0,
            display: "flex",
            flexDirection: "column",
            background: colors.bg0,
            position: "relative",
          }}
        >
          {dragActive && (
            <div
              onDragLeave={() => setDragActive(false)}
              style={{
                position: "absolute",
                inset: 12,
                zIndex: 40,
                borderRadius: 14,
                border: `2px dashed ${colors.accent}`,
                background: colorAlpha.accentSoft,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: colors.fg0,
                fontSize: 15,
                fontWeight: 600,
                pointerEvents: "none",
              }}
            >
              松开以上传截图到对话
            </div>
          )}
          {/* Clean Minimal Header */}
          <header
            style={{
              height: 52,
              flexShrink: 0,
              padding: "0 18px",
              borderBottom: `1px solid ${colors.border}`,
              background: colors.bg0,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
              {isCompact && (
                <button
                  type="button"
                  onClick={() => setSidebarOpenMobile(true)}
                  style={ghostBtnStyle}
                >
                  ☰
                </button>
              )}
              {selection.kind === "bot" && activeBot && (
                <div style={{ display: "flex", flexDirection: "column", minWidth: 0, gap: 1 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                    <span
                      className={activeBotWorking ? "offdesk-bot-pulse" : undefined}
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: 99,
                        background: statusDotColor(activeBot.status),
                        flexShrink: 0,
                      }}
                    />
                    <span style={{ fontWeight: 600, fontSize: 14, color: colors.fg0 }}>
                      {formatBotHandle(activeBot.handle, activeBot.title)}
                    </span>
                    <span
                      style={{
                        fontSize: 11,
                        padding: "1px 7px",
                        borderRadius: 999,
                        background: activeBotWorking ? colorAlpha.accentSoft : colors.bg1,
                        border: `1px solid ${colors.border}`,
                        color: activeBotWorking ? colors.accent : colors.fg2,
                        fontWeight: 500,
                        whiteSpace: "nowrap",
                      }}
                    >
                      {activeBotWorking
                        ? `工作中 · ${formatElapsed(elapsedSec)}`
                        : activeBot.status === "disconnected"
                          ? "休眠"
                          : activeBot.status === "idle"
                            ? "空闲"
                            : activeBot.status === "error"
                              ? "出错"
                              : activeBot.status}
                    </span>
                    <span style={{ fontSize: 11.5, color: colors.fg3, whiteSpace: "nowrap" }}>
                      {ENGINE_LABELS[activeBot.agent_kind] ?? activeBot.agent_kind}
                    </span>
                  </div>
                  {activeBotRoleSummary && !isCompact && (
                    <div
                      style={{
                        fontSize: 11.5,
                        color: colors.fg3,
                        paddingLeft: 16,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {activeBotRoleSummary}
                    </div>
                  )}
                </div>
              )}
              {showManagerSetup && (
                <span data-testid="bots-header-title" style={{ fontWeight: 600, fontSize: 14, color: colors.fg0 }}>
                  {activeSpace ? `${activeSpace.name} · 经理` : "开始使用"}
                </span>
              )}
              {BOTS_LEGACY_FEATURES_ENABLED && selection.kind === "channel" && (
                <>
                  <Hash size={15} color={colors.fg2} />
                  <span style={{ fontWeight: 600, fontSize: 14 }}>
                    {selection.channel.replace(/^#/, "")}
                  </span>
                  {coordinator && (
                    <span style={{ fontSize: 12, color: colors.fg3 }}>
                      Coordinator: {formatBotHandle(coordinator.handle, coordinator.title)}
                    </span>
                  )}
                </>
              )}
              {selection.kind === "vault" && (
                <>
                  <KeyRound size={15} color={colors.fg2} />
                  <span style={{ fontWeight: 600, fontSize: 14 }}>密钥与 API Key 库</span>
                </>
              )}
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
              {selection.kind === "bot" && activeBot && (
                <>
                  <button
                    type="button"
                    onClick={() => openInspectorAt("items")}
                    style={inspectorOpen && inspectorTab === "items" ? activeTabBtnStyle : ghostBtnStyle}
                  >
                    <ClipboardList size={12} /> 工单{activeBotItems.length > 0 ? ` (${activeBotItems.length})` : ""}
                  </button>
                  <button
                    type="button"
                    onClick={() => openInspectorAt("soul")}
                    style={inspectorOpen && inspectorTab === "soul" ? activeTabBtnStyle : ghostBtnStyle}
                  >
                    <BookOpen size={12} /> 角色
                  </button>
                  <button
                    type="button"
                    onClick={() => openInspectorAt("memory")}
                    style={inspectorOpen && inspectorTab === "memory" ? activeTabBtnStyle : ghostBtnStyle}
                  >
                    <Brain size={12} /> 记忆
                  </button>
                  {activeSpace && !activeBot.is_coordinator && (
                    <button
                      type="button"
                      disabled={coordBusy}
                      onClick={() => void handleToggleBotCoordinator(activeBot)}
                      style={ghostBtnStyle}
                      title="设为 Space 经理"
                    >
                      <Crown size={12} />
                    </button>
                  )}
                  {activeBotWorking && (
                    <button
                      type="button"
                      onClick={() =>
                        void cancelBotSession(activeBot.machine_id, activeBot.id).then(refreshWorkspace)
                      }
                      style={ghostBtnStyle}
                      title="停止当前执行"
                    >
                      <Square size={11} /> 停止
                    </button>
                  )}
                  {(activeBot.status === "disconnected" || activeBot.status === "error") && (
                    <button
                      type="button"
                      onClick={() =>
                        void resumeBotSession(activeBot.machine_id, activeBot.id).then(refreshWorkspace)
                      }
                      style={ghostBtnStyle}
                    >
                      <Play size={11} /> 恢复
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (!window.confirm(`确定删除 ${formatBotHandle(activeBot.handle, activeBot.title)}？`)) return;
                      void deleteBotSession(activeBot.machine_id, activeBot.id)
                        .then(async () => {
                          setSelection(MANAGER_SELECTION);
                          await refreshWorkspace();
                          await refreshCoordinator();
                        })
                        .catch((err) => showError(err, "删除 Bot 失败"));
                    }}
                    style={iconBtnStyle}
                    title="删除 Bot"
                  >
                    <Trash2 size={13} />
                  </button>
                </>
              )}
              {BOTS_LEGACY_FEATURES_ENABLED && selection.kind === "channel" && (
                <button
                  type="button"
                  onClick={() => setInspectorOpen((v) => !v)}
                  style={inspectorOpen ? activeTabBtnStyle : ghostBtnStyle}
                >
                  <ClipboardList size={12} /> Work Items{spaceItems.length > 0 ? ` (${spaceItems.length})` : ""}
                </button>
              )}
            </div>
          </header>

          {errorBanner && (
            <div
              style={{
                padding: "8px 18px",
                background: "rgba(239, 68, 68, 0.1)",
                color: colors.err,
                fontSize: 12.5,
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                borderBottom: `1px solid ${colors.border}`,
              }}
            >
              <span data-testid="bots-error-banner">{errorBanner.message}</span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                {errorBanner.retry && (
                  <button
                    type="button"
                    onClick={() => {
                      const retry = errorBanner.retry;
                      setErrorBanner(null);
                      retry?.();
                    }}
                    style={{
                      border: `1px solid ${colors.err}`,
                      background: "transparent",
                      color: colors.err,
                      borderRadius: 6,
                      padding: "2px 8px",
                      fontSize: 12,
                      cursor: "pointer",
                    }}
                  >
                    重试
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setErrorBanner(null)}
                  aria-label="关闭提示"
                  style={{ border: "none", background: "transparent", color: colors.err, cursor: "pointer" }}
                >
                  <X size={13} />
                </button>
              </span>
            </div>
          )}

          {/* VAULT VIEW */}
          {selection.kind === "vault" ? (
            <div style={{ flex: 1, overflowY: "auto", padding: 24, maxWidth: 720, width: "100%", margin: "0 auto" }}>
              <div
                style={{
                  background: colors.bg1,
                  border: `1px solid ${colors.border}`,
                  borderRadius: 12,
                  padding: 16,
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                  marginBottom: 20,
                }}
              >
                <div style={{ fontWeight: 600, fontSize: 13.5 }}>Add Encrypted Secret</div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <input
                    placeholder="Secret name (e.g. OPENAI_API_KEY)"
                    value={vaultName}
                    onChange={(e) => setVaultName(e.target.value)}
                    style={{ ...inputStyle, flex: 2, minWidth: 160 }}
                  />
                  <select
                    value={vaultCategory}
                    onChange={(e) => setVaultCategory(e.target.value as VaultCategory)}
                    style={{ ...inputStyle, flex: 1, minWidth: 120 }}
                  >
                    <option value="api_key">API Key</option>
                    <option value="account">Account</option>
                    <option value="token">Token</option>
                    <option value="env">Env Var</option>
                  </select>
                </div>
                <input
                  type="password"
                  placeholder="Secret value"
                  value={vaultValue}
                  onChange={(e) => setVaultValue(e.target.value)}
                  style={inputStyle}
                />
                <div style={{ display: "flex", justifyContent: "flex-end" }}>
                  <button type="button" onClick={() => void handleAddVaultSecret()} style={primaryBtnStyle}>
                    Save Secret
                  </button>
                </div>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {vaultSecrets.map((s) => (
                  <div
                    key={s.id}
                    style={{
                      padding: "10px 14px",
                      borderRadius: 10,
                      border: `1px solid ${colors.border}`,
                      background: colors.bg1,
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 10,
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>{s.name}</div>
                      <div style={{ fontSize: 11.5, color: colors.fg3 }}>{s.category}</div>
                      {revealedSecret?.id === s.id && (
                        <code style={{ fontSize: 11.5, color: colors.accent }}>{revealedSecret.value}</code>
                      )}
                    </div>
                    <div style={{ display: "flex", gap: 6 }}>
                      <button
                        type="button"
                        onClick={() =>
                          void revealVaultSecret(s.id).then((res) =>
                            setRevealedSecret({ id: s.id, value: res.value }),
                          )
                        }
                        style={ghostBtnStyle}
                      >
                        Reveal
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteVaultSecret(s.id).then(refreshActiveStream)}
                        style={{ ...ghostBtnStyle, color: colors.err }}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <>
              {/* CENTERED EDITORIAL CONVERSATION STREAM */}
              <div
                ref={scrollRef}
                onScroll={() => {
                  const el = scrollRef.current;
                  if (!el) return;
                  stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
                }}
                style={{
                  flex: 1,
                  overflowY: "auto",
                  padding: "24px 20px 28px",
                }}
              >
                <div
                  style={{
                    maxWidth: 740,
                    width: "100%",
                    margin: "0 auto",
                    display: "flex",
                    flexDirection: "column",
                    gap: 18,
                  }}
                >
                  {showManagerSetup &&
                    (setupLoading ? (
                      <div
                        data-testid="bots-setup-loading"
                        style={{ margin: "64px auto 0", fontSize: 13, color: colors.fg3 }}
                      >
                        正在加载…
                      </div>
                    ) : coordError && activeSpace && !coordinator ? (
                      <div
                        data-testid="bots-coord-error"
                        style={{
                          margin: "64px auto 0",
                          display: "flex",
                          flexDirection: "column",
                          alignItems: "center",
                          gap: 10,
                          fontSize: 13,
                          color: colors.fg2,
                        }}
                      >
                        <span>暂时无法读取「{activeSpace.name}」的经理状态。</span>
                        <button
                          type="button"
                          onClick={() => {
                            setCoordError(false);
                            void refreshCoordinator();
                          }}
                          style={primaryBtnStyle}
                        >
                          重试
                        </button>
                      </div>
                    ) : (
                      <BotsManagerSetup
                        key={activeSpace?.id ?? "no-space"}
                        space={activeSpace}
                        machineName={onlineMachine?.name ?? null}
                        directoryHint={
                          onlineMachine?.home_dir ? `${onlineMachine.home_dir}/projects/app` : undefined
                        }
                        busy={coordBusy}
                        onSubmit={(input) => void handleSetupManager(input)}
                      />
                    ))}

                  {BOTS_LEGACY_FEATURES_ENABLED &&
                    selection.kind === "channel" &&
                    channelMessages.length === 0 &&
                    pendingUserMsgs.length === 0 && (
                      <EmptyStarter
                        title={`#${selection.channel.replace(/^#/, "")}`}
                        subtitle={
                          coordinator
                            ? `直接说出你的需求，${formatBotHandle(coordinator.handle, coordinator.title)} 会自动协调处理，也可以 @ 指定专职助手。`
                            : "在左侧启用 Offdesk Bot 即可自动协调，或直接 @ 任意专职助手。"
                        }
                        onPick={(p) => void handleSend(p)}
                      />
                    )}

                  {BOTS_LEGACY_FEATURES_ENABLED &&
                    selection.kind === "channel" &&
                    channelMessages.map((msg) => {
                      const isHuman = !msg.from_terminal_id;
                      if (isHuman) {
                        return (
                          <div key={msg.id} style={{ alignSelf: "flex-end", maxWidth: "78%" }}>
                            <div style={userBubbleStyle}>{msg.body}</div>
                            <div style={{ fontSize: 11, color: colors.fg3, textAlign: "right", marginTop: 4 }}>
                              {formatAge(msg.created_at)}
                            </div>
                          </div>
                        );
                      }
                      const msgKey = `ch-${msg.id}`;
                      return (
                        <div key={msg.id} className="offdesk-bot-msg-wrap" style={{ alignSelf: "flex-start", width: "100%" }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 7, marginBottom: 6, fontSize: 12, color: colors.fg2 }}>
                            <Bot size={13} color={colors.accent} />
                            <span style={{ fontWeight: 600, color: colors.fg0 }}>{msg.from_label || "Bot"}</span>
                            <span style={{ color: colors.fg3 }}>{formatAge(msg.created_at)}</span>
                          </div>
                          <div style={assistantProseStyle}>
                            <DraftArtifactPreview content={msg.body} compact />
                          </div>
                          <div
                            className="offdesk-bot-msg-actions"
                            style={{ display: "flex", alignItems: "center", gap: 4, marginTop: 6 }}
                          >
                            <button
                              type="button"
                              onClick={() => void handleCopyMsg(msgKey, msg.body)}
                              style={msgActionBtnStyle}
                            >
                              <Copy size={12} /> 复制
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleSaveMsgToNote(msgKey, msg.body)}
                              style={msgActionBtnStyle}
                            >
                              <FileText size={12} /> 存为 Note
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleCreateTodoFromMsg(msgKey, msg.body)}
                              style={msgActionBtnStyle}
                            >
                              <ListTodo size={12} /> 建 Todo
                            </button>
                            {actionToast[msgKey] && (
                              <span style={{ fontSize: 11.5, color: colors.ok, marginLeft: 4 }}>
                                {actionToast[msgKey]}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}

                  {selection.kind === "bot" &&
                    activeBot &&
                    timeline.length === 0 &&
                    pendingUserMsgs.length === 0 && (
                      <EmptyStarter
                        title={formatBotHandle(activeBot.handle, activeBot.title)}
                        subtitle={
                          activeBot.is_coordinator
                            ? "直接说出你的需求，经理会负责拆分和跟进。"
                            : activeBotRoleSummary ||
                              "直接下达任务或提问。它的角色设定（SOUL.md）、长期记忆（MEMORY.md）与工单都可在右上角随时查看编辑。"
                        }
                        onPick={(p) => void handleSend(p)}
                      />
                    )}

                  {selection.kind === "bot" &&
                    timeline.map((item, idx) => {
                      const isLastItem = idx === timeline.length - 1;
                      if (item.kind === "user") {
                        return (
                          <div key={item.key} style={{ alignSelf: "flex-end", maxWidth: "78%" }}>
                            <div style={userBubbleStyle}>{item.text}</div>
                          </div>
                        );
                      }
                      if (item.kind === "activity") {
                        const isLiveActivity =
                          isLastItem && (activeBotWorking || pendingUserMsgs.length > 0);
                        return (
                          <AgentActivityFeed
                            key={item.key}
                            steps={item.steps}
                            isLive={isLiveActivity}
                            elapsedSec={isLiveActivity ? elapsedSec : undefined}
                            onStop={isLiveActivity && activeBotWorking ? () => void handleCancelTurn() : undefined}
                          />
                        );
                      }
                      if (item.kind === "error") {
                        return (
                          <div
                            key={item.key}
                            style={{
                              padding: "10px 14px",
                              borderRadius: 10,
                              background: "rgba(239, 68, 68, 0.1)",
                              border: `1px solid rgba(239, 68, 68, 0.25)`,
                              color: colors.err,
                              fontSize: 13,
                              lineHeight: 1.5,
                              whiteSpace: "pre-wrap",
                            }}
                          >
                            {item.text}
                          </div>
                        );
                      }
                      return (
                        <div key={item.key} className="offdesk-bot-msg-wrap" style={{ alignSelf: "flex-start", width: "100%" }}>
                          <div style={assistantProseStyle}>
                            <DraftArtifactPreview content={item.text} compact />
                          </div>
                          {(!isLastItem || !activeBotWorking) && (
                            <div
                              className="offdesk-bot-msg-actions"
                              style={{ display: "flex", alignItems: "center", gap: 4, marginTop: 6 }}
                            >
                              <button
                                type="button"
                                onClick={() => void handleCopyMsg(item.key, item.text)}
                                style={msgActionBtnStyle}
                              >
                                <Copy size={12} /> 复制
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleSaveMsgToNote(item.key, item.text)}
                                style={msgActionBtnStyle}
                              >
                                <FileText size={12} /> 存为 Note
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleCreateTodoFromMsg(item.key, item.text)}
                                style={msgActionBtnStyle}
                              >
                                <ListTodo size={12} /> 建 Todo
                              </button>
                              {actionToast[item.key] && (
                                <span style={{ fontSize: 11.5, color: colors.ok, marginLeft: 4 }}>
                                  {actionToast[item.key]}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}

                  {/* Optimistic user messages */}
                  {pendingUserMsgs.map((p) => (
                    <div key={p.key} style={{ alignSelf: "flex-end", maxWidth: "78%", opacity: 0.9 }}>
                      <div style={userBubbleStyle}>{p.text}</div>
                    </div>
                  ))}

                  {/* Live execution / wakeup / stuck-recovery card */}
                  {selection.kind === "bot" &&
                    activeBot &&
                    (activeBotWorking || pendingUserMsgs.length > 0) &&
                    timeline[timeline.length - 1]?.kind !== "activity" && (() => {
                      const seemsStuck = pendingUserMsgs.length > 0 && !activeBotWorking && elapsedSec >= 12;
                      return (
                        <div
                          style={{
                            alignSelf: "flex-start",
                            width: "100%",
                            maxWidth: 520,
                            padding: "11px 14px",
                            borderRadius: 12,
                            background: colors.bg1,
                            border: `1px solid ${seemsStuck ? colors.warn : colors.border}`,
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 12,
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                            {seemsStuck ? (
                              <span
                                style={{
                                  width: 8,
                                  height: 8,
                                  borderRadius: 99,
                                  background: colors.warn,
                                  flexShrink: 0,
                                }}
                              />
                            ) : (
                              <Loader2 size={14} color={colors.accent} className="offdesk-bot-spin" />
                            )}
                            <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                              <span style={{ fontSize: 13, fontWeight: 500, color: colors.fg0 }}>
                                {seemsStuck
                                  ? `${formatBotHandle(activeBot.handle, activeBot.title)} 暂未收到响应`
                                  : activeBot.status === "starting" || pendingUserMsgs.length > 0 && !activeBotWorking
                                    ? `正在唤醒 ${formatBotHandle(activeBot.handle, activeBot.title)}…`
                                    : `${formatBotHandle(activeBot.handle, activeBot.title)} 正在思考与分析…`}
                              </span>
                              <span style={{ fontSize: 11.5, color: colors.fg3 }}>
                                {seemsStuck
                                  ? `已等待 ${formatElapsed(elapsedSec)}，可能刚经历服务重启，点击右侧重试唤醒`
                                  : `已耗时 ${formatElapsed(elapsedSec)} · 实时流式输出中`}
                              </span>
                            </div>
                          </div>
                          <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                            {seemsStuck ? (
                              <>
                                <button
                                  type="button"
                                  disabled={sending}
                                  onClick={() => void handleRetryPending()}
                                  style={{ ...tinyItemBtnStyle, color: colors.fg0, fontWeight: 500 }}
                                >
                                  <RotateCcw size={11} /> 重试唤醒
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPendingUserMsgs([])}
                                  style={{ ...tinyItemBtnStyle, color: colors.fg3 }}
                                >
                                  取消
                                </button>
                              </>
                            ) : activeBotWorking ? (
                              <button
                                type="button"
                                onClick={() => void handleCancelTurn()}
                                style={{ ...tinyItemBtnStyle, color: colors.fg2 }}
                              >
                                <Square size={10} /> 停止
                              </button>
                            ) : null}
                          </div>
                        </div>
                      );
                    })()}
                </div>
              </div>

              {/* UNIFIED MODERN COMPOSER (Claude/ChatGPT-grade elevated card) */}
              <div style={{ padding: "8px 20px 18px", background: colors.bg0 }}>
                {composerLocked && (
                  <div
                    data-testid="composer-disabled-note"
                    style={{
                      maxWidth: 740,
                      margin: "0 auto 8px",
                      fontSize: 12,
                      color: colors.fg3,
                    }}
                  >
                    还没有经理，暂时不能发送消息。完成上面的设置后即可在这里下达任务。
                  </div>
                )}
                <div
                  style={{
                    maxWidth: 740,
                    width: "100%",
                    margin: "0 auto",
                    position: "relative",
                  }}
                >
                  {showMentionPicker && spaceBotsForMention.length > 0 && (
                    <div
                      style={{
                        position: "absolute",
                        bottom: "calc(100% + 8px)",
                        left: 0,
                        minWidth: 220,
                        maxWidth: 320,
                        background: colors.bg1,
                        border: `1px solid ${colors.border}`,
                        borderRadius: 10,
                        padding: 6,
                        boxShadow: "0 8px 24px rgba(0,0,0,0.18)",
                        display: "flex",
                        flexDirection: "column",
                        gap: 2,
                        zIndex: 25,
                      }}
                    >
                      <div style={{ fontSize: 10.5, fontWeight: 600, color: colors.fg3, padding: "4px 8px" }}>
                        @ 提及 Space 助手
                      </div>
                      {spaceBotsForMention.map((b) => {
                        const handle = formatBotHandle(b.handle, b.title);
                        return (
                          <button
                            key={b.id}
                            type="button"
                            onClick={() => {
                              setComposerText((prev) =>
                                prev && !prev.endsWith(" ") ? `${prev} ${handle} ` : `${prev}${handle} `,
                              );
                              setShowMentionPicker(false);
                              textareaRef.current?.focus();
                            }}
                            style={{
                              width: "100%",
                              border: "none",
                              background: "transparent",
                              color: colors.fg0,
                              borderRadius: 7,
                              padding: "6px 8px",
                              fontSize: 12.5,
                              cursor: "pointer",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              textAlign: "left",
                            }}
                          >
                            <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 500 }}>
                              <span
                                style={{
                                  width: 6,
                                  height: 6,
                                  borderRadius: 99,
                                  background: statusDotColor(b.status),
                                }}
                              />
                              {handle}
                            </span>
                            <span style={{ fontSize: 11, color: colors.fg3 }}>{b.agent_kind}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div
                    style={{
                      background: colors.bg1,
                      border: `1px solid ${composerFocused ? colors.line : colors.border}`,
                      borderRadius: 16,
                      padding: "10px 12px 8px",
                      boxShadow: composerFocused
                        ? "0 4px 20px rgba(0, 0, 0, 0.08)"
                        : "0 2px 10px rgba(0, 0, 0, 0.04)",
                      transition: "border-color 0.15s ease, box-shadow 0.15s ease",
                      display: "flex",
                      flexDirection: "column",
                      gap: 8,
                    }}
                  >
                    {stagedImages.length > 0 && (
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                        {stagedImages.map((img) => (
                          <div
                            key={img.id}
                            style={{
                              position: "relative",
                              width: 60,
                              height: 60,
                              borderRadius: 9,
                              overflow: "hidden",
                              border: `1px solid ${colors.border}`,
                              background: colors.bg0,
                            }}
                          >
                            <img
                              src={img.previewUrl}
                              alt={img.file.name || "Pasted image"}
                              style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                            />
                            <button
                              type="button"
                              onClick={() => removeStagedImage(img.id)}
                              title="Remove image"
                              style={{
                                position: "absolute",
                                top: 2,
                                right: 2,
                                width: 18,
                                height: 18,
                                borderRadius: 99,
                                border: "none",
                                background: "rgba(0,0,0,0.68)",
                                color: "#fff",
                                cursor: "pointer",
                                display: "inline-flex",
                                alignItems: "center",
                                justifyContent: "center",
                                padding: 0,
                              }}
                            >
                              <X size={11} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    <textarea
                      ref={textareaRef}
                      rows={1}
                      data-testid="bots-composer"
                      disabled={composerLocked}
                      value={composerText}
                      onFocus={() => setComposerFocused(true)}
                      onBlur={() => setComposerFocused(false)}
                      onChange={(e) => setComposerText(e.target.value)}
                      onPaste={(e) => {
                        const imgs = extractClipboardImageFiles(e.clipboardData);
                        if (imgs.length > 0) {
                          e.preventDefault();
                          stageComposerImages(imgs);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                          e.preventDefault();
                          void handleSend();
                        }
                      }}
                      placeholder={
                        BOTS_LEGACY_FEATURES_ENABLED && selection.kind === "channel"
                          ? `给 ${selection.channel} 发消息、拖入或 ⌘V 粘贴截图…`
                          : activeBot
                            ? `给 ${formatBotHandle(activeBot.handle, activeBot.title)} 下达任务，拖入或 ⌘V 粘贴截图…`
                            : "启用 Space 经理后即可发送消息"
                      }
                      style={{
                        width: "100%",
                        resize: "none",
                        background: "transparent",
                        color: colors.fg0,
                        border: "none",
                        outline: "none",
                        padding: "2px 4px",
                        fontSize: 14,
                        lineHeight: 1.55,
                        minHeight: 40,
                        maxHeight: 180,
                        boxSizing: "border-box",
                        fontFamily: PROSE_FONT,
                      }}
                    />

                    {/* Composer bottom toolbar */}
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        paddingTop: 2,
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept="image/*"
                          multiple
                          style={{ display: "none" }}
                          onChange={(e) => {
                            const files = Array.from(e.target.files ?? []).filter((f) =>
                              f.type.startsWith("image/"),
                            );
                            stageComposerImages(files);
                            e.target.value = "";
                          }}
                        />
                        <button
                          type="button"
                          disabled={composerLocked}
                          onClick={() => fileInputRef.current?.click()}
                          title="上传图片（或直接 ⌘V 粘贴 / 拖拽）"
                          style={composerToolBtnStyle}
                        >
                          <ImagePlus size={15} />
                        </button>
                        {spaceBotsForMention.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setShowMentionPicker((v) => !v)}
                            title="@ 提及 Space 助手"
                            style={{
                              ...composerToolBtnStyle,
                              background: showMentionPicker ? colors.bg2 : "transparent",
                              color: showMentionPicker ? colors.fg0 : colors.fg2,
                            }}
                          >
                            <AtSign size={15} />
                          </button>
                        )}
                        {!isCompact && (
                          <span style={{ fontSize: 11, color: colors.fg3, marginLeft: 4 }}>
                            Enter 发送 · Shift+Enter 换行 · ⌘V 贴图
                          </span>
                        )}
                      </div>

                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        {selection.kind === "bot" && activeBot && !isCompact && (
                          <span style={{ fontSize: 11, color: colors.fg3 }}>
                            {ENGINE_LABELS[activeBot.agent_kind] ?? activeBot.agent_kind}
                          </span>
                        )}
                        {selection.kind === "bot" &&
                        activeBotWorking &&
                        !composerText.trim() &&
                        stagedImages.length === 0 ? (
                          <button
                            type="button"
                            onClick={() => void handleCancelTurn()}
                            title="停止当前执行"
                            style={{
                              width: 32,
                              height: 32,
                              borderRadius: 10,
                              border: "none",
                              background: colors.fg0,
                              color: colors.bg0,
                              cursor: "pointer",
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              flexShrink: 0,
                            }}
                          >
                            <Square size={12} fill="currentColor" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={
                              composerLocked ||
                              sending ||
                              (!composerText.trim() && stagedImages.length === 0)
                            }
                            data-testid="bots-send"
                            onClick={() => void handleSend()}
                            title="发送 (Enter)"
                            style={{
                              width: 32,
                              height: 32,
                              borderRadius: 10,
                              border: "none",
                              background:
                                composerText.trim() || stagedImages.length > 0
                                  ? colors.accent
                                  : colors.bg2,
                              color:
                                composerText.trim() || stagedImages.length > 0
                                  ? colors.bg0
                                  : colors.fg3,
                              cursor:
                                composerLocked ||
                                sending ||
                                (!composerText.trim() && stagedImages.length === 0)
                                  ? "not-allowed"
                                  : "pointer",
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              flexShrink: 0,
                            }}
                          >
                            {sending ? (
                              <Loader2 size={15} className="offdesk-bot-spin" />
                            ) : (
                              <ArrowUp size={16} />
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}
        </main>
      )}

      {/* COLLAPSIBLE RIGHT INSPECTOR */}
      {inspectorOpen && selection.kind !== "vault" && (!isCompact || !sidebarOpenMobile) && (
        <aside
          style={{
            width: isCompact ? "100%" : 320,
            flexShrink: 0,
            borderLeft: `1px solid ${colors.border}`,
            background: colors.bg1,
            display: "flex",
            flexDirection: "column",
            minHeight: 0,
          }}
        >
          {selection.kind === "bot" && activeBot ? (
            <>
              <div
                style={{
                  height: 48,
                  padding: "0 12px",
                  borderBottom: `1px solid ${colors.border}`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <div style={{ display: "flex", gap: 4 }}>
                  {(
                    [
                      { id: "items", label: "工单" },
                      { id: "soul", label: "SOUL.md" },
                      { id: "memory", label: "MEMORY.md" },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setInspectorTab(t.id)}
                      style={inspectorTab === t.id ? activeTabBtnStyle : ghostBtnStyle}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                <button type="button" onClick={() => setInspectorOpen(false)} style={iconBtnStyle}>
                  <X size={14} />
                </button>
              </div>

              {inspectorTab === "items" && (
                <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0 }}>
                  <div style={{ padding: 12, borderBottom: `1px solid ${colors.border}`, display: "flex", gap: 6 }}>
                    <input
                      placeholder="添加工单…"
                      value={newItemTitle}
                      onChange={(e) => setNewItemTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void handleCreateWorkItem(activeBot.id);
                        }
                      }}
                      style={{ ...inputStyle, flex: 1, padding: "6px 9px", fontSize: 12.5 }}
                    />
                    <button
                      type="button"
                      disabled={creatingItem || !newItemTitle.trim()}
                      onClick={() => void handleCreateWorkItem(activeBot.id)}
                      style={{ ...ghostBtnStyle, padding: "6px 9px" }}
                    >
                      <Plus size={13} />
                    </button>
                  </div>
                  <div style={{ flex: 1, overflowY: "auto", padding: 12, display: "flex", flexDirection: "column", gap: 8 }}>
                    {activeBotItems.length === 0 ? (
                      <div style={{ fontSize: 12.5, color: colors.fg3, padding: 6 }}>
                        还没有工单。
                      </div>
                    ) : (
                      activeBotItems.map((item) => {
                        const tone = itemStatusTone(item.status);
                        return (
                          <div
                            key={item.id}
                            style={{
                              padding: "10px 11px",
                              borderRadius: 9,
                              border: `1px solid ${colors.border}`,
                              background: colors.bg0,
                              display: "flex",
                              flexDirection: "column",
                              gap: 6,
                            }}
                          >
                            <div style={{ display: "flex", justifyContent: "space-between", gap: 6, alignItems: "flex-start" }}>
                              <span style={{ fontSize: 13, fontWeight: 500, lineHeight: 1.4 }}>{item.title}</span>
                              <span
                                style={{
                                  fontSize: 10.5,
                                  fontWeight: 600,
                                  padding: "1px 6px",
                                  borderRadius: 999,
                                  background: tone.bg,
                                  color: tone.fg,
                                  flexShrink: 0,
                                }}
                              >
                                {tone.label}
                              </span>
                            </div>
                            {item.body && (
                              <div style={{ fontSize: 12, color: colors.fg2, whiteSpace: "pre-wrap" }}>{item.body}</div>
                            )}
                            <div style={{ display: "flex", gap: 5, marginTop: 2 }}>
                              {item.status !== "working" && item.status !== "done" && (
                                <button
                                  type="button"
                                  onClick={() => void handleUpdateItemStatus(item, "working")}
                                  style={tinyItemBtnStyle}
                                >
                                  Start
                                </button>
                              )}
                              {item.status !== "done" && (
                                <button
                                  type="button"
                                  onClick={() => void handleUpdateItemStatus(item, "done")}
                                  style={{ ...tinyItemBtnStyle, color: colors.ok }}
                                >
                                  <CheckCircle2 size={11} /> Done
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void handleDeleteItem(item.id)}
                                style={{ ...tinyItemBtnStyle, color: colors.fg3, marginLeft: "auto" }}
                              >
                                <Trash2 size={11} />
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              {inspectorTab === "soul" && (
                <div style={{ flex: 1, display: "flex", flexDirection: "column", padding: 12, gap: 10 }}>
                  <div style={{ fontSize: 12, color: colors.fg3 }}>
                    Persistent role &amp; operating rules for this Bot.
                  </div>
                  <textarea
                    value={soulText}
                    onChange={(e) => {
                      setSoulText(e.target.value);
                      setSoulDirty(true);
                    }}
                    style={docEditorStyle}
                  />
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ fontSize: 11.5, color: colors.ok }}>
                      {docSavedNotice && <><Check size={12} /> {docSavedNotice}</>}
                    </span>
                    <button
                      type="button"
                      disabled={savingDoc || !soulDirty}
                      onClick={() => void handleSaveSoul()}
                      style={primaryBtnStyle}
                    >
                      <Save size={13} /> Save
                    </button>
                  </div>
                </div>
              )}

              {inspectorTab === "memory" && (
                <div style={{ flex: 1, display: "flex", flexDirection: "column", padding: 12, gap: 10 }}>
                  <div style={{ fontSize: 12, color: colors.fg3 }}>
                    Long-term memory carried across sessions.
                  </div>
                  <textarea
                    value={memoryText}
                    onChange={(e) => {
                      setMemoryText(e.target.value);
                      setMemoryDirty(true);
                    }}
                    style={docEditorStyle}
                  />
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ fontSize: 11.5, color: colors.ok }}>
                      {docSavedNotice && <><Check size={12} /> {docSavedNotice}</>}
                    </span>
                    <button
                      type="button"
                      disabled={savingDoc || !memoryDirty}
                      onClick={() => void handleSaveMemory()}
                      style={primaryBtnStyle}
                    >
                      <Save size={13} /> Save
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0 }}>
              <div
                style={{
                  height: 48,
                  padding: "0 14px",
                  borderBottom: `1px solid ${colors.border}`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <span style={{ fontWeight: 600, fontSize: 13 }}>
                  {activeChannelSpace ? `${activeChannelSpace.name} · Work Items` : "Work Items"}
                </span>
                <div style={{ display: "flex", gap: 4 }}>
                  <button
                    type="button"
                    onClick={() => void Promise.all([refreshWorkspace(), refreshCoordinator()])}
                    style={iconBtnStyle}
                  >
                    <RefreshCw size={12} />
                  </button>
                  <button type="button" onClick={() => setInspectorOpen(false)} style={iconBtnStyle}>
                    <X size={14} />
                  </button>
                </div>
              </div>
              <div style={{ flex: 1, overflowY: "auto", padding: 12, display: "flex", flexDirection: "column", gap: 14 }}>
                {spaceCoord && spaceCoord.directory.length > 0 && (
                  <div>
                    <div style={{ ...sectionHeaderStyle, marginBottom: 6 }}>ASSISTANTS</div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      {spaceCoord.directory.map((entry) => (
                        <button
                          key={entry.session_id}
                          type="button"
                          onClick={() => setSelection({ kind: "bot", sessionId: entry.session_id })}
                          style={{
                            width: "100%",
                            textAlign: "left",
                            padding: "8px 10px",
                            borderRadius: 8,
                            border: `1px solid ${colors.border}`,
                            background: colors.bg0,
                            color: colors.fg0,
                            cursor: "pointer",
                          }}
                        >
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                            <span style={{ fontWeight: 600, fontSize: 12.5 }}>
                              {formatBotHandle(entry.handle, entry.title)}
                            </span>
                            <span style={{ fontSize: 11, color: colors.fg3 }}>
                              {entry.active_items_count} open
                            </span>
                          </div>
                          {entry.soul_excerpt && (
                            <div style={{ fontSize: 11.5, color: colors.fg3, marginTop: 3 }}>
                              {entry.soul_excerpt}
                            </div>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div>
                  <div style={{ ...sectionHeaderStyle, marginBottom: 6 }}>WORK ITEMS ({spaceItems.length})</div>
                  {spaceItems.length === 0 ? (
                    <div style={{ fontSize: 12.5, color: colors.fg3, padding: 6 }}>No work items yet.</div>
                  ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                      {spaceItems.map((item) => {
                        const tone = itemStatusTone(item.status);
                        const owner = bots.find((b) => b.id === item.bot_session_id);
                        return (
                          <div
                            key={item.id}
                            style={{
                              padding: "9px 10px",
                              borderRadius: 8,
                              border: `1px solid ${colors.border}`,
                              background: colors.bg0,
                              display: "flex",
                              flexDirection: "column",
                              gap: 4,
                            }}
                          >
                            <div style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
                              <span style={{ fontSize: 12.5, fontWeight: 500 }}>{item.title}</span>
                              <span
                                style={{
                                  fontSize: 10.5,
                                  fontWeight: 600,
                                  padding: "1px 6px",
                                  borderRadius: 999,
                                  background: tone.bg,
                                  color: tone.fg,
                                  flexShrink: 0,
                                }}
                              >
                                {tone.label}
                              </span>
                            </div>
                            {owner && (
                              <button
                                type="button"
                                onClick={() => setSelection({ kind: "bot", sessionId: owner.id })}
                                style={{
                                  alignSelf: "flex-start",
                                  border: "none",
                                  background: "transparent",
                                  padding: 0,
                                  color: colors.fg2,
                                  fontSize: 11.5,
                                  cursor: "pointer",
                                }}
                              >
                                {formatBotHandle(owner.handle, owner.title)}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </aside>
      )}

      {/* NEW BOT MODAL */}
      {showNewBotModal && activeSpace && (
        <div style={modalBackdropStyle}>
          <div style={modalCardStyle} data-testid="bots-new-bot-modal">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontWeight: 600, fontSize: 15 }}>新建团队成员</span>
              <button type="button" onClick={() => setShowNewBotModal(false)} style={iconBtnStyle}>
                <X size={16} />
              </button>
            </div>

            <label style={labelStyle}>
              名称
              <input
                placeholder="例如 reviewer、ops、analyst"
                value={newBotHandle}
                onChange={(e) => setNewBotHandle(e.target.value)}
                style={inputStyle}
              />
            </label>

            <label style={labelStyle}>
              它负责什么？（保存到 SOUL.md）
              <textarea
                rows={3}
                placeholder="一句话就够，例如：盯客户报价并起草回复。"
                value={newBotRole}
                onChange={(e) => setNewBotRole(e.target.value)}
                style={{ ...inputStyle, resize: "vertical", fontFamily: PROSE_FONT }}
              />
            </label>

            <div style={{ display: "flex", gap: 8 }}>
              <label style={{ ...labelStyle, flex: 1 }}>
                机器
                <select
                  value={newBotMachineId}
                  onChange={(e) => setNewBotMachineId(e.target.value)}
                  style={inputStyle}
                >
                  {machines.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} {machineOnline[m.id] ? "（在线）" : "（离线）"}
                    </option>
                  ))}
                </select>
              </label>
              <label style={{ ...labelStyle, flex: 1 }}>
                引擎
                <select
                  value={newBotEngine}
                  onChange={(e) => setNewBotEngine(e.target.value as BotAgentKind)}
                  style={inputStyle}
                >
                  <option value="claude">Claude Code</option>
                  <option value="codex">Codex CLI</option>
                  <option value="antigravity">Antigravity (agy)</option>
                </select>
              </label>
            </div>

            {activeSpace.default_cwd?.trim() ? (
              <div style={labelStyle}>
                工作目录（来自 Space「{activeSpace.name}」）
                <code style={{ ...inputStyle, fontFamily: "monospace", color: colors.fg1 }}>
                  {activeSpace.default_cwd}
                </code>
              </div>
            ) : (
              <label style={labelStyle}>
                工作目录（将保存为 Space「{activeSpace.name}」的默认目录）
                <input
                  data-testid="bots-new-bot-cwd"
                  placeholder="/home/user/projects/app"
                  value={newBotCwd}
                  onChange={(e) => setNewBotCwd(e.target.value)}
                  style={inputStyle}
                />
              </label>
            )}

            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, color: colors.fg2 }}>
              <input
                type="checkbox"
                checked={newBotAutoRun}
                onChange={(e) => setNewBotAutoRun(e.target.checked)}
              />
              自动执行工具，不弹出审批提示
            </label>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
              <button type="button" onClick={() => setShowNewBotModal(false)} style={ghostBtnStyle}>
                取消
              </button>
              <button
                type="button"
                disabled={
                  creatingBot ||
                  !newBotMachineId ||
                  (!activeSpace.default_cwd?.trim() && !newBotCwd.trim())
                }
                onClick={() => void handleCreateBot()}
                style={primaryBtnStyle}
              >
                {creatingBot ? "创建中…" : "创建"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* NEW ROOM MODAL */}
      {BOTS_LEGACY_FEATURES_ENABLED && showNewRoomModal && (
        <div style={modalBackdropStyle}>
          <div style={{ ...modalCardStyle, maxWidth: 360 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontWeight: 600, fontSize: 15 }}>New Room</span>
              <button type="button" onClick={() => setShowNewRoomModal(false)} style={iconBtnStyle}>
                <X size={16} />
              </button>
            </div>
            <label style={labelStyle}>
              Room Name
              <input
                placeholder="e.g. release, ops"
                value={newRoomName}
                onChange={(e) => setNewRoomName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && newRoomName.trim()) {
                    const ch = `#${channelSlug(newRoomName)}`;
                    if (!channels.includes(ch)) setChannels((prev) => [...prev, ch]);
                    setSelection({ kind: "channel", channel: ch });
                    setNewRoomName("");
                    setShowNewRoomModal(false);
                  }
                }}
                style={inputStyle}
              />
            </label>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button type="button" onClick={() => setShowNewRoomModal(false)} style={ghostBtnStyle}>
                Cancel
              </button>
              <button
                type="button"
                disabled={!newRoomName.trim()}
                onClick={() => {
                  const ch = `#${channelSlug(newRoomName)}`;
                  if (!channels.includes(ch)) setChannels((prev) => [...prev, ch]);
                  setSelection({ kind: "channel", channel: ch });
                  setNewRoomName("");
                  setShowNewRoomModal(false);
                }}
                style={primaryBtnStyle}
              >
                Create
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function EmptyStarter({
  title,
  subtitle,
  onPick,
}: {
  title: string;
  subtitle: string;
  onPick: (prompt: string) => void;
}) {
  return (
    <div
      style={{
        margin: "48px auto 20px",
        maxWidth: 560,
        width: "100%",
        textAlign: "center",
        padding: "0 12px",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 10,
      }}
    >
      <div
        style={{
          width: 40,
          height: 40,
          borderRadius: 12,
          background: colors.bg1,
          border: `1px solid ${colors.border}`,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          marginBottom: 4,
        }}
      >
        <Sparkles size={18} color={colors.accent} />
      </div>
      <div style={{ fontWeight: 600, fontSize: 19, color: colors.fg0 }}>{title}</div>
      <div style={{ fontSize: 13.5, color: colors.fg2, lineHeight: 1.6, maxWidth: 460 }}>{subtitle}</div>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
          gap: 8,
          width: "100%",
          marginTop: 14,
        }}
      >
        {STARTER_PROMPTS.map((p) => (
          <button
            key={p}
            type="button"
            className="offdesk-starter-card"
            onClick={() => onPick(p)}
            style={{
              border: `1px solid ${colors.border}`,
              background: colors.bg1,
              color: colors.fg1,
              borderRadius: 11,
              padding: "11px 13px",
              fontSize: 12.5,
              lineHeight: 1.45,
              cursor: "pointer",
              textAlign: "left",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              transition: "background 0.15s ease, border-color 0.15s ease",
              fontFamily: PROSE_FONT,
            }}
          >
            <span>{p}</span>
            <ArrowUp size={13} color={colors.fg3} style={{ flexShrink: 0 }} />
          </button>
        ))}
      </div>
    </div>
  );
}

const msgActionBtnStyle: React.CSSProperties = {
  border: "none",
  background: "transparent",
  color: colors.fg3,
  borderRadius: 6,
  padding: "3px 7px",
  fontSize: 11.5,
  cursor: "pointer",
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
  fontFamily: PROSE_FONT,
};

const composerToolBtnStyle: React.CSSProperties = {
  width: 30,
  height: 30,
  borderRadius: 8,
  border: "none",
  background: "transparent",
  color: colors.fg2,
  cursor: "pointer",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  flexShrink: 0,
};

const userBubbleStyle: React.CSSProperties = {
  background: colors.bg2,
  color: colors.fg0,
  borderRadius: 16,
  padding: "10px 15px",
  fontSize: 14,
  lineHeight: 1.55,
  whiteSpace: "pre-wrap",
  wordBreak: "break-word",
};

const assistantProseStyle: React.CSSProperties = {
  fontSize: 14.5,
  lineHeight: 1.7,
  color: colors.fg0,
  fontFamily: PROSE_FONT,
};

const sectionHeaderStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  fontSize: 10.5,
  fontWeight: 600,
  letterSpacing: "0.06em",
  color: colors.fg3,
  padding: "0 6px 6px",
};

const tinyTextBtnStyle: React.CSSProperties = {
  border: "none",
  background: "transparent",
  color: colors.fg2,
  borderRadius: 5,
  padding: "2px 5px",
  fontSize: 11.5,
  cursor: "pointer",
  display: "inline-flex",
  alignItems: "center",
  gap: 3,
  fontFamily: PROSE_FONT,
};

const iconBtnStyle: React.CSSProperties = {
  border: "none",
  background: "transparent",
  color: colors.fg3,
  cursor: "pointer",
  padding: 5,
  borderRadius: 6,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
};

const tinyItemBtnStyle: React.CSSProperties = {
  border: `1px solid ${colors.border}`,
  background: colors.bg1,
  color: colors.fg1,
  borderRadius: 6,
  padding: "3px 7px",
  fontSize: 11,
  cursor: "pointer",
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
};

const docEditorStyle: React.CSSProperties = {
  flex: 1,
  resize: "none",
  background: colors.bg0,
  color: colors.fg0,
  border: `1px solid ${colors.border}`,
  borderRadius: 8,
  padding: 10,
  fontSize: 12.5,
  fontFamily: "monospace",
  lineHeight: 1.55,
};

const inputStyle: React.CSSProperties = {
  width: "100%",
  background: colors.bg0,
  color: colors.fg0,
  border: `1px solid ${colors.border}`,
  borderRadius: 8,
  padding: "8px 10px",
  fontSize: 13,
  boxSizing: "border-box",
  fontFamily: PROSE_FONT,
};

const labelStyle: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 5,
  fontSize: 12,
  color: colors.fg2,
};

const primaryBtnStyle: React.CSSProperties = {
  border: "none",
  background: colors.accent,
  color: colors.bg0,
  borderRadius: 8,
  padding: "7px 14px",
  fontSize: 12.5,
  fontWeight: 600,
  cursor: "pointer",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 6,
  fontFamily: PROSE_FONT,
};

const ghostBtnStyle: React.CSSProperties = {
  border: "none",
  background: "transparent",
  color: colors.fg2,
  borderRadius: 7,
  padding: "5px 9px",
  fontSize: 12.5,
  cursor: "pointer",
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
  fontFamily: PROSE_FONT,
};

const activeTabBtnStyle: React.CSSProperties = {
  border: "none",
  background: colors.bg2,
  color: colors.fg0,
  borderRadius: 7,
  padding: "5px 9px",
  fontSize: 12.5,
  fontWeight: 500,
  cursor: "pointer",
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
  fontFamily: PROSE_FONT,
};

const modalBackdropStyle: React.CSSProperties = {
  position: "fixed",
  inset: 0,
  zIndex: 70,
  background: "rgba(0, 0, 0, 0.55)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 16,
};

const modalCardStyle: React.CSSProperties = {
  width: "100%",
  maxWidth: 440,
  borderRadius: 12,
  border: `1px solid ${colors.border}`,
  background: colors.bg1,
  padding: 20,
  display: "flex",
  flexDirection: "column",
  gap: 12,
};
