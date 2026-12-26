/**
 * The task comment box (OFF-198): Enter sends; typing `@` offers the local Bots and the
 * task's Cloud teammates (lib/commentMentions.ts). Picking one puts `@handle` in. On send
 * the list view notifies mentioned teammates through Offdesk Cloud (the server reads
 * `@handle`) and hands the task to every mentioned Bot.
 */
import React, { useMemo, useRef, useState } from "react";
import { Plus } from "lucide-react";
import {
  Badge,
  ComposerActions,
  ComposerCard,
  ComposerField,
  ComposerSendButton,
  ComposerTextarea,
  FileInput,
  IconButton,
  StatusDot,
  UnstyledAction,
} from "@/components/odk-ui";
import { cn } from "@/lib/cn";
import {
  commentMentionBeingTyped,
  commentMentionCandidates,
  type CommentMentionCandidate,
  type MentionableMember,
} from "@/lib/commentMentions";
import { applyAgentMention } from "@/lib/composerAgentMention";
import { isImeComposingEvent } from "@/lib/imeGuard";
import { MAX_COMMENT_FILES, extractTransferFiles } from "@/lib/taskAttachments";
import { StagedTaskFileList, type StagedTaskFiles } from "./TaskFileChips.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

const AGENT_TONE: Record<PrecisionAgentMember["status"], "run" | "wa" | "ok" | "idle"> = {
  working: "run",
  waiting: "wa",
  idle: "ok",
  offline: "idle",
};

type CommentField = HTMLInputElement | HTMLTextAreaElement;

/** `@` in a comment box: who is suggested for what is being typed, and putting one in. */
export function useCommentMentions({
  value,
  onChange,
  agents,
  members,
}: {
  value: string;
  onChange: (next: string) => void;
  agents: readonly PrecisionAgentMember[];
  members: readonly MentionableMember[];
}) {
  const fieldRef = useRef<CommentField | null>(null);
  const [caret, setCaret] = useState(value.length);
  const [activeIndex, setActiveIndex] = useState(0);
  // Escape closes the list until the next `@`
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);

  const typing = useMemo(() => {
    if (agents.length === 0 && members.length === 0) return null;
    const match = commentMentionBeingTyped(value, caret);
    return match && match.start !== dismissedAt ? match : null;
  }, [agents.length, members.length, value, caret, dismissedAt]);

  const candidates = useMemo(
    () =>
      typing
        ? commentMentionCandidates({ query: typing.query, agents, members, limit: 4 })
        : [],
    [typing, agents, members],
  );
  const open = candidates.length > 0;
  const active = Math.min(activeIndex, Math.max(0, candidates.length - 1));

  const track = (el: CommentField) => {
    fieldRef.current = el;
    setCaret(el.selectionStart ?? el.value.length);
  };

  const pick = (candidate: CommentMentionCandidate) => {
    if (!typing) return;
    const { nextValue, nextCursor } = applyAgentMention(value, typing, candidate.handle);
    onChange(nextValue);
    setCaret(nextCursor);
    setActiveIndex(0);
    requestAnimationFrame(() => {
      const el = fieldRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(nextCursor, nextCursor);
    });
  };

  /** Whether the key was for the list, not the comment. */
  const onKeyDown = (e: React.KeyboardEvent<CommentField>): boolean => {
    if (!open || isImeComposingEvent(e)) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((active + step + candidates.length) % candidates.length);
      return true;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      setDismissedAt(typing?.start ?? null);
      return true;
    }
    if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
      e.preventDefault();
      pick(candidates[active] ?? candidates[0]);
      return true;
    }
    return false;
  };

  return {
    open,
    candidates,
    active,
    pick,
    setActiveIndex,
    onKeyDown,
    /** The caret moved. */
    onSelect: track,
    onInput: (el: CommentField) => {
      onChange(el.value);
      setActiveIndex(0);
      track(el);
    },
    onBlur: () => setDismissedAt(null),
  };
}

export function CommentMentionMenu({
  mentions,
  isZh,
}: {
  mentions: ReturnType<typeof useCommentMentions>;
  isZh: boolean;
}) {
  if (!mentions.open) return null;
  return (
    <div
      data-testid="task-comment-mention-menu"
      role="listbox"
      className="absolute right-0 bottom-full left-0 z-20 mb-1.5 flex flex-col gap-0.5 rounded-xl border border-border-outline bg-popover p-1.5 shadow-md"
    >
      {mentions.candidates.map((candidate, idx) => {
        const first =
          idx === 0 || mentions.candidates[idx - 1].kind !== candidate.kind;
        return (
          <React.Fragment key={candidate.key}>
            {first ? (
              <div
                className={cn(
                  "px-2 pt-1 pb-0.5 text-[10.5px] font-medium text-foreground-muted",
                  idx > 0 && "mt-1 border-t border-border-outline/70 pt-1.5",
                )}
              >
                {candidate.kind === "agent"
                  ? isZh
                    ? "智能体 · 发送后交给它处理"
                    : "Agents · sending hands the task over"
                  : isZh
                    ? "成员 · 会收到通知"
                    : "Teammates · they get notified"}
              </div>
            ) : null}
            <UnstyledAction
              role="option"
              aria-selected={idx === mentions.active}
              data-testid={`task-comment-mention-${candidate.handle}`}
              onMouseDown={(e) => {
                e.preventDefault();
                mentions.pick(candidate);
              }}
              onMouseEnter={() => mentions.setActiveIndex(idx)}
              className={cn(
                "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors",
                idx === mentions.active
                  ? "bg-surface-hover text-foreground"
                  : "text-foreground-secondary hover:bg-surface-hover/70",
              )}
            >
              {candidate.kind === "agent" ? (
                <StatusDot
                  tone={AGENT_TONE[candidate.agent.status] ?? "idle"}
                  size="xs"
                  className="shrink-0"
                />
              ) : (
                <span
                  aria-hidden="true"
                  className="flex size-4 shrink-0 items-center justify-center rounded-full bg-surface-hover text-[9px] font-semibold text-foreground-secondary"
                >
                  {(candidate.member.name.trim()[0] ?? "?").toUpperCase()}
                </span>
              )}
              <span className="truncate font-medium text-foreground">
                {candidate.kind === "agent"
                  ? candidate.agent.name
                  : candidate.member.name}
              </span>
              <span className="shrink-0 font-mono text-[11px] text-foreground-muted">
                @{candidate.handle}
              </span>
              {candidate.kind === "agent" && candidate.agent.status === "offline" ? (
                <Badge variant="secondary" size="sm" className="ml-auto shrink-0 px-1.5 text-[10px]">
                  {isZh ? "离线" : "Offline"}
                </Badge>
              ) : null}
            </UnstyledAction>
          </React.Fragment>
        );
      })}
    </div>
  );
}

