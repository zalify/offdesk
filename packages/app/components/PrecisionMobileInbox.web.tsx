import React, { useEffect, useState } from "react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import type { BotGroupSummary } from "@/lib/botGroupsApi";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import type { ImInboxRow } from "@/lib/imInboxModel";
import {
  isImInboxSectionCollapsed,
  type ImInboxCollapsedMap,
  type ImInboxCustomFoldersState,
  type ImInboxSection,
} from "@/lib/imInboxFolders";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { useImInboxList, useInboxJump } from "@/lib/useImInboxList";
import { useLongPress } from "@/lib/useLongPress";
import { ActionChip, Button, SearchInput, UnstyledAction } from "@/components/odk-ui";
import {
  InboxOfflineNotice,
  InboxRowContent,
  InboxSectionHeading,
  inboxRowActionClassName,
  inboxRowClassName,
  useInboxFolderUi,
} from "./PrecisionInboxParts.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

/** What the action sheet needs to know about a long-pressed inbox row. */
export interface MobileInboxRowActions {
  title: string;
  /** Missing for groups, and for agents that have no conversation yet */
  thread: LocalAgentTaskRecord | null;
  /** What pinning the row pins; null for groups */
  pinId: string | null;
  folders: {
    items: ImInboxCustomFoldersState["folders"];
    assignedId: string | null;
    assign: (folderId: string | null) => void;
    /** Asks for a name, then moves the row into the new folder */
    createAndAssign: () => void;
  };
}

export interface PrecisionMobileInboxProps {
  /** Already limited to the space being shown, like `agents` and `botGroups`. */
  threads: readonly LocalAgentTaskRecord[];
  agents: readonly PrecisionAgentMember[];
  botGroups?: readonly BotGroupSummary[];
  pinnedThreadIds: readonly string[];
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
  activeThreadId?: string | null;
  activeBotGroupId?: string | null;
  onSelectThread?: (record: LocalAgentTaskRecord) => void;
  onSelectAgent?: (agent: PrecisionAgentMember) => void;
  onSelectBotGroup?: (group: BotGroupSummary) => void;
  /** A row was long-pressed (or right-clicked): show what can be done with it. */
  onOpenRowActions?: (actions: MobileInboxRowActions) => void;
  /** Off when the native app keeps the page clear of the home indicator. */
  safeArea?: boolean;
  /** The search field and 只看未读, opened from the header; closing it shows everything. */
  searchOpen?: boolean;
  connection?: { machineName: string; online: boolean } | null;
  onOpenConnection?: () => void;
  /** Stand in for what the Hub holds (tests render without one). */
  defaultCustomFolders?: ImInboxCustomFoldersState;
  defaultCollapsedMap?: ImInboxCollapsedMap;
  initialUnreadOnly?: boolean;
  initialQuery?: string;
  nowMs?: number;
  className?: string;
}

function sectionTestId(section: ImInboxSection): string {
  return section.kind === "custom"
    ? `mobile-im-section-${section.id}`
    : `mobile-im-section-${section.kind}`;
}

const NO_GROUPS: readonly BotGroupSummary[] = [];

