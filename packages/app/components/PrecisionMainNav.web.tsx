import React from "react";
import { MessageSquare, Monitor, Shapes, SquareCheckBig } from "lucide-react";
import { UnstyledAction } from "@/components/odk-ui";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { InboxCountBadge } from "./PrecisionInboxParts.web";
import type { PrecisionPrimaryView } from "./PrecisionDesktopShell.web";

export interface MainNavItem {
  id: "chat" | "tasks" | "docs" | "files";
  zh: string;
  en: string;
  Icon: React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }>;
}

/** The app's four pages, the same on phone, foldable and desktop. */
export const MAIN_NAV_ITEMS: readonly MainNavItem[] = [
  { id: "chat", zh: "消息", en: "Messages", Icon: MessageSquare },
  { id: "tasks", zh: "任务", en: "Tasks", Icon: SquareCheckBig },
  { id: "docs", zh: "产出", en: "Artifacts", Icon: Shapes },
  { id: "files", zh: "电脑", en: "Computer", Icon: Monitor },
];

/** 智能体 is part of 消息, so 消息 stays lit there. */
export function isMainNavActive(id: MainNavItem["id"], activeNav: PrecisionPrimaryView): boolean {
  return id === "chat" ? activeNav === "chat" || activeNav === "bots" : activeNav === id;
}

/** One page: an icon over its name. `dock` floats on the phone, `bar` is the foldable's. */
export function MainNavButton({
  item,
  active,
  badge = 0,
  onSelect,
  look,
}: {
  item: MainNavItem;
  active: boolean;
  badge?: number;
  onSelect: (id: MainNavItem["id"]) => void;
  look: "dock" | "bar" | "rail";
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const { id, Icon } = item;
  return (
    <UnstyledAction
      data-testid={`precision-nav-${id}`}
      data-active={active ? "true" : "false"}
      aria-current={active ? "page" : undefined}
      onClick={() => onSelect(id)}
      className={cn(
        "relative flex min-w-0 flex-col items-center justify-center font-medium leading-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        look === "dock" && "h-[50px] gap-1 rounded-full text-[11px]",
        look === "bar" && "h-[58px] flex-1 gap-[5px] text-[11.5px]",
        look === "rail" && "h-12 w-[54px] gap-1 rounded-xl text-[10.5px]",
        active && look !== "bar" && "bg-accent",
        active
          ? look === "bar"
            ? "text-brand"
            : "text-foreground"
          : "text-foreground-secondary hover:text-foreground",
        !active && look === "rail" && "hover:bg-accent",
      )}
    >
      <span className={cn("relative flex items-center justify-center", active && "text-brand")}>
        <Icon size={look === "rail" ? 18 : 20} strokeWidth={1.8} />
        <InboxCountBadge
          count={badge}
          data-testid={`precision-nav-${id}-badge`}
          aria-label={isZh ? `${badge} 个对话有新消息` : `${badge} chats need you`}
          className="absolute -top-1.5 left-[calc(100%-9px)] h-4 min-w-4 text-[10px]"
        />
      </span>
      <span className="max-w-full truncate">{isZh ? item.zh : item.en}</span>
    </UnstyledAction>
  );
}
