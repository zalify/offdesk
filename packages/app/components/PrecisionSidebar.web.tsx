import type { ReactNode } from "react";
import { AppSidebar, SidebarGlance } from "@/components/odk-ui";
import { useI18n } from "@/lib/i18n";
import type { ImInboxRow } from "@/lib/imInboxModel";
import { useImInboxList } from "@/lib/useImInboxList";
import { AgentFigure } from "./AgentFigure.web";
import { MAIN_NAV_ITEMS, isMainNavActive } from "./PrecisionMainNav.web";
import { CreateChoiceItems, type CreateChoice } from "./PrecisionMessageColumn.web";
import { chatToolOf, type PrecisionMessageListProps } from "./PrecisionMessageList.web";
import type { PrecisionPrimaryView } from "./PrecisionDesktopShell.web";

/** In the Hub's settings, so it is the same on every computer. Folded until someone opens it. */
export const SIDEBAR_OPEN_PREF_KEY = "offdesk:sidebar-open";

/** What the folded sidebar keeps in sight: whoever waits for the person first, then who works. */
export function glanceRows(rows: readonly ImInboxRow[]): ImInboxRow[] {
  return rows
    .filter((row) => row.kind === "thread" && (row.needsApproval || row.working))
    .sort(
      (a, b) =>
        Number(b.needsApproval) - Number(a.needsApproval) || b.lastActivityMs - a.lastActivityMs,
    );
}

/** The desktop's way around: the space, 新对话, the four pages, and the chats while it is open. */
export function PrecisionSidebar({
  folded,
  onFoldedChange,
  activeNav,
  onSelectNav,
  waitingCount,
  accountMenu,
  onNewChat,
  createMore,
  onOpenCommandPalette,
  computer,
  onOpenSettings,
  chats,
  dragStyle,
  noDragStyle,
  children,
}: {
  folded: boolean;
  onFoldedChange: (folded: boolean) => void;
  activeNav: PrecisionPrimaryView;
  onSelectNav: (nav: PrecisionPrimaryView) => void;
  /** Conversations that wait for the person, on 消息. */
  waitingCount: number;
  /** The avatar, with the spaces, settings and feedback behind it. */
  accountMenu: ReactNode;
  onNewChat?: () => void;
  /** What else can be made. */
  createMore: readonly CreateChoice[];
  /** Not given where the window's own bar has the search. */
  onOpenCommandPalette?: () => void;
  computer: { name: string; online: boolean; onOpen?: () => void } | null;
  onOpenSettings: () => void;
  chats: PrecisionMessageListProps;
  dragStyle?: React.CSSProperties;
  noDragStyle?: React.CSSProperties;
  /** The message list, while open. */
  children?: ReactNode;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  return (
    <AppSidebar
      testId="precision-sidebar"
      label={isZh ? "主导航栏" : "Primary navigation"}
      folded={folded}
      onFoldedChange={onFoldedChange}
      dragStyle={dragStyle}
      noDragStyle={noDragStyle}
      account={accountMenu}
      search={
        onOpenCommandPalette
          ? {
              label: isZh ? "搜索" : "Search",
              shortcut: "⌘K",
              testId: "precision-cmdk-trigger",
              onOpen: onOpenCommandPalette,
            }
          : undefined
      }
      create={
        onNewChat
          ? {
              label: isZh ? "新对话" : "New chat",
              shortcut: "⌘N",
              testId: "sidebar-new-chat",
              onCreate: onNewChat,
              more: createMore.length > 0 ? <CreateChoiceItems choices={createMore} /> : undefined,
              moreLabel: isZh ? "新建别的" : "Create something else",
            }
          : undefined
      }
      items={MAIN_NAV_ITEMS.map(({ id, zh, en, Icon }) => ({
        id,
        label: isZh ? zh : en,
        icon: <Icon />,
        count: id === "chat" ? waitingCount : 0,
        countLabel: isZh ? `${waitingCount} 个对话有新消息` : `${waitingCount} chats need you`,
        testId: `precision-nav-${id}`,
      }))}
      value={MAIN_NAV_ITEMS.find((item) => isMainNavActive(item.id, activeNav))?.id ?? null}
      onSelect={onSelectNav}
      glances={
        folded && activeNav !== "chat" && activeNav !== "bots" ? <Glances {...chats} /> : null
      }
      computer={computer}
      settings={{
        label: isZh ? "设置" : "Settings",
        current: activeNav === "settings",
        testId: "sidebar-settings",
        onOpen: onOpenSettings,
      }}
    >
      {children}
    </AppSidebar>
  );
}

const NO_GROUPS: NonNullable<PrecisionMessageListProps["botGroups"]> = [];

function Glances({
  loading,
  threads,
  agents,
  pinnedThreadIds,
  threadLiveActivityById,
  onSelectThread,
}: PrecisionMessageListProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const { all } = useImInboxList({
    threads,
    agents,
    botGroups: NO_GROUPS,
    pinnedThreadIds,
    threadLiveActivityById,
    filter: "all",
    query: "",
    isZh,
  });
  const rows = glanceRows(all);
  if (loading || rows.length === 0) return null;
  return (
    <div
      data-testid="sidebar-glances"
      role="group"
      aria-label={isZh ? "在等你和在忙的对话" : "Chats waiting or working"}
      className="mt-2 flex w-full shrink-0 flex-col items-center gap-[7px] pb-2 before:mb-1 before:h-px before:w-10 before:shrink-0 before:bg-border"
    >
      {rows.map((row) => (
        <SidebarGlance
          key={row.id}
          testId={`sidebar-glance-${row.id}`}
          label={[row.title, row.preview || row.statusLabel].filter(Boolean).join(isZh ? "，" : ", ")}
          asking={row.needsApproval}
          picture={
            <AgentFigure
              agent={row.agent}
              tool={chatToolOf(row.thread)}
              pose={row.needsApproval ? "asking" : "working"}
            />
          }
          onOpen={() => {
            if (row.thread) onSelectThread(row.thread, row.agent ?? null);
          }}
        />
      ))}
    </div>
  );
}
