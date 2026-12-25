import React, { useCallback, useState } from "react";
import { ListFilter, Plus, Search } from "lucide-react";
import {
  ListHeader,
  ListHeaderAction,
  ListSegments,
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
} from "@/components/odk-ui";
import { useI18n } from "@/lib/i18n";
import type { ImInboxCollapsedMap } from "@/lib/imInboxFolders";
import { PrecisionAgentList, type PrecisionAgentListProps } from "./PrecisionAgentList.web";
import { PrecisionMessageList, type PrecisionMessageListProps } from "./PrecisionMessageList.web";

export type MessageSegment = "chat" | "bots";

/** What is typed over the lists. The shell keeps it, so coming back from a chat shows it again. */
export interface MessageSearch {
  query: string;
  unreadOnly: boolean;
  setQuery: (next: string) => void;
  setUnreadOnly: (next: boolean) => void;
  clear: () => void;
}

export function useMessageSearch(): MessageSearch {
  const [query, setQuery] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const clear = useCallback(() => {
    setQuery("");
    setUnreadOnly(false);
  }, []);
  return { query, unreadOnly, setQuery, setUnreadOnly, clear };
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
  create: readonly CreateChoice[];
  messages: Omit<PrecisionMessageListProps, "query" | "unreadOnly" | "onShowAll">;
  /** In place of 消息 while there is nothing at all: how to begin. */
  welcome?: React.ReactNode;
  agents: Omit<PrecisionAgentListProps, "query">;
  defaultCollapsedMap?: ImInboxCollapsedMap;
}

/** The start of the app on every device: 消息 and 智能体, under one row. */
export function PrecisionMessageColumn({
  segment,
  onSegmentChange,
  search,
  searchesEverything = false,
  onOpenCommandPalette,
  create,
  messages,
  welcome,
  agents,
  defaultCollapsedMap,
}: PrecisionMessageColumnProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const chats = segment === "chat";
  const unreadLabel = isZh ? "只看未读" : "Unread only";
  const only = create.length === 1 ? create[0] : null;
  return (
    <>
      <ListHeader
        testId="messages"
        title={
          <ListSegments
            label={isZh ? "消息和智能体" : "Messages and agents"}
            testId="messages"
            items={[
              { id: "chat", label: isZh ? "消息" : "Messages" },
              { id: "bots", label: isZh ? "智能体" : "Agents" },
            ]}
            value={segment}
            onChange={onSegmentChange}
          />
        }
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
                filter: chats
                  ? { label: unreadLabel, on: search.unreadOnly, onChange: search.setUnreadOnly }
                  : undefined,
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
        {searchesEverything && chats ? (
          <ListHeaderAction
            label={unreadLabel}
            active={search.unreadOnly}
            aria-pressed={search.unreadOnly}
            data-testid="messages-unread-only"
            onClick={() => search.setUnreadOnly(!search.unreadOnly)}
          >
            <ListFilter />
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
              {create.map((choice) => (
                <React.Fragment key={choice.id}>
                  {choice.apart ? <MenuSeparator /> : null}
                  <MenuItem data-testid={`messages-create-${choice.id}`} onClick={choice.onSelect}>
                    {choice.icon}
                    <span>{choice.label}</span>
                    {choice.shortcut ? <MenuShortcut>{choice.shortcut}</MenuShortcut> : null}
                  </MenuItem>
                </React.Fragment>
              ))}
            </MenuPopup>
          </Menu>
        ) : null}
      </ListHeader>
      {chats && welcome ? (
        welcome
      ) : chats ? (
        <PrecisionMessageList
          {...messages}
          query={search.query}
          unreadOnly={search.unreadOnly}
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