/** The message list on the phone, and in the foldable's left column. */
export function PrecisionMobileInbox({
  threads,
  agents,
  botGroups = NO_GROUPS,
  pinnedThreadIds,
  threadLiveActivityById,
  activeThreadId,
  activeBotGroupId,
  onSelectThread,
  onSelectAgent,
  onSelectBotGroup,
  onOpenRowActions,
  safeArea = true,
  searchOpen = false,
  connection,
  onOpenConnection,
  defaultCustomFolders,
  defaultCollapsedMap,
  initialUnreadOnly = false,
  initialQuery = "",
  nowMs = Date.now(),
  className,
}: PrecisionMobileInboxProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [typedQuery, setQuery] = useState(initialQuery);
  const [wantsUnread, setUnreadOnly] = useState(initialUnreadOnly);
  const query = searchOpen ? typedQuery : "";
  const unreadOnly = searchOpen && wantsUnread;
  useEffect(() => {
    if (searchOpen) return;
    setQuery("");
    setUnreadOnly(false);
  }, [searchOpen]);

  const { sections, folders, collapsedMap, toggleCollapsed } = useImInboxList({
    threads,
    agents,
    botGroups,
    pinnedThreadIds,
    threadLiveActivityById,
    unreadOnly,
    query,
    isZh,
    initialFolders: defaultCustomFolders,
    initialCollapsed: defaultCollapsedMap,
  });
  const { listRef, highlightedRowId } = useInboxJump(sections);
  const folderUi = useInboxFolderUi(folders, "touch", safeArea);

  const bindRowPress = useLongPress<ImInboxRow>((row) =>
    onOpenRowActions?.({
      title: row.title,
      thread: row.thread ?? null,
      pinId: row.kind === "thread" ? (row.thread?.id ?? row.agent?.terminalId ?? null) : null,
      folders: {
        items: folders.customFolders.folders,
        assignedId: folders.customFolders.assignments[row.id] ?? null,
        assign: (folderId) => folders.assignRow(row.id, folderId),
        createAndAssign: () => folderUi.openCreate(row.id),
      },
    }),
  );

  const selectRow = (row: ImInboxRow) => {
    if (row.kind === "group" && row.group) onSelectBotGroup?.(row.group);
    else if (row.thread) onSelectThread?.(row.thread);
    else if (row.agent) onSelectAgent?.(row.agent);
  };

  const renderRow = (row: ImInboxRow) => {
    const active =
      row.kind === "group"
        ? Boolean(activeBotGroupId && row.group?.id === activeBotGroupId)
        : Boolean(
            activeThreadId && (row.thread?.id === activeThreadId || row.id === activeThreadId),
          );
    return (
      <div
        key={row.id}
        role="listitem"
        data-testid={`mobile-im-row-${row.id}`}
        data-inbox-row={row.id}
        data-active={active ? "" : undefined}
        data-pinned={row.pinned ? "" : undefined}
        className={cn(
          inboxRowClassName("touch", active),
          "select-none [-webkit-touch-callout:none]",
          highlightedRowId === row.id && "bg-accent",
        )}
      >
        <UnstyledAction
          {...bindRowPress(row, () => selectRow(row))}
          className={inboxRowActionClassName("touch")}
        >
          <InboxRowContent row={row} density="touch" nowMs={nowMs} testIdPrefix="mobile-im" />
        </UnstyledAction>
      </div>
    );
  };

  const renderSection = (section: ImInboxSection) => {
    const collapsed = isImInboxSectionCollapsed({ section, collapsedMap, query });
    return (
      <section
        key={section.id}
        aria-label={section.title}
        data-testid={sectionTestId(section)}
        data-inbox-section={section.id}
        data-collapsed={collapsed ? "true" : "false"}
        className="flex shrink-0 flex-col"
      >
        <InboxSectionHeading
          section={section}
          density="touch"
          collapsed={collapsed}
          onToggle={toggleCollapsed}
          onOpenActions={(at) => folderUi.openMenu(section.folderId!, section.title, at)}
          testIdPrefix="mobile-im"
        />
        {collapsed ? null : section.rows.length > 0 ? (
          <div role="list" className="flex flex-col">
            {section.rows.map(renderRow)}
          </div>
        ) : (
          <p className="px-[18px] py-2 text-[13px] text-muted-foreground">
            {isZh ? "还没有对话，长按一个对话可以移进来" : "Empty. Hold a chat to move it here"}
          </p>
        )}
      </section>
    );
  };

  const narrowed = unreadOnly || query.trim().length > 0;

  return (
    <div
      data-testid="precision-mobile-inbox"
      className={cn("flex min-h-0 flex-1 flex-col overflow-hidden text-foreground", className)}
    >
      {searchOpen ? (
        <div className="flex shrink-0 items-center gap-2 px-3.5 pt-0.5 pb-2">
          <SearchInput
            value={typedQuery}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={isZh ? "搜索对话、智能体" : "Search chats and agents"}
            aria-label={isZh ? "搜索消息" : "Search messages"}
            autoFocus
            data-testid="mobile-im-inbox-search"
            groupClassName="min-w-0 flex-1"
          />
          <ActionChip
            active={unreadOnly}
            aria-pressed={unreadOnly}
            data-testid="mobile-im-unread-only"
            onClick={() => setUnreadOnly((v) => !v)}
            className="h-9 shrink-0 px-3 text-[13px]"
          >
            {isZh ? "只看未读" : "Unread"}
          </ActionChip>
        </div>
      ) : null}

      <div
        ref={listRef}
        className="flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-contain pb-2"
      >
        <InboxOfflineNotice
          connection={connection}
          onOpenConnection={onOpenConnection}
          className="px-3.5 pt-1 pb-1"
        />
        {sections.length > 0 ? (
          sections.map(renderSection)
        ) : (
          <div
            data-testid="mobile-im-inbox-empty"
            className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-12 text-center text-sm text-muted-foreground"
          >
            <p>
              {query.trim()
                ? isZh
                  ? "没有找到相关对话"
                  : "No matching chats"
                : unreadOnly
                  ? isZh
                    ? "没有未读消息"
                    : "Nothing unread"
                  : isZh
                    ? "还没有对话，点右上角 + 开始"
                    : "No chats yet. Tap + to start one"}
            </p>
            {narrowed ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setQuery("");
                  setUnreadOnly(false);
                }}
              >
                {isZh ? "查看全部" : "Show all"}
              </Button>
            ) : null}
          </div>
        )}
      </div>
      {folderUi.ui}
    </div>
  );
}

export default PrecisionMobileInbox;
