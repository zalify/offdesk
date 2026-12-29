import React, { useEffect, useRef, useState } from "react";
import { FileText, Frame, Square, Table2 } from "lucide-react";
import { cn } from "@/lib/cn";
import type { ChatArtifactItem } from "@/lib/chatArtifacts";
import { chatBubbleFullTime, chatBubbleTimeLabel } from "@/lib/chatTimeLabel";
import { formatInboxTime } from "@/lib/imInboxModel";
import { OPEN_ARTIFACT_TYPES } from "@/lib/openArtifactsApi";
import { formatToolGroupDuration } from "@/lib/toolDurationSummary";
import { ChatOutput, ChatOutputs, Spinner } from "@/components/odk-ui";
import { OpenArtifactTypeIcon } from "./OpenArtifactTypeIcon.web";

/** The time, centered, where the conversation picked up again after a pause. */
export function ChatTimeBreak({ atMs, isZh }: { atMs: number; isZh: boolean }) {
  return (
    <div
      data-testid="precision-chat-time"
      title={chatBubbleFullTime(atMs, isZh)}
      className="flex justify-center text-tiny tabular-nums text-muted-foreground"
    >
      {chatBubbleTimeLabel(atMs, isZh)}
    </div>
  );
}

const ITS_OWN_TAP = "a, button, input, textarea, img, video, summary, [role='button']";

/**
 * A message with a quiet timestamp always visible underneath it, plus optional
 * per-message actions (e.g. Rewind / Improve) that stay out of the way until asked
 * for: on desktop they fade in beside the time on hover without shifting layout;
 * on touch screens a tap on the message reveals them and another hides them (a long
 * press still selects text).
 */
export function ChatMessage({
  align,
  time,
  timeTitle,
  actions,
  pinned = false,
  children,
}: {
  align: "start" | "end";
  time?: string;
  timeTitle?: string;
  actions?: React.ReactNode;
  /** Keep actions in view, e.g. while an action runs. */
  pinned?: boolean;
  children: React.ReactNode;
}) {
  const [tapped, setTapped] = useState(false);
  const pointerRef = useRef("");
  const shown = tapped || pinned;
  const hasActions = Boolean(actions);
  const hasFooter = Boolean(time || hasActions);
  return (
    <div
      data-slot="chat-message"
      className={cn(
        "group/msg relative flex w-full min-w-0 flex-col gap-1",
        align === "end" ? "items-end" : "items-start",
      )}
      onPointerDown={(e) => {
        pointerRef.current = e.pointerType;
      }}
      onClick={(e) => {
        if (!hasActions || e.defaultPrevented) return;
        // A trackpad on a tablet taps too: there is no hover style to show them there
        const mouse = pointerRef.current !== "touch" && !window.matchMedia("(pointer: coarse)").matches;
        if (mouse) return;
        if ((e.target as Element).closest(ITS_OWN_TAP)) return;
        if (window.getSelection()?.toString()) return;
        setTapped((v) => !v);
      }}
    >
      {children}
      {hasFooter ? (
        time ? (
          <div
            className={cn(
              "flex min-h-5 items-center gap-1.5 text-tiny text-muted-foreground",
              align === "end" && "flex-row-reverse",
            )}
          >
            <span
              data-slot="chat-message-time"
              className="select-none whitespace-nowrap px-0.5 tabular-nums"
              title={timeTitle}
            >
              {time}
            </span>
            {hasActions ? (
              <div
                data-slot="chat-message-meta"
                data-shown={shown ? "" : undefined}
                className={cn(
                  "flex items-center gap-1 text-tiny text-foreground-muted",
                  align === "end" && "flex-row-reverse",
                  shown
                    ? "min-h-6"
                    : "pointer-events-none pointer-coarse:hidden opacity-0 transition-opacity duration-100 group-focus-within/msg:pointer-events-auto group-focus-within/msg:opacity-100 group-hover/msg:pointer-events-auto group-hover/msg:opacity-100",
                )}
              >
                {actions}
              </div>
            ) : null}
          </div>
        ) : (
          <div
            data-slot="chat-message-meta"
            data-shown={shown ? "" : undefined}
            className={cn(
              "flex items-center gap-1.5 text-tiny text-foreground-muted",
              align === "end" && "flex-row-reverse",
              shown
                ? "min-h-6"
                : "pointer-events-none pointer-coarse:hidden absolute top-full z-10 h-5 opacity-0 transition-opacity duration-100 group-focus-within/msg:pointer-events-auto group-focus-within/msg:opacity-100 group-hover/msg:pointer-events-auto group-hover/msg:opacity-100",
            )}
          >
            {actions}
          </div>
        )
      ) : null}
    </div>
  );
}

