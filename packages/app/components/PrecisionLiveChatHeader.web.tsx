import { useState } from "react";
import {
  Columns2,
  CopyPlus,
  FlaskConical,
  GitFork,
  Globe,
  MessageSquare,
  PanelRight,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  Sparkles,
  SquareTerminal,
  Terminal,
  Trash2,
  UserCheck,
} from "lucide-react";
import type { ChatHeading } from "@/lib/chatHeading";
import type { ChatReloadAvailability } from "@/lib/chatReload";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { useI18n } from "@/lib/i18n";
import type {
  PrecisionAgentMember,
  PrecisionStageTab,
} from "./PrecisionDesktopShell.web";
import { ChatTaskButton, type ChatOverview } from "./PrecisionChatSummary.web";
import { PrecisionChatTitle } from "./PrecisionChatTitle.web";
import { ChatMenuItems } from "./PrecisionChatMenuItems.web";
import { collectPinnedRowAliases } from "@/lib/pinnedOrder";
import {
  PrecisionDeleteChatDialog,
  deleteChatLabel,
  type DeleteChatTarget,
} from "./PrecisionDeleteChatDialog.web";
import {
  Button,
  Checkbox,
  DetailBar,
  DetailBarAction,
  DetailBarMenu,
  DetailPane,
  DetailTitle,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  MenuItem,
  MenuSeparator,
  SegmentedControl,
  SegmentedControlItem,
  type DetailPlace,
} from "@/components/odk-ui";

export interface PrecisionLiveChatHeaderProps {
  activeThread: LocalAgentTaskRecord | null;
  activeAgent: PrecisionAgentMember | null;
  /** The title's two lines; without a conversation the header says it starts a new one. */
  heading: ChatHeading | null;
  /** What tapping the title lists. */
  overview?: ChatOverview | null;
  stageOpen: boolean;
  hideHeader: boolean;
  /** Where the chat stands: the way back on a phone, expanding over the list on a foldable. */
  place: DetailPlace;
  onSelectStageTab: (tab: PrecisionStageTab) => void;
  onToggleStage: () => void;
  onRenameThread?: (record: LocalAgentTaskRecord, nextTitle: string) => void;
  /** Promote this plain conversation/terminal into a named Agent (Bot). */
  onAdoptThread?: (record: LocalAgentTaskRecord) => void;
  /** Opens the "Hand off to Agent" picker for the active conversation. */
  onHandoffThread?: (record: LocalAgentTaskRecord) => void;
  /** Opens the temporary conversation-scoped runtime switcher (without changing Agent default). */
  onSwitchThreadRuntime?: (record: LocalAgentTaskRecord) => void;
  /** Upgrade a legacy PTY AI conversation (Bot clone, side chat, or standalone) to Native Structured mode. */
  onUpgradeToStructured?: (
    record: LocalAgentTaskRecord,
    opts: { carryContext: boolean; force?: boolean },
  ) => Promise<void> | void;
  /** 重载对话: restart the agent on the same session so its MCP servers load again (OFF-197). */
  onReloadThread?: (record: LocalAgentTaskRecord) => void;
  /** Whether 重载对话 shows for a conversation, and why it's disabled. */
  reloadAvailabilityFor?: (record: LocalAgentTaskRecord) => ChatReloadAvailability;
  /** 支线对话: branch this conversation into a side chat nested under it. */
  onBranchThread?: (record: LocalAgentTaskRecord) => void;
  /** Only for a side chat: put it back in the main list. */
  onUnnestThread?: (record: LocalAgentTaskRecord) => void;
  /** Number of live agent browser tabs currently open (adds it to ⋯). */
  browserCount?: number;
  /** Opens the floating live Agent Browser window. */
  onOpenBrowser?: () => void;
  /** Opens or toggles the unified Agent Settings studio (shown when an active Bot is focused). */
  onToggleBotSettings?: () => void;
  /** Opens the unified Agent Settings studio directly on the Debug & Eval sandbox for this Bot. */
  onOpenBotDebug?: () => void;
  /** In-place restart for the active Bot (preserves context by default). */
  onRestartBot?: (
    agent: PrecisionAgentMember,
    opts?: { force?: boolean; fresh?: boolean },
  ) => void;
  /** Shows several conversations side by side (wide desktop windows). */
  onOpenSideBySide?: () => void;
  /** Delete / close a plain conversation or a Bot clone session (confirmed via dialog). */
  onDeleteThread?: (record: LocalAgentTaskRecord) => void;
  /** Spawn a fresh equal clone session for this Bot (1-click header button + menu). */
  onStartAgentThread?: (agent: PrecisionAgentMember) => void;
  /** Fork a Bot's clone session into a brand-new independent Agent (Bot). */
  onForkThreadToBot?: (
    record: LocalAgentTaskRecord,
    sourceAgent: PrecisionAgentMember,
  ) => void;
  /**
   * What the main column shows (desktop, conversation with a live terminal).
   * When set, the header shows an icon-only 终端 / 对话 switch instead of the open-terminal button;
   * a plain shell ("terminal-only") has no chat, so it shows neither.
   */
  mainView?: "terminal" | "chat" | "terminal-only";
  onSelectMainView?: (view: "terminal" | "chat") => void;
  /**
   * Structured `agent_session` -> PTY terminal takeover handler.
   * Clicking the header or menu trigger ALWAYS opens a confirmation Dialog first
   * before invoking this callback.
   */
  onOpenSessionTerminal?: (record: LocalAgentTaskRecord) => void | Promise<void>;
  /** Toggle the floating/docked Quick Shell Terminal drawer (`⌘J`). */
  onToggleQuickTerminal?: () => void;
  /** Whether the Quick Shell Terminal drawer is currently open. */
  quickTerminalOpen?: boolean;
  /** Optional engine session id (`acp_session_id`) shown in the Open-in-Terminal confirmation dialog. */
  sessionAcpId?: string | null;
  /** True while an Open-in-Terminal takeover request is in flight. */
  openingSessionTerminal?: boolean;
}

