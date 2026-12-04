// The phone's Needs-you: a full-screen list with the same cards as the desktop popover,
// answerable in place, a Space toggle, and the entry to the (readable) ledger.

import { useEffect } from "react";
import type { SpaceInfo, TerminalInfo } from "@offdesk/shared";
import { ArrowLeft, BookOpen } from "lucide-react";

import { colors } from "@/lib/colors";
import { openLedger } from "@/lib/botsStore";
import { rem } from "@/lib/rem";
import { useNeedsYou } from "@/lib/useNeedsYou";
import { NeedsYouCardList } from "./NeedsYouCards.web";

const TOUCH = { minHeight: 44, minWidth: 44 } as const;

export function MobileNeedsYouPanel({
  terminals,
  deviceId,
  spaces,
  activeSpaceId,
  onOpenTerminal,
  onClose,
}: {
  terminals: TerminalInfo[];
  deviceId: string | null;
  spaces: SpaceInfo[];
  activeSpaceId: string | null;
  onOpenTerminal: (terminal: TerminalInfo) => void;
  onClose: () => void;
}) {
  const { items, allSpaces, setAllSpaces, drafts, setDraft, busyId, error, refresh, sendReply } =
    useNeedsYou({ terminals, deviceId, activeSpaceId });
  const spaceName = activeSpaceId ? spaces.find((s) => s.id === activeSpaceId)?.name ?? "Space" : "Default";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      data-testid="mobile-needs-you-panel"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 60,
        display: "flex",
        flexDirection: "column",
        background: colors.bg1,
        color: colors.fg0,
        fontFamily: "var(--font-sans)",
        paddingTop: "env(safe-area-inset-top)",
        paddingBottom: "env(safe-area-inset-bottom)",
        boxSizing: "border-box",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          padding: "6px 8px",
          borderBottom: `1px solid ${colors.lineSoft}`,
          flexShrink: 0,
        }}
      >
        <button
          type="button"
          data-testid="mobile-needs-you-back"
          aria-label="返回"
          className="odk-text-btn odk-text-btn--square"
          onClick={onClose}
          style={TOUCH}
        >
          <ArrowLeft size={18} aria-hidden />
        </button>
        <span style={{ flex: 1, minWidth: 0, fontWeight: 600, fontSize: rem(15) }}>
          Needs you ({items.length})
        </span>
        <button
          type="button"
          data-testid="mobile-needs-you-space-toggle"
          aria-pressed={allSpaces}
          className="odk-status-btn odk-status-btn--quiet"
          onClick={() => setAllSpaces((v) => !v)}
          style={{ ...TOUCH, textTransform: "none", maxWidth: 150, overflow: "hidden", textOverflow: "ellipsis" }}
        >
          {allSpaces ? "全部 Space" : `当前 Space：${spaceName}`}
        </button>
        <button
          type="button"
          data-testid="mobile-ledger-open"
          aria-label="打开账本"
          className="odk-status-btn"
          onClick={() => openLedger()}
          style={{ ...TOUCH, display: "inline-flex", alignItems: "center", gap: 4 }}
        >
          <BookOpen size={16} aria-hidden />
          账本
        </button>
      </div>

      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: 12, WebkitOverflowScrolling: "touch" }}>
        {error ? (
          <div role="alert" style={{ fontSize: rem(12), color: colors.err, marginBottom: 8 }}>
            {error}
          </div>
        ) : null}
        {items.length === 0 ? (
          <div data-testid="mobile-needs-you-empty" style={{ fontSize: rem(13), opacity: 0.7, padding: "12px 0" }}>
            现在没有等你处理的事。
          </div>
        ) : (
          <NeedsYouCardList
            items={items}
            terminals={terminals}
            drafts={drafts}
            busyId={busyId}
            touch
            onDraft={setDraft}
            onReply={(item, opts) => void sendReply(item, opts)}
            onOpenLedgerItem={(item) => openLedger({ botId: item.bot_id, itemId: item.item_id })}
            onOpenTerminal={(terminal) => {
              onClose();
              onOpenTerminal(terminal);
            }}
          />
        )}
        <button
          type="button"
          className="odk-status-btn odk-status-btn--quiet"
          onClick={() => void refresh()}
          style={{ ...TOUCH, marginTop: 8 }}
        >
          refresh
        </button>
      </div>
    </div>
  );
}