/** How long it has been, counting. */
export function Elapsed({ startedAtMs, isZh }: { startedAtMs: number; isZh: boolean }) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [startedAtMs]);
  return (
    <span className="shrink-0 tabular-nums">
      {formatToolGroupDuration(Math.max(1000, nowMs - startedAtMs), isZh)}
    </span>
  );
}

const LINE = "flex max-w-full min-w-0 items-center gap-2 py-0.5 text-sub";

/** The person's own message on its way, as the last line on their side. */
export function ChatSendingLine({ isZh }: { isZh: boolean }) {
  return (
    <div data-testid="chat-sending" className={cn(LINE, "self-end text-foreground-muted")}>
      <Spinner className="size-3.5 shrink-0" />
      <span>{isZh ? "正在发送…" : "Sending…"}</span>
    </div>
  );
}

export function ChatStoppedLine({ atMs, isZh }: { atMs: number; isZh: boolean }) {
  return (
    <div
      data-testid="coss-agent-stopped"
      title={chatBubbleFullTime(atMs, isZh)}
      className={cn(LINE, "text-foreground-muted")}
    >
      <Square size={11} aria-hidden="true" className="mx-px shrink-0 fill-current" />
      <span>{isZh ? "已停止" : "Stopped"}</span>
      <span aria-hidden="true">·</span>
      <span className="tabular-nums">{chatBubbleTimeLabel(atMs, isZh)}</span>
    </div>
  );
}

function artifactKindLabel(item: ChatArtifactItem, isZh: boolean): string {
  if (item.kind === "open-artifact") {
    const meta = OPEN_ARTIFACT_TYPES.find((type) => type.id === item.artifactType);
    return (isZh ? meta?.labelZh : meta?.labelEn) ?? (isZh ? "产物" : "Artifact");
  }
  if (item.kind === "database") return isZh ? "表格" : "Table";
  if (item.isInteractive) return isZh ? "画布" : "Canvas";
  return isZh ? "文档" : "Document";
}

/** 「刚刚更新」, 「3 分钟前更新」, 「周三更新」 */
function updatedLabel(atMs: number, isZh: boolean): string {
  const time = formatInboxTime(atMs, Date.now(), isZh);
  if (!time) return "";
  if (isZh) return `${time}${/(分钟|小时)$/.test(time) ? "前" : ""}更新`;
  return `Updated ${/^\d+[mh]$/.test(time) ? `${time} ago` : time}`;
}

/** The outputs a message names, each a card that opens it. */
export function ChatArtifactCards({
  items,
  onOpen,
  isZh,
}: {
  items: readonly ChatArtifactItem[];
  onOpen: (item: ChatArtifactItem) => void;
  isZh: boolean;
}) {
  return (
    <ChatOutputs>
      {items.map((item) => {
        const Icon = item.kind === "database" ? Table2 : item.kind === "draft" && item.isInteractive ? Frame : FileText;
        return (
          <ChatOutput
            key={`${item.kind}:${item.id}`}
            data-testid={`precision-chat-card-${item.id}`}
            icon={
              item.kind === "open-artifact" ? (
                <OpenArtifactTypeIcon type={item.artifactType} size={18} />
              ) : (
                <Icon strokeWidth={1.7} />
              )
            }
            title={item.title}
            meta={[artifactKindLabel(item, isZh), updatedLabel(item.updatedAt, isZh)]
              .filter(Boolean)
              .join(" · ")}
            onOpen={() => onOpen(item)}
          />
        );
      })}
    </ChatOutputs>
  );
}
