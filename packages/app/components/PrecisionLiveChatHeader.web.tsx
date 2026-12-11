import React, { useEffect, useState } from "react";
import { PanelRight, Pencil, SlidersHorizontal, Terminal } from "lucide-react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { isTauri, isTauriMobile } from "@/lib/platform";
import type {
  PrecisionAgentMember,
  PrecisionStageTab,
} from "./PrecisionDesktopShell.web";
import {
  ConversationAgentLogo,
  cleanConversationTitle,
  resolveConversationAgent,
} from "./PrecisionAgentIcon.web";
import { Button, Input } from "./ui";

export interface PrecisionLiveChatHeaderProps {
  activeThread: LocalAgentTaskRecord | null;
  activeAgent: PrecisionAgentMember | null;
  displayRef: string;
  dotVariant: string;
  stageOpen: boolean;
  hideHeader: boolean;
  onSelectStageTab: (tab: PrecisionStageTab) => void;
  onToggleStage: () => void;
  onRenameThread?: (record: LocalAgentTaskRecord, nextTitle: string) => void;
}

const DOT_BG: Record<string, string> = {
  run: "bg-brand",
  wa: "bg-warning",
  ok: "bg-success",
  err: "bg-danger",
  idle: "bg-foreground-muted",
};

/**
 * Pure Coss UI chat header (48px muted frame header) + 40px flush session context strip.
 */