/** Preview of the CLI resume command explained inside the Open-in-Terminal confirmation dialog. */
export function openSessionTerminalCommandHint(
  agentKind?: string | null,
  acpSessionId?: string | null,
): string {
  const kind = (agentKind ?? "").trim().toLowerCase();
  const sid = acpSessionId?.trim();
  if (kind.includes("codex")) {
    return sid ? `codex resume ${sid}` : "codex resume";
  }
  if (kind.includes("antigravity") || kind === "agy" || kind.includes("gemini")) {
    return sid ? `agy --conversation ${sid}` : "agy --conversation";
  }
  return sid ? `claude --resume ${sid}` : "claude --resume";
}

export interface OpenSessionTerminalDialogProps {
  target: LocalAgentTaskRecord | null;
  acpSessionId?: string | null;
  opening?: boolean;
  isZh: boolean;
  onClose: () => void;
  onConfirm: (record: LocalAgentTaskRecord) => void;
}

/**
 * Secondary confirmation dialog before popping a structured `agent_session` into
 * a raw PTY terminal resuming the exact same conversation.
 */
export function OpenSessionTerminalDialog({
  target,
  acpSessionId,
  opening = false,
  isZh,
  onClose,
  onConfirm,
}: OpenSessionTerminalDialogProps) {
  const commandHint = target
    ? openSessionTerminalCommandHint(target.agentKind, acpSessionId)
    : "";

  return (
    <Dialog
      open={Boolean(target)}
      onOpenChange={(open) => {
        if (!open && !opening) onClose();
      }}
      data-testid="open-session-terminal-dialog"
      maxWidth="sm"
    >
      <DialogHeader>
        <DialogTitle>
          {isZh ? "在终端中接管此对话？" : "Open this conversation in a terminal?"}
        </DialogTitle>
        <DialogDescription>
          {isZh
            ? "将在目标机器上打开一个原生 PTY 终端并恢复当前对话上下文（claude --resume / codex resume / agy --conversation），方便执行需要直接交互的命令。"
            : "This will open a raw PTY terminal on the machine resuming this conversation (claude --resume / codex resume / agy --conversation) for direct interactive control."}
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        {target ? (
          <div className="flex flex-col gap-1.5 rounded-lg border border-border-outline bg-background px-3 py-2.5 text-xs">
            <div className="text-foreground-muted">
              {isZh ? "将执行的恢复命令" : "Resume command"}
            </div>
            <code
              data-testid="open-session-terminal-command"
              className="break-all font-mono text-[12px] text-foreground"
            >
              {commandHint}
            </code>
          </div>
        ) : null}
      </DialogBody>
      <DialogFooter>
        <Button
          variant="outline"
          size="sm"
          disabled={opening}
          data-testid="open-session-terminal-cancel"
          onClick={onClose}
        >
          {isZh ? "取消" : "Cancel"}
        </Button>
        <Button
          variant="primary"
          size="sm"
          disabled={opening || !target}
          data-testid="open-session-terminal-confirm"
          onClick={() => {
            if (!target) return;
            onConfirm(target);
          }}
        >
          <Terminal size={13} />
          <span>
            {opening
              ? isZh
                ? "正在打开…"
                : "Opening…"
              : isZh
                ? "确认在终端中打开"
                : "Open in Terminal"}
          </span>
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

export interface UpgradeToStructuredDialogProps {
  target: LocalAgentTaskRecord | null;
  isZh: boolean;
  onClose: () => void;
  onConfirm: (
    record: LocalAgentTaskRecord,
    opts: { carryContext: boolean; force?: boolean },
  ) => Promise<void> | void;
}

/**
 * Confirmation dialog for upgrading a legacy PTY AI conversation (Bot clone, side chat,
 * or standalone PTY chat) into Native Structured mode (No PTY) while preserving history.
 */
export function UpgradeToStructuredDialog({
  target,
  isZh,
  onClose,
  onConfirm,
}: UpgradeToStructuredDialogProps) {
  const [carryContext, setCarryContext] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyConflict, setBusyConflict] = useState(false);

  const handleClose = () => {
    if (submitting) return;
    setError(null);
    setBusyConflict(false);
    setCarryContext(true);
    onClose();
  };

  const runUpgrade = async (force: boolean) => {
    if (!target || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await onConfirm(target, { carryContext, force });
      setBusyConflict(false);
      setCarryContext(true);
      onClose();
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : isZh
            ? "升级失败，请稍后重试"
            : "Upgrade failed; please retry";
      setError(msg);
      setBusyConflict(
        /busy|conflict|409|force/i.test(msg),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={Boolean(target)}
      onOpenChange={(open) => {
        if (!open) handleClose();
      }}
      data-testid="upgrade-to-structured-dialog"
      maxWidth="sm"
    >
      <DialogHeader>
        <DialogTitle>
          {isZh ? "升级为 Structured（无 PTY）？" : "Upgrade to Native Structured?"}
        </DialogTitle>
        <DialogDescription>
          {isZh
            ? "将关闭当前旧 PTY 终端并在原生 Structured 模式中恢复本对话（保留历史上下文、分身归属和支线关系），支持原生插队、断线自愈和更干净的事件流。"
            : "This closes the legacy PTY terminal and resumes this conversation natively in Structured mode (preserving history, clone tab, and side-chat nesting) with native steer and cleaner event streaming."}
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-3">
        <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
          <Checkbox
            checked={carryContext}
            onCheckedChange={(checked) => setCarryContext(Boolean(checked))}
            disabled={submitting}
            data-testid="upgrade-to-structured-carry-context"
          />
          <span>
            {isZh
              ? "保留并自动恢复当前对话上下文"
              : "Preserve and resume conversation context"}
          </span>
        </label>
        {error ? (
          <p
            role="alert"
            data-testid="upgrade-to-structured-error"
            className="m-0 text-xs text-destructive"
          >
            {error}
          </p>
        ) : null}
      </DialogBody>
      <DialogFooter>
        <Button
          variant="outline"
          size="sm"
          disabled={submitting}
          data-testid="upgrade-to-structured-cancel"
          onClick={handleClose}
        >
          {isZh ? "取消" : "Cancel"}
        </Button>
        {busyConflict ? (
          <Button
            variant="destructive"
            size="sm"
            disabled={submitting}
            data-testid="upgrade-to-structured-force-confirm"
            onClick={() => void runUpgrade(true)}
          >
            {submitting
              ? isZh
                ? "正在强制升级…"
                : "Upgrading…"
              : isZh
                ? "强制立即升级"
                : "Force upgrade"}
          </Button>
        ) : (
          <Button
            variant="primary"
            size="sm"
            disabled={submitting || !target}
            data-testid="upgrade-to-structured-confirm"
            onClick={() => void runUpgrade(false)}
          >
            <Sparkles size={13} />
            <span>
              {submitting
                ? isZh
                  ? "正在升级…"
                  : "Upgrading…"
                : isZh
                  ? "升级为 Structured"
                  : "Upgrade now"}
            </span>
          </Button>
        )}
      </DialogFooter>
    </Dialog>
  );
}

/**
 * The chat's one header row, on every end: its title, which opens everything about
 * the conversation, and on the right only what is used all the time. The rest is in ⋯.
 */
export function PrecisionLiveChatHeader({
  activeThread,
  activeAgent,
  heading,
  overview,
  stageOpen,
  hideHeader,
  place,
  onSelectStageTab,
  onToggleStage,
  onRenameThread,
  onAdoptThread,
  onHandoffThread,
  onSwitchThreadRuntime,
  onUpgradeToStructured,
  onReloadThread,
  reloadAvailabilityFor,
  onBranchThread,
  onUnnestThread,
  browserCount = 0,
  onOpenBrowser,
  onToggleBotSettings,
  onOpenBotDebug,
  onRestartBot,
  onOpenSideBySide,
  onDeleteThread,
  onStartAgentThread,
  onForkThreadToBot,
  mainView,
  onSelectMainView,
  onOpenSessionTerminal,
  onToggleQuickTerminal,
  quickTerminalOpen = false,
  sessionAcpId,
  openingSessionTerminal = false,
}: PrecisionLiveChatHeaderProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const touch = place.density === "touch";
  // The panel stands beside the chat; on a phone it comes over it, on the view that was asked for
  const phone = Boolean(place.onBack);
  const [deleting, setDeleting] = useState<DeleteChatTarget | null>(null);
  const [confirmOpenTerminal, setConfirmOpenTerminal] =
    useState<LocalAgentTaskRecord | null>(null);
  const [confirmUpgradeStructured, setConfirmUpgradeStructured] =
    useState<LocalAgentTaskRecord | null>(null);

  const canAdopt = !activeAgent && Boolean(onAdoptThread);
  const canHandoff = !activeAgent && Boolean(onHandoffThread);
  const hasViewItems = Boolean(
    touch ||
      Boolean(onOpenSessionTerminal) ||
      (onOpenBrowser && browserCount > 0) ||
      onOpenSideBySide ||
      (activeAgent && onToggleBotSettings) ||
      (activeAgent && onOpenBotDebug) ||
      (activeAgent && onRestartBot),
  );

  return (
    <>
      {!hideHeader ? (
        <DetailPane {...place}>
          <DetailBar
            actions={
              <>
                {heading && !heading.isPrimary && overview ? (
                  <ChatTaskButton overview={overview} iconOnly={touch} isZh={isZh} />
                ) : null}
                {activeThread && mainView && mainView !== "terminal-only" && onSelectMainView ? (
                  <SegmentedControl
                    size="sm"
                    aria-label={isZh ? "主区域显示" : "Main view"}
                    data-testid="precision-main-view-switch"
                    className="mr-1"
                  >
                    <SegmentedControlItem
                      aria-pressed={mainView === "chat"}
                      aria-label={isZh ? "对话" : "Chat"}
                      title={isZh ? "主区域显示对话" : "Show the chat"}
                      onClick={() => onSelectMainView("chat")}
                      data-testid="precision-main-view-chat"
                      className="px-2"
                    >
                      <MessageSquare size={14} strokeWidth={1.8} />
                    </SegmentedControlItem>
                    <SegmentedControlItem
                      aria-pressed={mainView === "terminal"}
                      aria-label={isZh ? "终端" : "Terminal"}
                      title={isZh ? "主区域显示终端" : "Show the terminal"}
                      onClick={() => onSelectMainView("terminal")}
                      data-testid="precision-main-view-terminal"
                      className="px-2"
                    >
                      <Terminal size={14} strokeWidth={1.8} />
                    </SegmentedControlItem>
                  </SegmentedControl>
                ) : null}
                {!touch && onToggleQuickTerminal ? (
                  <DetailBarAction
                    label={isZh ? "随手终端 (⌘J)" : "Quick terminal (⌘J)"}
                    active={quickTerminalOpen}
                    aria-pressed={quickTerminalOpen}
                    data-testid="precision-header-quick-terminal"
                    onClick={onToggleQuickTerminal}
                  >
                    <SquareTerminal />
                  </DetailBarAction>
                ) : null}
                {!touch && activeThread && onOpenSessionTerminal ? (
                  <DetailBarAction
                    label={isZh ? "在终端中打开" : "Open in Terminal"}
                    disabled={openingSessionTerminal}
                    data-testid="precision-header-open-terminal"
                    onClick={() => setConfirmOpenTerminal(activeThread)}
                  >
                    <Terminal />
                  </DetailBarAction>
                ) : null}
                {!touch && activeAgent && onStartAgentThread ? (
                  <DetailBarAction
                    label={isZh ? "新建分身" : "New clone"}
                    data-testid="precision-header-new-clone"
                    onClick={() => onStartAgentThread(activeAgent)}
                  >
                    <CopyPlus />
                  </DetailBarAction>
                ) : null}
                {!touch && activeThread ? (
                  <DetailBarAction
                    label={isZh ? "侧面板" : "Side panel"}
                    active={stageOpen}
                    aria-pressed={stageOpen}
                    data-testid="precision-stage-expand"
                    onClick={onToggleStage}
                  >
                    <PanelRight />
                  </DetailBarAction>
                ) : null}
              </>
            }
            menu={
              activeThread ? (
                <DetailBarMenu testId="precision-header-more-menu">
                  {touch && !phone ? (
                    <MenuItem data-testid="precision-stage-expand" onClick={onToggleStage}>
                      <PanelRight size={14} />
                      <span>{isZh ? "侧面板" : "Side panel"}</span>
                    </MenuItem>
                  ) : null}
                  {touch && !onOpenSessionTerminal ? (
                    <MenuItem
                      data-testid="precision-header-terminal-item"
                      onClick={() => onSelectStageTab("terminal")}
                    >
                      <Terminal size={14} />
                      <span>{isZh ? "打开终端" : "Open terminal"}</span>
                    </MenuItem>
                  ) : null}
                  {onToggleQuickTerminal ? (
                    <MenuItem
                      data-testid="precision-header-quick-terminal-item"
                      onClick={onToggleQuickTerminal}
                    >
                      <SquareTerminal size={14} />
                      <span>{isZh ? "随手终端" : "Quick terminal"}</span>
                    </MenuItem>
                  ) : null}
                  {onOpenSessionTerminal ? (
                    <MenuItem
                      data-testid="precision-header-open-terminal-item"
                      disabled={openingSessionTerminal}
                      onClick={() => setConfirmOpenTerminal(activeThread)}
                    >
                      <Terminal size={14} />
                      <span>{isZh ? "在终端中打开" : "Open in Terminal"}</span>
                    </MenuItem>
                  ) : null}
                  {touch && activeAgent ? (
                    <MenuItem
                      data-testid="precision-header-profile-item"
                      onClick={() => onSelectStageTab("agent")}
                    >
                      <SlidersHorizontal size={14} />
                      <span>{isZh ? "档案与记忆" : "Profile and memory"}</span>
                    </MenuItem>
                  ) : null}
                  {onOpenBrowser && browserCount > 0 ? (
                    <MenuItem data-testid="precision-header-browser-item" onClick={onOpenBrowser}>
                      <Globe size={14} />
                      <span className="flex-1">{isZh ? "实时浏览器" : "Live browser"}</span>
                      <span className="text-[11px] tabular-nums text-foreground-muted">
                        {browserCount}
                      </span>
                    </MenuItem>
                  ) : null}
                  {onOpenSideBySide ? (
                    <MenuItem
                      data-testid="precision-header-side-by-side-item"
                      onClick={onOpenSideBySide}
                    >
                      <Columns2 size={14} />
                      <span>{isZh ? "并排显示多个对话" : "Show chats side by side"}</span>
                    </MenuItem>
                  ) : null}
                  {activeAgent && onToggleBotSettings ? (
                    <MenuItem
                      data-testid="precision-header-agent-settings-item"
                      onClick={onToggleBotSettings}
                    >
                      <Settings size={14} />
                      <span>{isZh ? "智能体设置" : "Agent settings"}</span>
                    </MenuItem>
                  ) : null}
                  {activeAgent && onOpenBotDebug ? (
                    <MenuItem
                      data-testid="precision-header-agent-debug-item"
                      onClick={onOpenBotDebug}
                    >
                      <FlaskConical size={14} />
                      <span>{isZh ? "调试智能体" : "Debug agent"}</span>
                    </MenuItem>
                  ) : null}
                  {activeAgent && onRestartBot ? (
                    <MenuItem
                      data-testid="precision-header-restart-bot-item"
                      disabled={activeAgent.machineOnline === false}
                      onClick={() => onRestartBot(activeAgent)}
                    >
                      <RotateCcw size={14} />
                      <span className="flex-1">
                        {isZh ? "原地重启智能体" : "Restart agent in place"}
                      </span>
                    </MenuItem>
                  ) : null}
                  {hasViewItems ? <MenuSeparator /> : null}
                  <ChatMenuItems
                    thread={activeThread}
                    pinAliases={
                      activeAgent &&
                      (activeAgent.structuredSessionId === activeThread.id ||
                        activeAgent.terminalId === activeThread.id)
                        ? collectPinnedRowAliases({
                            id: activeThread.id,
                            primary: true,
                            thread: activeThread,
                            agent: activeAgent,
                          })
                        : undefined
                    }
                    isZh={isZh}
                    onSwitchThreadRuntime={onSwitchThreadRuntime}
                    onUpgradeToStructured={
                      onUpgradeToStructured
                        ? (record) => setConfirmUpgradeStructured(record)
                        : undefined
                    }
                    onReloadThread={onReloadThread}
                    reloadAvailabilityFor={reloadAvailabilityFor}
                    onBranchThread={onBranchThread}
                    onNewClone={
                      activeAgent && onStartAgentThread
                        ? () => onStartAgentThread(activeAgent)
                        : undefined
                    }
                    onUnnestThread={onUnnestThread}
                  />
                  {canAdopt ? (
                    <MenuItem
                      data-testid="precision-header-adopt-item"
                      onClick={() => onAdoptThread?.(activeThread)}
                    >
                      <Sparkles size={14} />
                      <span>{isZh ? "升格为智能体" : "Promote to Agent"}</span>
                    </MenuItem>
                  ) : null}
                  {canHandoff ? (
                    <MenuItem
                      data-testid="precision-header-handoff-item"
                      onClick={() => onHandoffThread?.(activeThread)}
                    >
                      <UserCheck size={14} />
                      <span>{isZh ? "交给智能体接管" : "Hand off to Agent"}</span>
                    </MenuItem>
                  ) : null}
                  {activeAgent && onForkThreadToBot ? (
                    <MenuItem
                      data-testid="precision-header-fork-bot-item"
                      onClick={() => onForkThreadToBot(activeThread, activeAgent)}
                    >
                      <GitFork size={14} className="text-brand" />
                      <span>
                        {isZh ? "独立分叉为新智能体…" : "Fork into new Agent…"}
                      </span>
                    </MenuItem>
                  ) : null}
                  {onDeleteThread ? (
                    <>
                      <MenuSeparator />
                      <MenuItem
                        variant="destructive"
                        data-testid="precision-header-delete-thread-item"
                        onClick={() => setDeleting({ thread: activeThread, agent: activeAgent })}
                      >
                        <Trash2 size={14} />
                        <span>{deleteChatLabel(activeAgent !== null, isZh)}</span>
                      </MenuItem>
                    </>
                  ) : null}
                </DetailBarMenu>
              ) : undefined
            }
          >
            {activeThread && heading ? (
              <PrecisionChatTitle
                thread={activeThread}
                agent={activeAgent}
                heading={heading}
                overview={overview}
                refInBar={!touch}
                onRename={
                  onRenameThread ? (next) => onRenameThread(activeThread, next) : undefined
                }
                onShowSummary={() => onSelectStageTab("summary")}
                isZh={isZh}
              />
            ) : (
              <DetailTitle value={isZh ? "新建对话" : "New chat"} />
            )}
          </DetailBar>
        </DetailPane>
      ) : null}
      <PrecisionDeleteChatDialog
        target={deleting}
        onClose={() => setDeleting(null)}
        onDelete={onDeleteThread}
      />
      <OpenSessionTerminalDialog
        target={confirmOpenTerminal}
        acpSessionId={sessionAcpId}
        opening={openingSessionTerminal}
        isZh={isZh}
        onClose={() => setConfirmOpenTerminal(null)}
        onConfirm={(record) => {
          setConfirmOpenTerminal(null);
          void onOpenSessionTerminal?.(record);
        }}
      />
      <UpgradeToStructuredDialog
        target={confirmUpgradeStructured}
        isZh={isZh}
        onClose={() => setConfirmUpgradeStructured(null)}
        onConfirm={(record, opts) => onUpgradeToStructured?.(record, opts)}
      />
    </>
  );
}
