import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  BookOpen,
  Brain,
  Check,
  CheckCircle2,
  ClipboardList,
  Crown,
  Hash,
  KeyRound,
  PanelRight,
  Play,
  Plus,
  RefreshCw,
  Save,
  Send,
  Sparkles,
  Square,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import type { MachineInfo, SpaceInfo } from "@offdesk/shared";
import { DraftArtifactPreview } from "./DraftArtifactPreview.web";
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
  createVaultSecret,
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
  type AgentMessageInfo,
  type BotAgentKind,
  type BotEventEntry,
  type VaultCategory,
  type VaultSecretSummary,
} from "@/lib/api";
import { colors, colorAlpha } from "@/lib/colors";
import { isTauri, isTauriMobile } from "@/lib/platform";

interface BotChatWorkspaceProps {
  open: boolean;
  isCompact: boolean;
  machines: MachineInfo[];
  machineOnline: Record<string, boolean>;
  activeMachineId: string | null;
  defaultCwd?: string;
  deviceId: string | null;
  onClose: () => void;
}

type Selection =
  | { kind: "bot"; sessionId: string }
  | { kind: "channel"; channel: string }
  | { kind: "vault" };

type InspectorTab = "items" | "soul" | "memory";

interface DisplayEvent {
  key: string;
  kind: "user" | "assistant" | "thought" | "tool" | "error";
  text: string;
  title?: string;
  status?: string;
}

function coalesceEvents(entries: BotEventEntry[]): DisplayEvent[] {
  const out: DisplayEvent[] = [];
  const toolIndex = new Map<string, number>();
  for (const entry of entries) {
    const ev = entry.event;
    const type = typeof ev.type === "string" ? ev.type : "";
    if (type === "user_message" && typeof ev.text === "string") {
      out.push({ key: `u-${entry.seq}`, kind: "user", text: ev.text });
    } else if (type === "agent_message_chunk" && typeof ev.text === "string") {
      const prev = out[out.length - 1];
      if (prev && prev.kind === "assistant") prev.text += ev.text;
      else out.push({ key: `a-${entry.seq}`, kind: "assistant", text: ev.text });
    } else if (type === "thought_chunk" && typeof ev.text === "string") {
      const prev = out[out.length - 1];
      if (prev && prev.kind === "thought") prev.text += ev.text;
      else out.push({ key: `th-${entry.seq}`, kind: "thought", text: ev.text });
    } else if (type === "tool_call") {
      const id = String(ev.tool_call_id ?? entry.seq);
      toolIndex.set(id, out.length);
      out.push({
        key: `tc-${entry.seq}`,
        kind: "tool",
        title: String(ev.title ?? "Tool"),
        status: String(ev.status ?? "running"),
        text: "",
      });
    } else if (type === "tool_call_update") {
      const idx = toolIndex.get(String(ev.tool_call_id ?? ""));
      if (idx !== undefined && out[idx]) {
        if (typeof ev.status === "string") out[idx].status = ev.status;
        if (typeof ev.content === "string") out[idx].text = ev.content;
      }
    } else if (type === "error" && typeof ev.message === "string") {
      out.push({ key: `e-${entry.seq}`, kind: "error", text: ev.message });
    }
  }
  return out;
}