export function PrecisionLiveChatHeader({
  activeThread,
  activeAgent,
  displayRef,
  dotVariant,
  stageOpen,
  hideHeader,
  onSelectStageTab,
  onToggleStage,
  onRenameThread,
}: PrecisionLiveChatHeaderProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const tauriDesktop = isTauri() && !isTauriMobile();
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");

  useEffect(() => {
    setEditingTitle(false);
  }, [activeThread?.id]);

  const startEditingTitle = () => {
    if (!activeThread || !onRenameThread) return;
    setTitleDraft(activeThread.title);
    setEditingTitle(true);
  };

  const commitTitle = () => {
    if (!activeThread || !onRenameThread) {
      setEditingTitle(false);
      return;
    }
    const next = titleDraft.trim();
    setEditingTitle(false);
    if (next && next !== activeThread.title) {
      onRenameThread(activeThread, next);
    }
  };

  return (
    <>
      {!hideHeader ? (
        <div
          data-tauri-drag-region={tauriDesktop ? true : undefined}
          className="flex h-12 shrink-0 select-none items-center justify-between gap-2 px-4"
          style={
            tauriDesktop
              ? ({ WebkitAppRegion: "drag" } as React.CSSProperties)
              : undefined
          }
        >
          <div className="flex min-w-0 items-center gap-2">
            {activeAgent ? (
              <>
                <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] bg-brand-soft text-xs font-semibold text-brand">
                  {(activeAgent.name.trim()[0] ?? "A").toUpperCase()}
                </span>
                <span className="shrink-0 text-sm font-semibold text-foreground">
                  {activeAgent.name}
                </span>
                {activeAgent.role ? (
                  <span className="truncate text-[12.5px] text-foreground-muted">
                    · {activeAgent.role}
                  </span>
                ) : null}
              </>
            ) : (
              <>
                {activeThread ? (
                  <ConversationAgentLogo
                    agent={resolveConversationAgent(activeThread)}
                    size={15}
                  />
                ) : (
                  <span
                    className={cn(
                      "h-1.5 w-1.5 shrink-0 rounded-full",
                      DOT_BG[dotVariant] ?? DOT_BG.idle,
                    )}
                    aria-hidden="true"
                  />
                )}
                <span className="shrink-0 font-mono text-xs font-semibold text-foreground-secondary">
                  {displayRef}
                </span>
                {editingTitle && activeThread ? (
                  <Input
                    value={titleDraft}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onBlur={commitTitle}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        commitTitle();
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        setEditingTitle(false);
                      }
                    }}
                    autoFocus
                    style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                    className="h-7 max-w-[260px] text-sm font-semibold"
                    data-testid="precision-header-rename-input"
                  />
                ) : (
                  <div
                    className="group/title flex min-w-0 items-center gap-1.5"
                    style={
                      onRenameThread && activeThread
                        ? ({ WebkitAppRegion: "no-drag" } as React.CSSProperties)
                        : undefined
                    }
                  >
                    <span
                      onDoubleClick={startEditingTitle}
                      title={
                        onRenameThread && activeThread
                          ? isZh
                            ? "双击修改对话标题"
                            : "Double-click to rename"
                          : activeThread?.title
                      }
                      className="truncate text-sm font-semibold text-foreground"
                    >
                      {activeThread
                        ? cleanConversationTitle(activeThread.title)
                        : isZh
                          ? "新建对话"
                          : "Start a new chat"}
                    </span>
                    {onRenameThread && activeThread ? (
                      <button
                        type="button"
                        onClick={startEditingTitle}
                        title={isZh ? "修改对话标题" : "Rename conversation"}
                        aria-label={isZh ? "修改对话标题" : "Rename conversation"}
                        data-testid="precision-header-rename-btn"
                        className="inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded border-0 bg-transparent text-foreground-muted opacity-0 transition-opacity hover:bg-surface-hover/60 hover:text-foreground group-hover/title:opacity-100 focus-visible:opacity-100"
                      >
                        <Pencil size={12} strokeWidth={1.8} />
                      </button>
                    ) : null}
                  </div>
                )}
              </>
            )}
          </div>

          <div
            className="inline-flex shrink-0 items-center gap-1.5"
            style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
          >
            {activeAgent ? (
              <Button
                variant="outline"
                size="sm"
                data-testid="precision-agent-dossier-btn"
                onClick={() => onSelectStageTab("agent")}
                style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
                title={
                  isZh ? "打开人设、规则与记忆" : "Open Soul, Rules & Memory"
                }
              >
                <SlidersHorizontal size={13} strokeWidth={1.8} />
                <span>{isZh ? "调教与记忆" : "Profile"}</span>
              </Button>
            ) : null}

            {!stageOpen ? (
              <Button
                variant="outline"
                size="icon-sm"
                data-testid="precision-stage-expand"
                onClick={onToggleStage}
                aria-label={isZh ? "展开右侧工具面板" : "Open stage panel"}
                title={
                  isZh
                    ? "展开画布 / 文档 / 文件 / 终端"
                    : "Open Canvas / Doc / Files / Terminal"
                }
                style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
              >
                <PanelRight size={15} strokeWidth={1.75} />
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}

export function PrecisionSessionContextStrip({
  activeThread,
  onSelectStageTab,
}: {
  activeThread: LocalAgentTaskRecord;
  onSelectStageTab: (tab: PrecisionStageTab) => void;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

  return (
    <div className="box-border flex h-10 shrink-0 items-center justify-between gap-2.5 border-b border-border-outline bg-surface px-4 text-[12.5px] leading-[18px] text-foreground-secondary">
      <div className="flex min-w-0 items-center gap-2 overflow-hidden">
        <span className="shrink-0 font-mono text-[11px] text-foreground-secondary">
          {activeThread.agentKind}
        </span>
        <span className="shrink-0 text-foreground-muted">·</span>
        <span className="min-w-0 truncate font-mono text-xs text-foreground-muted">
          {activeThread.machineId}
          {activeThread.cwd ? ` ${activeThread.cwd}` : ""}
        </span>
      </div>

      <button
        type="button"
        onClick={() => onSelectStageTab("terminal")}
        className="inline-flex shrink-0 cursor-pointer items-center gap-1 border-0 bg-transparent p-0 font-sans text-xs font-medium text-brand hover:underline"
      >
        <Terminal size={13} strokeWidth={1.8} />
        <span>{isZh ? "终端" : "Terminal"}</span>
      </button>
    </div>
  );
}
