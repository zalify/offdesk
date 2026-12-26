import React, { useEffect, useMemo } from "react";
import { ArrowLeft, Bot, Maximize2, X } from "lucide-react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { Badge, Button, IconButton } from "@/components/odk-ui";
import { cn } from "@/lib/cn";
import { AgentPortrait } from "./AgentPortrait.web";
import {
  cleanConversationTitle,
  ConversationAgentLogo,
  resolveConversationAgent,
} from "./PrecisionAgentIcon.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

export interface PrecisionStackedChatDrawerProps {
  stack: readonly string[];
  records: readonly LocalAgentTaskRecord[];
  chatAgentOf: (thread: LocalAgentTaskRecord) => PrecisionAgentMember | null;
  renderStackedChat: (thread: LocalAgentTaskRecord) => React.ReactNode;
  onPop: () => void;
  onPopToIndex: (index: number) => void;
  onCloseAll: () => void;
  onExpandToMain: (threadId: string) => void;
  isZh: boolean;
}

const LAYER_OFFSET_PX = 28;
const LAYER_INSET_Y_PX = 10;

export function PrecisionStackedChatDrawer({
  stack,
  records,
  chatAgentOf,
  renderStackedChat,
  onPop,
  onPopToIndex,
  onCloseAll,
  onExpandToMain,
  isZh,
}: PrecisionStackedChatDrawerProps) {
  const byId = useMemo(
    () => new Map(records.map((r) => [r.id, r] as const)),
    [records],
  );

  const layers = useMemo(() => {
    const out: Array<{
      id: string;
      thread: LocalAgentTaskRecord;
      agent: PrecisionAgentMember | null;
      title: string;
      handle: string | null;
    }> = [];
    for (const id of stack) {
      const thread = byId.get(id);
      if (!thread) continue;
      const agent = chatAgentOf(thread);
      const title =
        agent?.name ||
        cleanConversationTitle(thread.title, isZh ? "会话" : "Chat");
      const handle = agent?.handle ? `@${agent.handle.replace(/^@/, "")}` : null;
      out.push({ id, thread, agent, title, handle });
    }
    return out;
  }, [byId, chatAgentOf, isZh, stack]);

  useEffect(() => {
    if (layers.length === 0) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // Only pop when focus is not inside another nested modal dialog above us.
      const active = document.activeElement as HTMLElement | null;
      if (active?.closest('[role="dialog"][data-stacked-chat-layer!="true"]')) {
        return;
      }
      event.preventDefault();
      onPop();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [layers.length, onPop]);

  if (layers.length === 0) return null;

  const total = layers.length;

  return (
    <div
      data-testid="precision-stacked-chat-drawer"
      className="fixed inset-0 z-50 flex justify-end"
      role="presentation"
    >
      {/* Backdrop: click outside pops the topmost sheet */}
      <div
        data-testid="stacked-chat-backdrop"
        className="fixed inset-0 bg-black/25 backdrop-blur-[1px] transition-opacity dark:bg-black/45"
        onClick={onPop}
        aria-hidden="true"
      />

      {layers.map((layer, idx) => {
        const depthFromTop = total - 1 - idx;
        const isTop = depthFromTop === 0;
        const prevLayer = idx > 0 ? layers[idx - 1] : null;
        const rightOffset = depthFromTop * LAYER_OFFSET_PX;
        const verticalInset = depthFromTop * LAYER_INSET_Y_PX;

        return (
          <section
            key={layer.id}
            role="dialog"
            aria-modal={isTop}
            aria-label={layer.title}
            data-stacked-chat-layer="true"
            data-stacked-chat-depth={idx}
            data-testid={isTop ? "stacked-chat-top-sheet" : `stacked-chat-sheet-${idx}`}
            style={{
              zIndex: 51 + idx,
              right: isTop ? 0 : undefined,
              ...(depthFromTop > 0
                ? {
                    right: `${rightOffset}px`,
                    top: `${verticalInset}px`,
                    bottom: `${verticalInset}px`,
                  }
                : undefined),
            }}
            className={cn(
              "fixed inset-y-0 right-0 flex w-full flex-col overflow-hidden bg-background-secondary text-foreground shadow-2xl transition-all duration-200 ease-out",
              "sm:w-[min(780px,calc(100vw-56px))] sm:rounded-l-2xl sm:border-l sm:border-border",
              !isTop && "hidden sm:flex sm:rounded-l-2xl sm:border sm:border-border/80",
            )}
          >
            {/* Header */}
            <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border bg-surface px-3">
              <div className="flex min-w-0 items-center gap-2">
                <IconButton
                  size="icon-sm"
                  variant="ghost"
                  data-testid="stacked-chat-back"
                  aria-label={
                    prevLayer
                      ? isZh
                        ? `返回「${prevLayer.title}」`
                        : `Back to ${prevLayer.title}`
                      : isZh
                        ? "返回原会话"
                        : "Back to conversation"
                  }
                  title={
                    prevLayer
                      ? isZh
                        ? `返回「${prevLayer.title}」`
                        : `Back to ${prevLayer.title}`
                      : isZh
                        ? "返回原会话"
                        : "Back to conversation"
                  }
                  onClick={onPop}
                  className={cn(!prevLayer && "sm:hidden")}
                >
                  <ArrowLeft size={16} />
                </IconButton>

                {prevLayer ? (
                  <button
                    type="button"
                    onClick={onPop}
                    className="hidden items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-foreground-muted transition-colors hover:bg-surface-hover hover:text-foreground sm:inline-flex"
                    title={
                      isZh
                        ? `返回上一层「${prevLayer.title}」`
                        : `Back to ${prevLayer.title}`
                    }
                  >
                    <span className="max-w-[100px] truncate">{prevLayer.title}</span>
                    <span aria-hidden="true">/</span>
                  </button>
                ) : null}

                <div className="flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-full bg-surface-hover">
                  {layer.agent ? (
                    <AgentPortrait agent={layer.agent} mood="static" />
                  ) : layer.thread ? (
                    <ConversationAgentLogo
                      agent={resolveConversationAgent({
                        agentKind: layer.thread.agentKind,
                        title: layer.thread.title,
                      })}
                      size={14}
                    />
                  ) : (
                    <Bot size={14} className="text-foreground-secondary" />
                  )}
                </div>

                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate text-sm font-medium text-foreground">
                    {layer.title}
                  </span>
                  {layer.handle ? (
                    <span className="hidden truncate text-xs text-foreground-muted sm:inline">
                      {layer.handle}
                    </span>
                  ) : null}
                  {total > 1 ? (
                    <Badge variant="outline" className="shrink-0 text-[10px]">
                      {idx + 1}/{total}
                    </Badge>
                  ) : null}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <Button
                  size="sm"
                  variant="ghost"
                  data-testid="stacked-chat-expand"
                  className="h-7 gap-1 px-2 text-xs text-foreground-secondary hover:text-foreground"
                  onClick={() => onExpandToMain(layer.id)}
                  title={isZh ? "在主窗口打开此会话" : "Open in main view"}
                >
                  <Maximize2 size={13} />
                  <span className="hidden sm:inline">
                    {isZh ? "主窗口打开" : "Open main"}
                  </span>
                </Button>
                <IconButton
                  size="icon-sm"
                  variant="ghost"
                  data-testid="stacked-chat-close"
                  aria-label={isZh ? "关闭堆叠窗口" : "Close drawer"}
                  title={isZh ? "关闭堆叠窗口 (Esc)" : "Close drawer (Esc)"}
                  onClick={onCloseAll}
                >
                  <X size={16} />
                </IconButton>
              </div>
            </header>

            {/* Body */}
            <div className="relative flex min-h-0 flex-1 flex-col">
              {renderStackedChat(layer.thread)}

              {/* Dim + click-to-focus overlay for buried layers peeking out on the left */}
              {!isTop ? (
                <button
                  type="button"
                  data-testid={`stacked-chat-focus-${idx}`}
                  aria-label={
                    isZh
                      ? `切回堆叠会话「${layer.title}」`
                      : `Return to stacked chat ${layer.title}`
                  }
                  onClick={() => onPopToIndex(idx)}
                  className="absolute inset-0 z-20 cursor-pointer bg-background/45 transition-colors hover:bg-background/25"
                />
              ) : null}
            </div>
          </section>
        );
      })}
    </div>
  );
}