function statusDotColor(status: string): string {
  switch (status) {
    case "running":
    case "working":
      return colors.accent;
    case "idle":
    case "done":
      return colors.ok;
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
      return { bg: "rgba(245, 158, 11, 0.16)", fg: colors.warn, label: "needs you" };
    case "working":
      return { bg: colorAlpha.accentSoft, fg: colors.accent, label: "working" };
    case "done":
      return { bg: "rgba(34, 197, 94, 0.15)", fg: colors.ok, label: "done" };
    case "failed":
      return { bg: "rgba(239, 68, 68, 0.16)", fg: colors.err, label: "failed" };
    default:
      return { bg: colors.bg0, fg: colors.fg2, label: "open" };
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

const STARTER_PROMPTS = [
  "Inspect this repository and summarize open priorities",
  "Review my latest changes and flag any risks",
  "Create a work item to audit tests and run the suite",
];

export function BotChatWorkspace({
  open,
  isCompact,
  machines,
  machineOnline,
  activeMachineId,
  defaultCwd,
  deviceId,
  onClose,
}: BotChatWorkspaceProps) {
  const [spaces, setSpaces] = useState<SpaceInfo[]>([]);
  const [selectedSpaceId, setSelectedSpaceId] = useState<string>("");
  const [bots, setBots] = useState<CoordinatorBotSessionInfo[]>([]);
  const [channels, setChannels] = useState<string[]>(["#general"]);
  const [allItems, setAllItems] = useState<BotItemInfo[]>([]);
  const [spaceCoord, setSpaceCoord] = useState<SpaceCoordinatorResponse | null>(null);
  const [selection, setSelection] = useState<Selection>({ kind: "channel", channel: "#general" });
  const [inspectorOpen, setInspectorOpen] = useState(!isCompact);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("items");
  const [sidebarOpenMobile, setSidebarOpenMobile] = useState(false);

  // Active conversation data
  const [channelMessages, setChannelMessages] = useState<AgentMessageInfo[]>([]);
  const [botEvents, setBotEvents] = useState<BotEventEntry[]>([]);
  const [activeBotItems, setActiveBotItems] = useState<BotItemInfo[]>([]);
  const [soulText, setSoulText] = useState("");
  const [soulDirty, setSoulDirty] = useState(false);
  const [memoryText, setMemoryText] = useState("");
  const [memoryDirty, setMemoryDirty] = useState(false);
  const [savingDoc, setSavingDoc] = useState(false);
  const [docSavedNotice, setDocSavedNotice] = useState<string | null>(null);

  // Composer & actions
  const [composerText, setComposerText] = useState("");
  const [sending, setSending] = useState(false);
  const [coordBusy, setCoordBusy] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Quick work-item creation
  const [newItemTitle, setNewItemTitle] = useState("");
  const [creatingItem, setCreatingItem] = useState(false);

  // New Bot modal
  const [showNewBotModal, setShowNewBotModal] = useState(false);
  const [newBotMachineId, setNewBotMachineId] = useState<string>(activeMachineId ?? "");
  const [newBotEngine, setNewBotEngine] = useState<BotAgentKind>("antigravity");
  const [coordEngine, setCoordEngine] = useState<BotAgentKind>("antigravity");
  const [newBotHandle, setNewBotHandle] = useState("");
  const [newBotCwd, setNewBotCwd] = useState(defaultCwd ?? "");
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

  const activeSpace = useMemo(
    () => spaces.find((s) => s.id === selectedSpaceId) ?? spaces[0] ?? null,
    [spaces, selectedSpaceId],
  );

  const activeBot = useMemo(
    () =>
      selection.kind === "bot"
        ? bots.find((b) => b.id === selection.sessionId) ?? null
        : null,
    [bots, selection],
  );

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

  // Sync defaults for New Bot modal
  useEffect(() => {
    if (!newBotMachineId && onlineMachine) setNewBotMachineId(onlineMachine.id);
  }, [newBotMachineId, onlineMachine]);

  useEffect(() => {
    if (!newBotCwd && defaultCwd) setNewBotCwd(defaultCwd);
  }, [newBotCwd, defaultCwd]);

  // Close on Escape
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

  const refreshWorkspace = useCallback(async () => {
    try {
      const [sessionsRes, spacesRes, channelsRes, itemsRes] = await Promise.all([
        listBotSessions().catch(() => [] as CoordinatorBotSessionInfo[]),
        listSpaces().catch(() => [] as SpaceInfo[]),
        listChatChannels().catch(() => [] as string[]),
        listAllBotItems().catch(() => [] as BotItemInfo[]),
      ]);
      setBots(sessionsRes as CoordinatorBotSessionInfo[]);
      setSpaces(spacesRes);
      setAllItems(itemsRes);
      setSelectedSpaceId((prev) => prev || spacesRes[0]?.id || "");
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
    const id = setInterval(() => void refreshWorkspace(), 5000);
    return () => clearInterval(id);
  }, [open, refreshWorkspace]);

  // Load Space Coordinator for activeSpace
  const refreshCoordinator = useCallback(async () => {
    if (!activeSpace) {
      setSpaceCoord(null);
      return;
    }
    try {
      const res = await getSpaceCoordinator(activeSpace.id);
      setSpaceCoord(res);
    } catch {
      setSpaceCoord(null);
    }
  }, [activeSpace]);

  useEffect(() => {
    if (!open) return;
    void refreshCoordinator();
  }, [open, refreshCoordinator]);

  // Poll active conversation (channel messages or bot events)
  const refreshActiveStream = useCallback(async () => {
    if (!open) return;
    try {
      if (selection.kind === "channel") {
        const msgs = await listChannelMessages(selection.channel, 100);
        setChannelMessages(msgs);
      } else if (selection.kind === "bot" && activeBot) {
        const [evPage, items] = await Promise.all([
          getBotSessionEvents(activeBot.machine_id, activeBot.id),
          listBotItems(activeBot.id).catch(() => [] as BotItemInfo[]),
        ]);
        setBotEvents(evPage.events);
        setActiveBotItems(sortBotItems(items));
      } else if (selection.kind === "vault") {
        const secrets = await listVaultSecrets();
        setVaultSecrets(secrets);
      }
    } catch {
      // ignore transient poll failures
    }
  }, [open, selection, activeBot]);

  useEffect(() => {
    if (!open) return;
    void refreshActiveStream();
    const id = setInterval(() => void refreshActiveStream(), 2500);
    return () => clearInterval(id);
  }, [open, refreshActiveStream]);

  // Load SOUL.md & MEMORY.md when switching activeBot
  useEffect(() => {
    if (!open || !activeBot) {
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
      getBotSoul(activeBot.id).catch(() => ({ content: "" })),
      getBotMemory(activeBot.id).catch(() => ({ content: "" })),
    ]).then(([s, m]) => {
      if (cancelled) return;
      setSoulText(s.content ?? "");
      setMemoryText(m.content ?? "");
    });
    return () => {
      cancelled = true;
    };
  }, [open, activeBot?.id]);

  // Auto-scroll conversation on new messages
  const displayEvents = useMemo(() => coalesceEvents(botEvents), [botEvents]);
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [channelMessages.length, displayEvents.length, selection]);

  if (!open) return null;

  const handleProvisionCoordinator = async () => {
    if (!activeSpace || !onlineMachine) return;
    setCoordBusy(true);
    setErrorBanner(null);
    try {
      if (deviceId) {
        await requestControl(onlineMachine.id, deviceId).catch(() => {});
      }
      const res = await provisionSpaceCoordinator(activeSpace.id, {
        machine_id: onlineMachine.id,
        agent_kind: coordEngine,
        cwd: defaultCwd || onlineMachine.home_dir || ".",
        title: "Offdesk Bot",
        handle: "offdesk-bot",
        device_id: deviceId ?? undefined,
      });
      setSpaceCoord(res);
      await refreshWorkspace();
      if (res.coordinator) {
        setSelection({ kind: "bot", sessionId: res.coordinator.id });
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to enable Offdesk Bot");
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
      setErrorBanner(err instanceof Error ? err.message : "Failed to update Space Coordinator");
    } finally {
      setCoordBusy(false);
    }
  };

  const handleCreateBot = async () => {
    if (!newBotMachineId) return;
    const handleClean = formatBotHandle(newBotHandle || newBotEngine).replace(/^@/, "");
    setCreatingBot(true);
    setErrorBanner(null);
    try {
      if (deviceId) {
        await requestControl(newBotMachineId, deviceId).catch(() => {});
      }
      const created = await createBotSession(newBotMachineId, {
        agent_kind: newBotEngine,
        cwd: newBotCwd.trim() || defaultCwd || ".",
        title: handleClean,
        auto_run: newBotAutoRun,
        device_id: deviceId ?? undefined,
      });
      await patchBotProfile(created.id, {
        handle: handleClean,
        space_id: activeSpace?.id ?? null,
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
      setErrorBanner(err instanceof Error ? err.message : "Failed to create Bot");
    } finally {
      setCreatingBot(false);
    }
  };

  const handleSend = async () => {
    const text = composerText.trim();
    if (!text || sending) return;
    setSending(true);
    setErrorBanner(null);
    try {
      if (selection.kind === "channel") {
        await sendChannelMessage(selection.channel, { body: text });
        setComposerText("");
        await refreshActiveStream();
      } else if (selection.kind === "bot" && activeBot) {
        await promptBotSession(activeBot.machine_id, activeBot.id, {
          text,
          device_id: deviceId ?? undefined,
        });
        setComposerText("");
        await refreshActiveStream();
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to send message");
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
      setErrorBanner(err instanceof Error ? err.message : "Failed to create work item");
    } finally {
      setCreatingItem(false);
    }
  };

  const handleUpdateItemStatus = async (item: BotItemInfo, status: BotItemStatus) => {
    try {
      await updateBotItem(item.id, { status });
      await Promise.all([refreshWorkspace(), refreshActiveStream()]);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to update item");
    }
  };

  const handleDeleteItem = async (itemId: string) => {
    try {
      await deleteBotItem(itemId);
      await Promise.all([refreshWorkspace(), refreshActiveStream()]);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to delete item");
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
      setErrorBanner(err instanceof Error ? err.message : "Failed to save SOUL.md");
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
      setErrorBanner(err instanceof Error ? err.message : "Failed to save MEMORY.md");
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
      setErrorBanner(err instanceof Error ? err.message : "Failed to save secret");
    }
  };

  const activeChannelSpace =
    selection.kind === "channel" ? findSpaceForChannel(spaces, selection.channel) : activeSpace;

  const coordinator = spaceCoord?.coordinator ?? bots.find((b) => b.is_coordinator) ?? null;
  const specialistBots = bots.filter((b) => !coordinator || b.id !== coordinator.id);
  const spaceItems = sortBotItems(
    allItems.filter((i) => !activeSpace || !i.space_id || i.space_id === activeSpace.id),
  );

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
        display: "flex",
        flexDirection: "row",
        overflow: "hidden",
      }}
    >
      {/* LEFT RAIL: Space + Coordinator + Team Bots + Rooms */}
      {(!isCompact || sidebarOpenMobile) && (
        <aside
          style={{
            width: isCompact ? "100%" : 256,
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
              <Bot size={16} color={colors.accent} />
              <span style={{ fontWeight: 700, fontSize: 14, letterSpacing: "0.01em" }}>
                Bots Workbench
              </span>
            </div>
            <button
              type="button"
              onClick={onClose}
              title="Close Bots Workbench (Esc)"
              style={{
                border: "none",
                background: "transparent",
                color: colors.fg2,
                cursor: "pointer",
                padding: 4,
                borderRadius: 6,
                display: "inline-flex",
              }}
            >
              <X size={16} />
            </button>
          </div>

          {/* Space Switcher */}
          {spaces.length > 0 && (
            <div
              style={{
                padding: "10px 12px 8px",
                borderBottom: `1px solid ${colors.border}`,
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              <span style={{ fontSize: 11, color: colors.fg3, fontWeight: 600 }}>SPACE</span>
              <select
                value={activeSpace?.id ?? ""}
                onChange={(e) => setSelectedSpaceId(e.target.value)}
                style={{
                  flex: 1,
                  background: colors.bg0,
                  color: colors.fg0,
                  border: `1px solid ${colors.border}`,
                  borderRadius: 6,
                  padding: "4px 8px",
                  fontSize: 12,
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
          <div style={{ flex: 1, overflowY: "auto", padding: "12px 10px", display: "flex", flexDirection: "column", gap: 16 }}>
            {/* Pinned Space Coordinator Card */}
            <div>
              <div style={sectionHeaderStyle}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <Crown size={11} color={colors.accent} /> SPACE COORDINATOR
                </span>
              </div>
              {coordinator ? (
                <button
                  type="button"
                  onClick={() => {
                    setSelection({ kind: "bot", sessionId: coordinator.id });
                    setSidebarOpenMobile(false);
                  }}
                  style={{
                    width: "100%",
                    textAlign: "left",
                    padding: "10px 10px",
                    borderRadius: 9,
                    border: `1px solid ${
                      selection.kind === "bot" && selection.sessionId === coordinator.id
                        ? colors.accent
                        : colors.border
                    }`,
                    background:
                      selection.kind === "bot" && selection.sessionId === coordinator.id
                        ? colorAlpha.accentSoft
                        : colors.bg0,
                    color: colors.fg0,
                    cursor: "pointer",
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                    <span style={{ fontWeight: 600, fontSize: 13, display: "inline-flex", alignItems: "center", gap: 6 }}>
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
                    <span
                      style={{
                        fontSize: 10,
                        fontWeight: 700,
                        padding: "1px 6px",
                        borderRadius: 999,
                        background: colorAlpha.accentSoft,
                        color: colors.accent,
                      }}
                    >
                      Coordinator
                    </span>
                  </div>
                  <div style={{ fontSize: 11, color: colors.fg3 }}>
                    Auto-routes Space requests · {coordinator.agent_kind}
                  </div>
                </button>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <select
                    aria-label="Coordinator engine"
                    value={coordEngine}
                    onChange={(e) => setCoordEngine(e.target.value as BotAgentKind)}
                    style={{
                      width: "100%",
                      background: colors.bg0,
                      color: colors.fg1,
                      border: `1px solid ${colors.border}`,
                      borderRadius: 7,
                      padding: "5px 8px",
                      fontSize: 12,
                    }}
                  >
                    <option value="antigravity">Antigravity (agy)</option>
                    <option value="claude">Claude Code</option>
                    <option value="codex">Codex CLI</option>
                  </select>
                  <button
                    type="button"
                    disabled={coordBusy || !activeSpace || !onlineMachine}
                    onClick={() => void handleProvisionCoordinator()}
                    style={{
                      width: "100%",
                      padding: "9px 10px",
                      borderRadius: 9,
                      border: `1px dashed ${colors.accent}`,
                      background: colorAlpha.accentSoft,
                      color: colors.accent,
                      cursor: coordBusy || !onlineMachine ? "not-allowed" : "pointer",
                      fontSize: 12,
                      fontWeight: 600,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 6,
                    }}
                  >
                    <Sparkles size={13} />
                    {coordBusy ? "Enabling Offdesk Bot…" : "Enable Offdesk Bot"}
                  </button>
                </div>
              )}
            </div>

            {/* Team Bots Roster */}
            <div>
              <div style={sectionHeaderStyle}>
                <span>TEAM BOTS ({specialistBots.length})</span>
                <button
                  type="button"
                  onClick={() => setShowNewBotModal(true)}
                  style={tinyActionBtnStyle}
                  title="Create a new persistent Bot"
                >
                  <Plus size={12} /> New
                </button>
              </div>
              {specialistBots.length === 0 ? (
                <div style={{ fontSize: 12, color: colors.fg3, padding: "6px 8px" }}>
                  No specialist bots yet. Click <strong>+ New</strong> to create one.
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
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
                          padding: "8px 9px",
                          borderRadius: 7,
                          border: "none",
                          background: selected ? colorAlpha.accentSoft : "transparent",
                          color: selected ? colors.fg0 : colors.fg1,
                          cursor: "pointer",
                          textAlign: "left",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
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
                              fontWeight: selected ? 600 : 500,
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {formatBotHandle(bot.handle, bot.title)}
                          </span>
                        </div>
                        <div style={{ display: "inline-flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                          {counts && counts.needsYou > 0 && (
                            <span
                              style={{
                                fontSize: 10,
                                fontWeight: 700,
                                padding: "1px 5px",
                                borderRadius: 999,
                                background: "rgba(245, 158, 11, 0.2)",
                                color: colors.warn,
                              }}
                            >
                              {counts.needsYou}
                            </span>
                          )}
                          {counts && counts.open > 0 && counts.needsYou === 0 && (
                            <span
                              style={{
                                fontSize: 10,
                                padding: "1px 5px",
                                borderRadius: 999,
                                background: colors.bg0,
                                color: colors.fg2,
                              }}
                            >
                              {counts.open}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Space Rooms / Channels */}
            <div>
              <div style={sectionHeaderStyle}>
                <span>ROOMS</span>
                <button
                  type="button"
                  onClick={() => setShowNewRoomModal(true)}
                  style={tinyActionBtnStyle}
                  title="New multi-bot room"
                >
                  <Plus size={12} /> Room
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
                        padding: "7px 9px",
                        borderRadius: 7,
                        border: "none",
                        background: selected ? colorAlpha.accentSoft : "transparent",
                        color: selected ? colors.fg0 : colors.fg2,
                        fontSize: 13,
                        fontWeight: selected ? 600 : 400,
                        cursor: "pointer",
                        textAlign: "left",
                      }}
                    >
                      <Hash size={13} color={selected ? colors.accent : colors.fg3} />
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {ch.replace(/^#/, "")}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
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
                padding: "7px 9px",
                borderRadius: 7,
                border: "none",
                background: selection.kind === "vault" ? colorAlpha.accentSoft : "transparent",
                color: selection.kind === "vault" ? colors.fg0 : colors.fg2,
                fontSize: 12.5,
                cursor: "pointer",
                textAlign: "left",
              }}
            >
              <KeyRound size={13} color={selection.kind === "vault" ? colors.accent : colors.fg3} />
              <span>Secrets Vault</span>
            </button>
          </div>
        </aside>
      )}

      {/* CENTER PANE: Live Stream & Composer */}
      {(!isCompact || !sidebarOpenMobile) && (
        <main style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", background: colors.bg0 }}>
          {/* Center Header */}
          <header
            style={{
              height: 48,
              flexShrink: 0,
              padding: "0 16px",
              borderBottom: `1px solid ${colors.border}`,
              background: colors.bg1,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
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
                <>
                  <span
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 99,
                      background: statusDotColor(activeBot.status),
                      flexShrink: 0,
                    }}
                  />
                  <span style={{ fontWeight: 700, fontSize: 14 }}>
                    {formatBotHandle(activeBot.handle, activeBot.title)}
                  </span>
                  <span style={pillStyle}>
                    {activeBot.agent_kind} · {activeBot.status}
                  </span>
                  <span
                    style={{
                      fontSize: 11.5,
                      color: colors.fg3,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {activeBot.cwd}
                  </span>
                </>
              )}
              {selection.kind === "channel" && (
                <>
                  <Hash size={15} color={colors.accent} />
                  <span style={{ fontWeight: 700, fontSize: 14 }}>
                    {selection.channel.replace(/^#/, "")}
                  </span>
                  <span style={{ fontSize: 12, color: colors.fg3 }}>
                    {coordinator
                      ? `Auto-routes to ${formatBotHandle(coordinator.handle, coordinator.title)} · @mention any bot`
                      : "Multi-Bot Room · @mention any bot"}
                  </span>
                </>
              )}
              {selection.kind === "vault" && (
                <>
                  <KeyRound size={15} color={colors.accent} />
                  <span style={{ fontWeight: 700, fontSize: 14 }}>Secrets &amp; API Keys Vault</span>
                </>
              )}
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
              {selection.kind === "bot" && activeBot && (
                <>
                  {activeSpace && (
                    <button
                      type="button"
                      disabled={coordBusy}
                      onClick={() => void handleToggleBotCoordinator(activeBot)}
                      style={ghostBtnStyle}
                      title={
                        activeBot.is_coordinator
                          ? "Unset as Space Coordinator"
                          : "Promote to Space Coordinator"
                      }
                    >
                      <Crown size={12} color={activeBot.is_coordinator ? colors.accent : colors.fg2} />
                      {activeBot.is_coordinator ? "Coordinator" : "Make Coordinator"}
                    </button>
                  )}
                  {(activeBot.status === "working" || activeBot.status === "starting") && (
                    <button
                      type="button"
                      onClick={() =>
                        void cancelBotSession(activeBot.machine_id, activeBot.id).then(refreshWorkspace)
                      }
                      style={ghostBtnStyle}
                    >
                      <Square size={11} /> Stop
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
                      <Play size={11} /> Resume
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (!window.confirm(`Delete bot ${formatBotHandle(activeBot.handle, activeBot.title)}?`)) {
                        return;
                      }
                      void deleteBotSession(activeBot.machine_id, activeBot.id).then(async () => {
                        setSelection({ kind: "channel", channel: "#general" });
                        await refreshWorkspace();
                        await refreshCoordinator();
                      });
                    }}
                    style={{ ...ghostBtnStyle, color: colors.err }}
                    title="Delete Bot"
                  >
                    <Trash2 size={12} />
                  </button>
                </>
              )}
              {selection.kind !== "vault" && (
                <button
                  type="button"
                  onClick={() => setInspectorOpen((v) => !v)}
                  style={{
                    ...ghostBtnStyle,
                    borderColor: inspectorOpen ? colors.accent : colors.border,
                    color: inspectorOpen ? colors.accent : colors.fg2,
                  }}
                  title="Toggle Work Items & Soul/Memory panel"
                >
                  <PanelRight size={13} />
                </button>
              )}
            </div>
          </header>

          {errorBanner && (
            <div
              style={{
                padding: "8px 16px",
                background: "rgba(239, 68, 68, 0.12)",
                color: colors.err,
                fontSize: 12.5,
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                borderBottom: `1px solid ${colors.border}`,
              }}
            >
              <span>{errorBanner}</span>
              <button
                type="button"
                onClick={() => setErrorBanner(null)}
                style={{ border: "none", background: "transparent", color: colors.err, cursor: "pointer" }}
              >
                <X size={13} />
              </button>
            </div>
          )}

          {/* VAULT VIEW */}
          {selection.kind === "vault" ? (
            <div style={{ flex: 1, overflowY: "auto", padding: 20, maxWidth: 720, width: "100%", margin: "0 auto" }}>
              <div
                style={{
                  background: colors.bg1,
                  border: `1px solid ${colors.border}`,
                  borderRadius: 10,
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
                      borderRadius: 8,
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
              {/* CONVERSATION STREAM */}
              <div
                ref={scrollRef}
                style={{
                  flex: 1,
                  overflowY: "auto",
                  padding: "18px 20px",
                  display: "flex",
                  flexDirection: "column",
                  gap: 12,
                }}
              >
                {selection.kind === "channel" && channelMessages.length === 0 && (
                  <EmptyStarter
                    title={`Welcome to ${selection.channel}`}
                    subtitle={
                      coordinator
                        ? `Say what you need — ${formatBotHandle(coordinator.handle, coordinator.title)} will route it to the right specialist Bot, or @mention any Bot directly.`
                        : "Enable Offdesk Bot on the left for automatic routing, or @mention any specialist Bot."
                    }
                    onPick={(p) => setComposerText(p)}
                  />
                )}

                {selection.kind === "channel" &&
                  channelMessages.map((msg) => {
                    const isHuman = !msg.from_terminal_id;
                    return (
                      <div
                        key={msg.id}
                        style={{
                          alignSelf: isHuman ? "flex-end" : "flex-start",
                          maxWidth: "82%",
                          background: isHuman ? colorAlpha.accentSoft : colors.bg1,
                          border: `1px solid ${isHuman ? colors.accent : colors.border}`,
                          borderRadius: 11,
                          padding: "10px 13px",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 10,
                            marginBottom: 4,
                            fontSize: 11,
                            color: colors.fg3,
                          }}
                        >
                          <span style={{ fontWeight: 600, color: isHuman ? colors.accent : colors.fg1 }}>
                            {msg.from_label || (isHuman ? "You" : "Bot")}
                          </span>
                          <span>{formatAge(msg.created_at)}</span>
                        </div>
                        <div style={{ fontSize: 13.5, lineHeight: 1.55, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                          <DraftArtifactPreview content={msg.body} compact />
                        </div>
                      </div>
                    );
                  })}

                {selection.kind === "bot" && activeBot && displayEvents.length === 0 && (
                  <EmptyStarter
                    title={`Chat with ${formatBotHandle(activeBot.handle, activeBot.title)}`}
                    subtitle="Direct messages stay in this Bot's persistent context. Edit its SOUL.md, MEMORY.md, and Work Items in the right panel."
                    onPick={(p) => setComposerText(p)}
                  />
                )}

                {selection.kind === "bot" &&
                  displayEvents.map((ev) => {
                    if (ev.kind === "thought") {
                      return (
                        <details
                          key={ev.key}
                          style={{
                            fontSize: 12,
                            color: colors.fg3,
                            background: colors.bg1,
                            border: `1px solid ${colors.border}`,
                            borderRadius: 8,
                            padding: "6px 10px",
                          }}
                        >
                          <summary style={{ cursor: "pointer", fontWeight: 500 }}>Thinking</summary>
                          <div style={{ marginTop: 6, whiteSpace: "pre-wrap" }}>{ev.text}</div>
                        </details>
                      );
                    }
                    if (ev.kind === "tool") {
                      return (
                        <div
                          key={ev.key}
                          style={{
                            fontSize: 12,
                            color: colors.fg2,
                            background: colors.bg1,
                            border: `1px solid ${colors.border}`,
                            borderRadius: 8,
                            padding: "7px 10px",
                            display: "flex",
                            alignItems: "center",
                            gap: 8,
                          }}
                        >
                          <Wrench size={12} color={colors.accent} />
                          <span style={{ fontWeight: 600 }}>{ev.title}</span>
                          {ev.status && <span style={pillStyle}>{ev.status}</span>}
                        </div>
                      );
                    }
                    const isUser = ev.kind === "user";
                    return (
                      <div
                        key={ev.key}
                        style={{
                          alignSelf: isUser ? "flex-end" : "flex-start",
                          maxWidth: "85%",
                          background:
                            ev.kind === "error"
                              ? "rgba(239, 68, 68, 0.14)"
                              : isUser
                                ? colorAlpha.accentSoft
                                : colors.bg1,
                          border: `1px solid ${
                            ev.kind === "error"
                              ? colors.err
                              : isUser
                                ? colors.accent
                                : colors.border
                          }`,
                          borderRadius: 11,
                          padding: "10px 13px",
                          fontSize: 13.5,
                          lineHeight: 1.55,
                          whiteSpace: "pre-wrap",
                          wordBreak: "break-word",
                        }}
                      >
                        {ev.text}
                      </div>
                    );
                  })}
              </div>

              {/* COMPOSER */}
              <div
                style={{
                  padding: "12px 16px",
                  borderTop: `1px solid ${colors.border}`,
                  background: colors.bg1,
                  display: "flex",
                  gap: 8,
                  alignItems: "flex-end",
                }}
              >
                <textarea
                  rows={2}
                  value={composerText}
                  onChange={(e) => setComposerText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void handleSend();
                    }
                  }}
                  placeholder={
                    selection.kind === "channel"
                      ? coordinator
                        ? `Ask ${selection.channel} (auto-routes to ${formatBotHandle(coordinator.handle, coordinator.title)} or @mention a bot)…`
                        : `Message ${selection.channel} (@mention a bot, Enter to send)…`
                      : activeBot
                        ? `Message ${formatBotHandle(activeBot.handle, activeBot.title)} (Enter to send, Shift+Enter for newline)…`
                        : "Select a Bot or Room…"
                  }
                  style={{
                    flex: 1,
                    resize: "none",
                    background: colors.bg0,
                    color: colors.fg0,
                    border: `1px solid ${colors.border}`,
                    borderRadius: 10,
                    padding: "9px 12px",
                    fontSize: 13.5,
                    fontFamily: "inherit",
                  }}
                />
                <button
                  type="button"
                  disabled={sending || !composerText.trim()}
                  onClick={() => void handleSend()}
                  style={{ ...primaryBtnStyle, height: 42, padding: "0 16px" }}
                >
                  <Send size={14} /> Send
                </button>
              </div>
            </>
          )}
        </main>
      )}

      {/* RIGHT INSPECTOR PANE: Work Items + SOUL.md + MEMORY.md (always visible on desktop) */}
      {inspectorOpen && selection.kind !== "vault" && (!isCompact || !sidebarOpenMobile) && (
        <aside
          style={{
            width: isCompact ? "100%" : 336,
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
              {/* Inspector Tabs */}
              <div
                style={{
                  height: 48,
                  padding: "0 12px",
                  borderBottom: `1px solid ${colors.border}`,
                  display: "flex",
                  alignItems: "center",
                  gap: 4,
                }}
              >
                {(
                  [
                    { id: "items", label: `Items (${activeBotItems.length})`, icon: ClipboardList },
                    { id: "soul", label: "SOUL.md", icon: BookOpen },
                    { id: "memory", label: "MEMORY.md", icon: Brain },
                  ] as const
                ).map((tab) => {
                  const Icon = tab.icon;
                  const active = inspectorTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setInspectorTab(tab.id)}
                      style={{
                        border: "none",
                        background: active ? colorAlpha.accentSoft : "transparent",
                        color: active ? colors.accent : colors.fg2,
                        borderRadius: 7,
                        padding: "6px 10px",
                        fontSize: 12,
                        fontWeight: active ? 600 : 500,
                        cursor: "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                      }}
                    >
                      <Icon size={12} /> {tab.label}
                    </button>
                  );
                })}
              </div>

              {inspectorTab === "items" && (
                <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0 }}>
                  {/* Quick add item */}
                  <div
                    style={{
                      padding: 12,
                      borderBottom: `1px solid ${colors.border}`,
                      display: "flex",
                      gap: 6,
                    }}
                  >
                    <input
                      placeholder="New work item title…"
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
                      style={{ ...primaryBtnStyle, padding: "6px 10px", fontSize: 12 }}
                    >
                      <Plus size={13} />
                    </button>
                  </div>

                  {/* Items list */}
                  <div style={{ flex: 1, overflowY: "auto", padding: 12, display: "flex", flexDirection: "column", gap: 8 }}>
                    {activeBotItems.length === 0 ? (
                      <div style={{ fontSize: 12.5, color: colors.fg3, padding: 8 }}>
                        No work items for this Bot yet. Add one above or via{" "}
                        <code>offdesk bot items add</code>.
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
                              <span style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.35 }}>
                                {item.title}
                              </span>
                              <span
                                style={{
                                  fontSize: 10,
                                  fontWeight: 700,
                                  padding: "2px 6px",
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
                              <div style={{ fontSize: 12, color: colors.fg2, whiteSpace: "pre-wrap" }}>
                                {item.body}
                              </div>
                            )}
                            <div style={{ display: "flex", gap: 5, flexWrap: "wrap", marginTop: 2 }}>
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
                    Defines this Bot&apos;s identity, scope, and permanent operating rules (injected on start &amp; auto-resume).
                  </div>
                  <textarea
                    value={soulText}
                    onChange={(e) => {
                      setSoulText(e.target.value);
                      setSoulDirty(true);
                    }}
                    placeholder="# Role & Rules&#10;Only touch packages/app/ and run pnpm test before finishing."
                    style={{
                      flex: 1,
                      resize: "none",
                      background: colors.bg0,
                      color: colors.fg0,
                      border: `1px solid ${colors.border}`,
                      borderRadius: 8,
                      padding: 10,
                      fontSize: 12.5,
                      fontFamily: "monospace",
                      lineHeight: 1.5,
                    }}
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
                      <Save size={13} /> Save SOUL.md
                    </button>
                  </div>
                </div>
              )}

              {inspectorTab === "memory" && (
                <div style={{ flex: 1, display: "flex", flexDirection: "column", padding: 12, gap: 10 }}>
                  <div style={{ fontSize: 12, color: colors.fg3 }}>
                    Persistent scratchpad &amp; learned context carried across restarts.
                  </div>
                  <textarea
                    value={memoryText}
                    onChange={(e) => {
                      setMemoryText(e.target.value);
                      setMemoryDirty(true);
                    }}
                    placeholder="Key decisions, repo conventions, and recurring context…"
                    style={{
                      flex: 1,
                      resize: "none",
                      background: colors.bg0,
                      color: colors.fg0,
                      border: `1px solid ${colors.border}`,
                      borderRadius: 8,
                      padding: 10,
                      fontSize: 12.5,
                      fontFamily: "monospace",
                      lineHeight: 1.5,
                    }}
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
                      <Save size={13} /> Save MEMORY.md
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            /* ROOM / SPACE OVERVIEW INSPECTOR */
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
                <span style={{ fontWeight: 700, fontSize: 13 }}>
                  {activeChannelSpace ? `${activeChannelSpace.name} · Work Items` : "All Work Items"}
                </span>
                <button
                  type="button"
                  onClick={() => void Promise.all([refreshWorkspace(), refreshCoordinator()])}
                  style={tinyActionBtnStyle}
                  title="Refresh"
                >
                  <RefreshCw size={12} />
                </button>
              </div>
              <div style={{ flex: 1, overflowY: "auto", padding: 12, display: "flex", flexDirection: "column", gap: 14 }}>
                {/* Space Bot Directory */}
                {spaceCoord && spaceCoord.directory.length > 0 && (
                  <div>
                    <div style={{ ...sectionHeaderStyle, marginBottom: 6 }}>
                      <span>BOT DIRECTORY ({spaceCoord.directory.length})</span>
                    </div>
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
                            <span style={{ fontSize: 10.5, color: colors.fg3 }}>
                              {entry.active_items_count} open
                              {entry.needs_you_count > 0 ? ` · ${entry.needs_you_count} needs you` : ""}
                            </span>
                          </div>
                          {entry.soul_excerpt && (
                            <div
                              style={{
                                fontSize: 11.5,
                                color: colors.fg3,
                                marginTop: 3,
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                display: "-webkit-box",
                                WebkitLineClamp: 2,
                                WebkitBoxOrient: "vertical",
                              }}
                            >
                              {entry.soul_excerpt}
                            </div>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Space-wide Work Items */}
                <div>
                  <div style={{ ...sectionHeaderStyle, marginBottom: 6 }}>
                    <span>WORK ITEMS ({spaceItems.length})</span>
                  </div>
                  {spaceItems.length === 0 ? (
                    <div style={{ fontSize: 12.5, color: colors.fg3, padding: 6 }}>
                      No work items yet. Select a Bot to dispatch items or ask{" "}
                      {coordinator ? formatBotHandle(coordinator.handle, coordinator.title) : "a Bot"} in the room.
                    </div>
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
                              <span style={{ fontSize: 12.5, fontWeight: 600 }}>{item.title}</span>
                              <span
                                style={{
                                  fontSize: 10,
                                  fontWeight: 700,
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
                                  color: colors.accent,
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
      {showNewBotModal && (
        <div style={modalBackdropStyle}>
          <div style={modalCardStyle}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontWeight: 700, fontSize: 15 }}>New Persistent Bot</span>
              <button
                type="button"
                onClick={() => setShowNewBotModal(false)}
                style={{ border: "none", background: "transparent", color: colors.fg2, cursor: "pointer" }}
              >
                <X size={16} />
              </button>
            </div>

            <label style={labelStyle}>
              Bot @Handle
              <input
                placeholder="e.g. architect, reviewer, ops"
                value={newBotHandle}
                onChange={(e) => setNewBotHandle(e.target.value)}
                style={inputStyle}
              />
            </label>

            <label style={labelStyle}>
              What does this Bot own? (saved to SOUL.md)
              <textarea
                rows={3}
                placeholder="One sentence is enough, e.g. 'Review PRs under packages/app and run pnpm test before replying.'"
                value={newBotRole}
                onChange={(e) => setNewBotRole(e.target.value)}
                style={{ ...inputStyle, resize: "vertical", fontFamily: "inherit" }}
              />
            </label>

            <div style={{ display: "flex", gap: 8 }}>
              <label style={{ ...labelStyle, flex: 1 }}>
                Machine
                <select
                  value={newBotMachineId}
                  onChange={(e) => setNewBotMachineId(e.target.value)}
                  style={inputStyle}
                >
                  {machines.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} {machineOnline[m.id] ? "(online)" : "(offline)"}
                    </option>
                  ))}
                </select>
              </label>
              <label style={{ ...labelStyle, flex: 1 }}>
                Engine
                <select
                  value={newBotEngine}
                  onChange={(e) => setNewBotEngine(e.target.value as BotAgentKind)}
                  style={inputStyle}
                >
                  <option value="antigravity">Antigravity (agy)</option>
                  <option value="claude">Claude Code</option>
                  <option value="codex">Codex CLI</option>
                </select>
              </label>
            </div>

            <label style={labelStyle}>
              Working Directory
              <input
                placeholder="/home/user/projects/app"
                value={newBotCwd}
                onChange={(e) => setNewBotCwd(e.target.value)}
                style={inputStyle}
              />
            </label>

            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, color: colors.fg2 }}>
              <input
                type="checkbox"
                checked={newBotAutoRun}
                onChange={(e) => setNewBotAutoRun(e.target.checked)}
              />
              Auto-run tools without interactive approval prompts
            </label>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
              <button type="button" onClick={() => setShowNewBotModal(false)} style={ghostBtnStyle}>
                Cancel
              </button>
              <button
                type="button"
                disabled={creatingBot || !newBotMachineId}
                onClick={() => void handleCreateBot()}
                style={primaryBtnStyle}
              >
                {creatingBot ? "Creating…" : "Create Bot"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* NEW ROOM MODAL */}
      {showNewRoomModal && (
        <div style={modalBackdropStyle}>
          <div style={{ ...modalCardStyle, maxWidth: 360 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontWeight: 700, fontSize: 15 }}>New Multi-Bot Room</span>
              <button
                type="button"
                onClick={() => setShowNewRoomModal(false)}
                style={{ border: "none", background: "transparent", color: colors.fg2, cursor: "pointer" }}
              >
                <X size={16} />
              </button>
            </div>
            <label style={labelStyle}>
              Room Name
              <input
                placeholder="e.g. release, frontend, ops"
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
                Create Room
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
        margin: "auto",
        maxWidth: 520,
        textAlign: "center",
        padding: "24px 16px",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 12,
      }}
    >
      <div
        style={{
          width: 44,
          height: 44,
          borderRadius: 12,
          background: colorAlpha.accentSoft,
          color: colors.accent,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Sparkles size={20} />
      </div>
      <div style={{ fontWeight: 700, fontSize: 16 }}>{title}</div>
      <div style={{ fontSize: 13, color: colors.fg2, lineHeight: 1.5 }}>{subtitle}</div>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 8, marginTop: 6 }}>
        {STARTER_PROMPTS.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => onPick(p)}
            style={{
              border: `1px solid ${colors.border}`,
              background: colors.bg1,
              color: colors.fg1,
              borderRadius: 999,
              padding: "6px 12px",
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            {p}
          </button>
        ))}
      </div>
    </div>
  );
}

const sectionHeaderStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  fontSize: 10.5,
  fontWeight: 700,
  letterSpacing: "0.06em",
  color: colors.fg3,
  padding: "0 4px 6px",
};

const tinyActionBtnStyle: React.CSSProperties = {
  border: `1px solid ${colors.border}`,
  background: "transparent",
  color: colors.fg2,
  borderRadius: 6,
  padding: "2px 7px",
  fontSize: 11,
  cursor: "pointer",
  display: "inline-flex",
  alignItems: "center",
  gap: 3,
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

const inputStyle: React.CSSProperties = {
  width: "100%",
  background: colors.bg0,
  color: colors.fg0,
  border: `1px solid ${colors.border}`,
  borderRadius: 7,
  padding: "8px 10px",
  fontSize: 13,
  boxSizing: "border-box",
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
};

const ghostBtnStyle: React.CSSProperties = {
  border: `1px solid ${colors.border}`,
  background: "transparent",
  color: colors.fg1,
  borderRadius: 7,
  padding: "5px 9px",
  fontSize: 12,
  cursor: "pointer",
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
};

const pillStyle: React.CSSProperties = {
  fontSize: 11,
  padding: "2px 7px",
  borderRadius: 999,
  background: colors.bg0,
  border: `1px solid ${colors.border}`,
  color: colors.fg2,
};

const modalBackdropStyle: React.CSSProperties = {
  position: "fixed",
  inset: 0,
  zIndex: 70,
  background: "rgba(0, 0, 0, 0.58)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 16,
};

const modalCardStyle: React.CSSProperties = {
  width: "100%",
  maxWidth: 460,
  borderRadius: 12,
  border: `1px solid ${colors.border}`,
  background: colors.bg1,
  padding: 20,
  display: "flex",
  flexDirection: "column",
  gap: 12,
};
