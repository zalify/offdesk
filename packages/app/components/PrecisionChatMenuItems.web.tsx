import React from "react";
import { ArrowLeftRight, GitBranch, Pin, PinOff, RotateCw } from "lucide-react";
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
  onSwitchThreadRuntime?: (record: LocalAgentTaskRecord) => void;
  onReloadThread?: (record: LocalAgentTaskRecord) => void;
  reloadAvailabilityFor?: (record: LocalAgentTaskRecord) => ChatReloadAvailability;
  onBranchThread?: (record: LocalAgentTaskRecord) => void;
}

/** True when `ChatMenuItems` has at least one item for this conversation. */
export function hasChatMenuItems(_props: Omit<ChatMenuItemsProps, "isZh">): boolean {
  return true;
}

/** The conversation actions in the chat header's ⋯ menu, on phone, foldable and desktop. */
export function ChatMenuItems({
  thread,
  isZh,
  isPinned: controlledIsPinned,
  onSwitchThreadRuntime,
  onReloadThread,
  reloadAvailabilityFor,
  onBranchThread,
}: ChatMenuItemsProps) {
  const storeIsPinned = useOdkUiStore((s) => s.pinnedThreadIds.includes(thread.id));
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
        onClick={() => togglePinThread(thread.id)}
      >
        {isPinned ? <PinOff size={14} /> : <Pin size={14} />}
        <span className="flex-1">
          {isPinned
            ? isZh
              ? "取消置顶"
              : "Unpin"
            : isZh
              ? "置顶主线"
              : "Pin main line"}
        </span>
      </MenuItem>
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
      {onBranchThread && canBranch(thread) ? (
        <MenuItem
          data-testid="precision-chat-menu-branch"
          onClick={() => onBranchThread(thread)}
        >
          <GitBranch size={14} />
          <span>{isZh ? "开支线对话" : "Open side chat"}</span>
        </MenuItem>
      ) : null}
    </>
  );
}