export function TaskCommentComposer({
  value,
  onChange,
  onSubmit,
  busy,
  agents,
  members,
  isZh,
  files,
  seat,
  ask,
}: {
  value: string;
  onChange: (next: string) => void;
  onSubmit: () => void;
  busy: boolean;
  /** Bots that can be handed the task (empty: no `@agent`). */
  agents: readonly PrecisionAgentMember[];
  /** Teammates of the task's Cloud team (empty: a personal or local task). */
  members: readonly MentionableMember[];
  isZh: boolean;
  /** Images, videos and files to post with the comment (absent: a local task, text only). */
  files?: StagedTaskFiles;
  /** Who did the task, first in the box: a `ComposerSeat`. */
  seat?: React.ReactNode;
  /** What waits for the person, over the text: a `ComposerAsk`. */
  ask?: React.ReactNode;
}) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileCount = files?.items.length ?? 0;
  const mentions = useCommentMentions({ value, onChange, agents, members });

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (isImeComposingEvent(e) || mentions.onKeyDown(e)) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      onSubmit();
    }
  };

  const hint =
    agents.length > 0
      ? isZh
        ? "写评论，或 @ 智能体去做…"
        : "Comment, or @ an agent to do it…"
      : members.length > 0
        ? isZh
          ? "写评论，@ 成员会通知对方…"
          : "Comment, or @ a teammate…"
        : isZh
          ? "写评论…"
          : "Add a comment…";
  const attachLabel = isZh ? "添加图片、视频或文件" : "Attach images, videos or files";

  return (
    <div
      data-task-comment-box
      className="relative"
      onDragOver={
        files
          ? (e) => {
              e.preventDefault();
              if (!dragging) setDragging(true);
            }
          : undefined
      }
      onDragLeave={files ? () => setDragging(false) : undefined}
      onDrop={
        files
          ? (e) => {
              e.preventDefault();
              setDragging(false);
              const dropped = Array.from(e.dataTransfer.files ?? []);
              if (dropped.length > 0) void files.add(dropped);
            }
          : undefined
      }
    >
      <CommentMentionMenu mentions={mentions} isZh={isZh} />
      {files ? (
        <FileInput
          inputRef={fileInputRef}
          multiple
          data-testid="task-comment-file-input"
          onChange={(e) => {
            const picked = Array.from(e.currentTarget.files ?? []);
            e.currentTarget.value = "";
            if (picked.length > 0) void files.add(picked);
          }}
        />
      ) : null}
      <ComposerCard compact dragging={dragging}>
        {seat}
        {ask}
        {files && (fileCount > 0 || files.problem) ? (
          <div className="px-3 pt-2.5">
            <StagedTaskFileList staged={files} isZh={isZh} disabled={busy} />
          </div>
        ) : null}
        <ComposerField compact>
          <ComposerTextarea
            compact
            flushStart={!files}
            value={value}
            data-testid="task-comment-input"
            role="combobox"
            aria-label={isZh ? "写评论" : "Add a comment"}
            aria-expanded={mentions.open}
            aria-autocomplete="list"
            onChange={(e) => mentions.onInput(e.currentTarget)}
            onSelect={(e) => mentions.onSelect(e.currentTarget)}
            onKeyDown={onKeyDown}
            onBlur={mentions.onBlur}
            onPaste={
              files
                ? (e) => {
                    const pasted = extractTransferFiles(e.clipboardData);
                    if (pasted.length > 0) {
                      e.preventDefault();
                      void files.add(pasted);
                    }
                  }
                : undefined
            }
            placeholder={hint}
          />
          {/* The buttons stay on the last line as the text grows */}
          <ComposerActions compact className="items-end pb-[9px]">
            {files ? (
              <IconButton
                variant="ghost"
                size="icon-sm"
                className="rounded-full text-foreground-secondary"
                disabled={busy || fileCount >= MAX_COMMENT_FILES}
                onClick={() => fileInputRef.current?.click()}
                aria-label={attachLabel}
                title={`${attachLabel}${isZh ? "（单个最大 25 MB）" : " (up to 25 MB each)"}`}
                data-testid="task-comment-attach"
              >
                <Plus size={18} strokeWidth={1.8} />
              </IconButton>
            ) : (
              <span />
            )}
            <ComposerSendButton
              isZh={isZh}
              sending={busy}
              disabled={busy || (!value.trim() && fileCount === 0)}
              onClick={onSubmit}
              data-testid="task-comment-send"
            />
          </ComposerActions>
        </ComposerField>
      </ComposerCard>
    </div>
  );
}
