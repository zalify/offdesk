import React, { useCallback, useState } from "react";
import { Ellipsis, LayoutGrid, List, Plus, Search } from "lucide-react";
import {
  ListHeader,
  ListHeaderAction,
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
} from "@/components/odk-ui";
import { useI18n } from "@/lib/i18n";
import {
  IM_INBOX_AGENTS_LAYOUT_KEY,
  nextAgentsLayoutPref,
  parseAgentsLayoutPref,
  shouldShowAgentsOnTop,
} from "@/lib/imInboxAgents";
import type { ImInboxCollapsedMap, InboxFilter } from "@/lib/imInboxFolders";
import { useHubPref } from "@/lib/useHubPref";
import { PrecisionAgentList, type PrecisionAgentListProps } from "./PrecisionAgentList.web";
import { PrecisionMessageList, type PrecisionMessageListProps } from "./PrecisionMessageList.web";

/** `bots`: every agent with its groups, opened from the header. */
export type MessageSegment = "chat" | "bots";

/** What is typed over the lists. The shell keeps it, so coming back from a chat shows it again. */
export interface MessageSearch {
  query: string;
  filter: InboxFilter;
  setQuery: (next: string) => void;
  setFilter: (next: InboxFilter) => void;
  clear: () => void;
}

export function useMessageSearch(): MessageSearch {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<InboxFilter>("all");
  const clear = useCallback(() => {
    setQuery("");
    setFilter("all");
  }, []);
  return { query, filter, setQuery, setFilter, clear };
}

/** One thing the + makes. */
export interface CreateChoice {
  id: string;
  icon: React.ReactNode;
  label: string;
  shortcut?: string;
  /** Another kind of thing than the ones before it. */
  apart?: boolean;
  onSelect: () => void;
}

export interface PrecisionMessageColumnProps {
  segment: MessageSegment;
  onSegmentChange: (next: MessageSegment) => void;
  search: MessageSearch;
  /** The desktop searches everything at once with ⌘K, so the list has no field of its own. */
  searchesEverything?: boolean;
  /** Opens that search, where nothing over the page does. */
  onOpenCommandPalette?: () => void;
  /** Behind the +: a single choice happens at once, several are a menu. */
  create?: readonly CreateChoice[];
  /** Behind ⋯, where 新对话 has a button of its own beside the list. */
  more?: readonly CreateChoice[];
  /** In the open sidebar, which says 消息 itself. */
  withoutHeader?: boolean;
  messages: Omit<
    PrecisionMessageListProps,
    "query" | "filter" | "onFilterChange" | "onShowAll"
  >;
  /** In place of 消息 while there is nothing at all: how to begin. */
  welcome?: React.ReactNode;
  agents: Omit<PrecisionAgentListProps, "query">;
  defaultCollapsedMap?: ImInboxCollapsedMap;
}

/** Menu choice to toggle between agents-over-list and classic chronological rows. */
export function useInboxAgentsLayoutChoice({
  agentCount,
  enabled,
}: {
  agentCount: number;
  enabled: boolean;
}): CreateChoice | null {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [rawPref, setRawPref] = useHubPref(IM_INBOX_AGENTS_LAYOUT_KEY);
  if (!enabled || agentCount <= 0) return null;
  const showingOnTop = shouldShowAgentsOnTop({
    agentCount,
    searching: false,
    filter: "all",
    pref: parseAgentsLayoutPref(rawPref),
  });
  return {
    id: "agents-layout",
    icon: showingOnTop ? <List /> : <LayoutGrid />,
    label: showingOnTop
      ? isZh
        ? "员工按对话列表显示"
        : "Show agents as rows"
      : isZh
        ? "员工置顶为头像栏"
        : "Show agents over list",
    apart: true,
    onSelect: () => {
      const next = nextAgentsLayoutPref(showingOnTop, agentCount);
      setRawPref(next === "auto" ? null : next);
    },
  };
}

/** `CreateChoice`s as the lines of a menu. */
export function CreateChoiceItems({ choices }: { choices: readonly CreateChoice[] }) {
  return choices.map((choice, i) => (
    <React.Fragment key={choice.id}>
      {choice.apart && i > 0 ? <MenuSeparator /> : null}
      <MenuItem data-testid={`messages-create-${choice.id}`} onClick={choice.onSelect}>
        {choice.icon}
        <span>{choice.label}</span>
        {choice.shortcut ? <MenuShortcut>{choice.shortcut}</MenuShortcut> : null}
      </MenuItem>
    </React.Fragment>
  ));
}

/** The start of the app on every device: 消息, and the list of agents behind it. */
export function PrecisionMessageColumn({
  segment,
  onSegmentChange,
  search,
  searchesEverything = false,
  onOpenCommandPalette,
  create = [],
  more = [],
  withoutHeader = false,
  messages,
  welcome,
  agents,
  defaultCollapsedMap,
}: PrecisionMessageColumnProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const chats = segment === "chat";
  const only = create.length === 1 ? create[0] : null;
  return (
    <>
      {withoutHeader && chats ? null : (
        <ListHeader
          testId="messages"
          title={chats ? (isZh ? "消息" : "Messages") : isZh ? "智能体" : "Agents"}
          onBack={chats ? undefined : () => onSegmentChange("chat")}
          backLabel={isZh ? "返回消息" : "Back to messages"}
          search={
            searchesEverything
              ? undefined
              : {
                  label: chats
                    ? isZh
                      ? "搜索对话、智能体"
                      : "Search chats and agents"
                    : isZh
                      ? "搜索智能体"
                      : "Search agents",
                  query: search.query,
                  onQueryChange: search.setQuery,
                }
          }
        >
          {onOpenCommandPalette ? (
            <ListHeaderAction
              label={isZh ? "搜索" : "Search"}
              shortcut="⌘K"
              data-testid="precision-cmdk-trigger"
              onClick={onOpenCommandPalette}
            >
              <Search />
            </ListHeaderAction>
          ) : null}
          {only ? (
            <ListHeaderAction
              label={only.label}
              shortcut={only.shortcut}
              data-testid="messages-create"
              onClick={only.onSelect}
            >
              <Plus />
            </ListHeaderAction>
          ) : create.length > 1 ? (
            <Menu>
              <MenuTrigger
                render={
                  <ListHeaderAction
                    label={isZh ? "新建" : "Create"}
                    data-testid="messages-create"
                  />
                }
              >
                <Plus />
              </MenuTrigger>
              <MenuPopup align="end" className="w-48" data-testid="messages-create-menu">
                <CreateChoiceItems choices={create} />
              </MenuPopup>
            </Menu>
          ) : null}
          {more.length > 0 ? (
            <Menu>
              <MenuTrigger
                render={
                  <ListHeaderAction
                    label={isZh ? "新建别的" : "Create something else"}
                    data-testid="messages-more"
                  />
                }
              >
                <Ellipsis />
              </MenuTrigger>
              <MenuPopup align="end" className="w-48">
                <CreateChoiceItems choices={more} />
              </MenuPopup>
            </Menu>
          ) : null}
        </ListHeader>
      )}
      {chats && welcome ? (
        welcome
      ) : chats ? (
        <PrecisionMessageList
          {...messages}
          query={search.query}
          filter={search.filter}
          onFilterChange={search.setFilter}
          onShowAll={search.clear}
          defaultCollapsedMap={defaultCollapsedMap}
        />
      ) : (
        <PrecisionAgentList
          {...agents}
          query={search.query}
          defaultCollapsedMap={defaultCollapsedMap}
        />
      )}
    </>
  );
}
