// Small shared pieces for the draft-databases UI: button styles, a fixed
// popover that escapes scroll containers, and the external-link opener.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { createPortal } from "react-dom";

import {
  Button,
  Sheet as OdkSheet,
  SheetHeader,
  SheetPanel,
  SheetPopup,
  SheetTitle,
} from "@/components/odk-ui";
import { useI18n } from "@/lib/i18n";
import { colors, colorAlpha } from "@/lib/colors";
import { rem } from "@/lib/rem";
import {
  isExternalNavigableUrl,
  openExternalUrl,
} from "@/lib/openExternalUrl";

export const MONO = "var(--font-display)";

export function smallBtn(opts: { compact?: boolean; active?: boolean; danger?: boolean } = {}): CSSProperties {
  return {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    minHeight: opts.compact ? 36 : 26,
    minWidth: opts.compact ? 36 : undefined,
    padding: opts.compact ? "0 12px" : "0 8px",
    borderRadius: 4,
    border: `1px solid ${opts.active ? colorAlpha.accentLine : colors.line}`,
    background: opts.active ? colorAlpha.accentSoft : colors.bg2,
    color: opts.danger ? colors.err : opts.active ? colors.accent : colors.fg1,
    fontFamily: MONO,
    fontSize: rem(12),
    cursor: "pointer",
    whiteSpace: "nowrap",
    flexShrink: 0,
  };
}

export function fieldStyle(compact?: boolean): CSSProperties {
  return {
    height: compact ? 36 : 28,
    padding: "0 8px",
    borderRadius: 4,
    border: `1px solid ${colors.line}`,
    background: colors.bg0,
    color: colors.fg0,
    fontFamily: MONO,
    // 16px on touch keeps iOS from zooming into the field.
    fontSize: compact ? "16px" : rem(12.5),
    outline: "none",
    boxSizing: "border-box",
    minWidth: 0,
  };
}

/** Opens through the centralized external URL opener (Tauri system opener, then window.open). */
export function openExternalLink(url: string): void {
  openExternalUrl(url);
}

export function isLinkable(url: string): boolean {
  return isExternalNavigableUrl(url);
}

/** Fixed-position popover anchored under an element; closes on outside press, Esc or scroll. */
export function Popover({
  anchor,
  onClose,
  children,
  width = 240,
  testId,
}: {
  anchor: HTMLElement | null;
  onClose: () => void;
  children: ReactNode;
  width?: number;
  testId?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useLayoutEffect(() => {
    if (!anchor || !ref.current) return;
    const r = anchor.getBoundingClientRect();
    const h = ref.current.offsetHeight;
    const w = Math.min(width, window.innerWidth - 16);
    let top = r.bottom + 2;
    if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 2);
    const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
    setPos({ left, top });
  }, [anchor, width]);

  useEffect(() => {
    const onDown = (e: Event) => {
      if (ref.current && e.target instanceof Node && ref.current.contains(e.target)) return;
      closeRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
    };
    const onScroll = (e: Event) => {
      if (ref.current && e.target instanceof Node && ref.current.contains(e.target)) return;
      closeRef.current();
    };
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("touchstart", onDown, true);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("touchstart", onDown, true);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, []);

  return createPortal(
    <div
      ref={ref}
      data-testid={testId}
      style={{
        position: "fixed",
        left: pos?.left ?? -9999,
        top: pos?.top ?? -9999,
        width: Math.min(width, typeof window === "undefined" ? width : window.innerWidth - 16),
        maxHeight: "min(360px, 60vh)",
        overflowY: "auto",
        zIndex: 120,
        background: colors.bg1,
        border: `1px solid ${colors.line}`,
        borderRadius: 6,
        boxShadow: "0 8px 24px rgba(0,0,0,0.35)",
        color: colors.fg0,
        fontFamily: MONO,
        fontSize: rem(12.5),
        padding: 6,
      }}
    >
      {children}
    </div>,
    document.body,
  );
}

/** Modal bottom sheet used on phones for the filter/sort builder. */
export function Sheet({
  title,
  onClose,
  children,
  testId,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  testId?: string;
}) {
  const { locale } = useI18n();
  return (
    <OdkSheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetPopup
        side="bottom"
        showCloseButton={false}
        data-testid={testId}
        className="max-h-[80vh] rounded-t-[10px]"
        style={{ fontFamily: MONO }}
      >
        <SheetHeader className="flex-row items-center gap-2 px-3.5 pt-3.5 pb-2.5">
          <SheetTitle className="flex-1 text-[13px] font-semibold">
            {title}
          </SheetTitle>
          <Button type="button" size="sm" variant="outline" onClick={onClose}>
            {locale === "zh-CN" ? "完成" : "done"}
          </Button>
        </SheetHeader>
        <SheetPanel className="px-3.5 pt-0 pb-3.5">{children}</SheetPanel>
      </SheetPopup>
    </OdkSheet>
  );
}
