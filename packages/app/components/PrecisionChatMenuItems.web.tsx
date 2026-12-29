import { ArrowLeftRight, CopyPlus, CornerLeftUp, Pin, PinOff, RotateCw, Sparkles } from "lucide-react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { chatReloadActionKey, type ChatReloadAvailability } from "@/lib/chatReload";
import { formatRuntimeDisplayName } from "@/lib/conversationRuntimeSwitch";
import { useOdkUiStore } from "@/lib/odkUiStore";
import { canBranch } from "@/lib/threadForks";
import { MenuItem } from "@/components/odk-ui";

export interface ChatMenuItemsProps {
  thread: LocalAgentTaskRecord;
  isZh: boolean;
  /** Optional pin-state override (defaults to `useOdkUiStore`). */
  isPinned?: boolean;
  /** Optional alias keys (e.g. owning Bot id / terminalId) for primary Bot chats. */
  pinAliases?: readonly string[];
  onSwitchThreadRuntime?: (record: LocalAgentTaskRecord) => void;
  /** Upgrade a legacy PTY AI conversation (clone / side chat / standalone) to Native Structured mode. */
  onUpgradeToStructured?: (record: LocalAgentTaskRecord) => void;
  onReloadThread?: (record: LocalAgentTaskRecord) => void;
  reloadAvailabilityFor?: (record: LocalAgentTaskRecord) => ChatReloadAvailability;
  onBranchThread?: (record: LocalAgentTaskRecord) => void;
  /** Spawn a fresh equal clone session for the owning Bot (replaces side chat for Bot threads). */
  onNewClone?: () => void;
  /** Only for a side chat: put it back in the main list. */
  onUnnestThread?: (record: LocalAgentTaskRecord) => void;
}

/** The conversation actions in the chat header's ⋯ menu, on phone, foldable and desktop. */
export function ChatMenuItems({
  thread,
  isZh,
  isPinned: controlledIsPinned,
  pinAliases,
  onSwitchThreadRuntime,
  onUpgradeToStructured,
  onReloadThread,
  reloadAvailabilityFor,
  onBranchThread,
  onNewClone,
  onUnnestThread,
}: ChatMenuItemsProps) {
  const storeIsPinned = useOdkUiStore((s) => {
    if (s.pinnedThreadIds.includes(thread.id)) return true;
    return Boolean(pinAliases?.some((alias) => s.pinnedThreadIds.includes(alias)));
  });
  const isPinned = controlledIsPinned ?? storeIsPinned;
  const togglePinThread = useOdkUiStore((s) => s.togglePinThread);
  const reloadRunning = useOdkUiStore(
    (s) => s.actionStates[chatReloadActionKey(thread.id)]?.status === "running",
  );
  const reload = onReloadThread ? reloadAvailabilityFor?.(thread) : undefined;

  return (
    <>
      <MenuItem
        data-testid="precision-chat-menu-toggle-pin"
        onClick={() => togglePinThread(thread.id, pinAliases)}
      >
        {isPinned ? <PinOff size={14} /> : <Pin size={14} />}
        <span className="flex-1">
          {isPinned
            ? isZh
              ? "取消置顶"
              : "Unpin"
            : isZh
              ? "置顶"
              : "Pin"}
        </span>
      </MenuItem>
      {onUpgradeToStructured ? (
        <MenuItem
          data-testid="precision-chat-menu-upgrade-structured"
          onClick={() => onUpgradeToStructured(thread)}
        >
          <Sparkles size={14} className="text-brand" />
          <span className="flex-1">
            {isZh ? "升级为 Structured（无 PTY）" : "Upgrade to Native Structured"}
          </span>
        </MenuItem>
      ) : null}
      {onSwitchThreadRuntime ? (
        <MenuItem
          data-testid="precision-chat-menu-switch-runtime"
          onClick={() => onSwitchThreadRuntime(thread)}
        >
          <ArrowLeftRight size={14} />
          <span className="flex-1">{isZh ? "切换当前对话引擎" : "Switch chat runtime"}</span>
          {thread.agentKind && thread.agentKind !== "terminal" ? (
            <span className="text-[11px] text-foreground-muted">
              {formatRuntimeDisplayName(thread.agentKind)}
            </span>
          ) : null}
        </MenuItem>
      ) : null}
      {onReloadThread && reload?.shown ? (
        <MenuItem
          data-testid="precision-chat-menu-reload"
          disabled={reloadRunning || Boolean(reload.disabledReason)}
          onClick={() => onReloadThread(thread)}
        >
          <RotateCw size={14} className={reloadRunning ? "animate-spin" : undefined} />
          <span className="flex-1">
            {reloadRunning
              ? isZh
                ? "重载中…"
                : "Reloading…"
              : isZh
                ? "重载对话"
                : "Reload chat"}
          </span>
          {reload.disabledReason ? (
            <span className="text-[11px] text-foreground-muted">{reload.disabledReason}</span>
          ) : null}
        </MenuItem>
      ) : null}
      {onNewClone || (onBranchThread && canBranch(thread)) ? (
        <MenuItem
          data-testid="precision-chat-menu-branch"
          onClick={() => {
            if (onNewClone) {
              onNewClone();
            } else if (onBranchThread) {
              onBranchThread(thread);
            }
          }}
        >
          <CopyPlus size={14} />
          <span>{isZh ? "新建分身" : "New clone"}</span>
        </MenuItem>
      ) : null}
      {onUnnestThread ? (
        <MenuItem
          data-testid="precision-chat-menu-unnest"
          onClick={() => onUnnestThread(thread)}
        >
          <CornerLeftUp size={14} />
          <span>{isZh ? "转为主对话" : "Move to main list"}</span>
        </MenuItem>
      ) : null}
    </>
  );
}
