"use client";

import React, {  } from "react";
import { useI18n } from "@/lib/i18n";
import { MAIN_NAV_ITEMS, MainNavButton, isMainNavActive } from "./PrecisionMainNav.web";
import type { PrecisionPrimaryView } from "./PrecisionDesktopShell.web";

export interface PrecisionFeishuRailProps {
  tauriDesktop: boolean;
  dragRegionStyle?: React.CSSProperties;
  noDragRegionStyle?: React.CSSProperties;
  activeNav: PrecisionPrimaryView;
  onSelectNav: (nav: PrecisionPrimaryView) => void;
  /** Conversations that wait for the user, on 消息. */
  unreadAttentionCount: number;
  /** The avatar at the top, with the spaces, settings and feedback behind it. */
  accountMenu: React.ReactNode;
}

/**
 * Column 1 of the desktop shell: the avatar and the four pages. Tapping 消息 while it
 * shows goes to the next conversation that waits for the user.
 */
export function PrecisionFeishuRail({
  tauriDesktop,
  dragRegionStyle,
  noDragRegionStyle,
  activeNav,
  onSelectNav,
  unreadAttentionCount,
  accountMenu,
}: PrecisionFeishuRailProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  return (
    <aside
      className="box-border flex h-full w-[60px] shrink-0 flex-col items-center gap-2 border-r border-border-outline/80 bg-sidebar py-2 select-none"
      style={dragRegionStyle}
      data-tauri-drag-region={tauriDesktop ? true : undefined}
      data-testid="precision-feishu-rail"
      aria-label={isZh ? "主导航栏" : "Primary navigation"}
    >
      <div style={noDragRegionStyle}>{accountMenu}</div>
      <nav
        className="flex flex-col items-center gap-1.5"
        style={noDragRegionStyle}
        aria-label={isZh ? "页面" : "Pages"}
      >
        {MAIN_NAV_ITEMS.map((item) => (
          <MainNavButton
            key={item.id}
            item={item}
            active={isMainNavActive(item.id, activeNav)}
            badge={item.id === "chat" ? unreadAttentionCount : 0}
            onSelect={onSelectNav}
            look="rail"
          />
        ))}
      </nav>
    </aside>
  );
}
