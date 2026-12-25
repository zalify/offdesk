"use client";

import React, { useState } from "react";
import { AlertCircle, Flag, Loader2 } from "lucide-react";
import {
  BOT_IMPROVEMENT_AREAS,
  buildChatMessageImprovementPayload,
  createBotImprovement,
  formatImprovementAreaLabel,
  truncateMessagePreview,
  type BotImprovementArea,
  type CreateBotImprovementResponse,
} from "@/lib/botImprovementsApi";
import { odkQueryClient } from "@/lib/queryClient";
import { useDialogOpenInit } from "@/lib/useDialogOpenInit";
import { showNotice } from "@/lib/workspaceToast";
import {
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  NoticeBanner,
  Textarea,
} from "@/components/odk-ui";

export interface BotImproveDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  messageId: string | null;
  messagePreview: string;
  botId?: string | null;
  botName?: string | null;
  spaceId?: string | null;
  isZh?: boolean;
  onCreated?: (res: CreateBotImprovementResponse) => void;
  onNotice?: (message: string) => void;
}

export function BotImproveDialog({
  open,
  onOpenChange,
  messageId,
  messagePreview,
  botId = null,
  botName = null,
  spaceId = null,
  isZh = true,
  onCreated,
  onNotice,
}: BotImproveDialogProps): React.ReactElement {
  const [note, setNote] = useState("");
  const [area, setArea] = useState<BotImprovementArea>("unknown");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useDialogOpenInit(open, messageId ?? "improve", () => {
    setNote("");
    setArea("unknown");
    setSubmitting(false);
    setError(null);
  });

  const previewText = truncateMessagePreview(messagePreview, 240);

  const handleSubmit = async () => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const payload = buildChatMessageImprovementPayload({
        messageId: messageId ?? "",
        messagePreview,
        note,
        area,
        botId,
        spaceId,
      });
      const res = await createBotImprovement(payload);
      void odkQueryClient.invalidateQueries({
        queryKey: ["odk", "hub", "bot-improvements"],
      });
      const refCode = res.improvement?.ref_code || "";
      const toastText = isZh
        ? refCode
          ? `已记入改进线索 ${refCode}`
          : "已记入改进线索"
        : refCode
          ? `Logged improvement ${refCode}`
          : "Improvement logged";
      if (onNotice) {
        onNotice(toastText);
      } else {
        showNotice(toastText);
      }
      onCreated?.(res);
      onOpenChange(false);
    } catch (err) {
      setError(
        err instanceof Error && err.message.trim()
          ? err.message
          : isZh
            ? "提交改进线索失败，请稍后重试"
            : "Failed to submit improvement. Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      maxWidth="md"
      data-testid="bot-improve-dialog"
    >
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <Flag className="size-4 shrink-0 text-brand" />
          <span>{isZh ? "这里需要改进" : "Needs improvement"}</span>
          {botName ? (
            <Badge variant="neutral" size="sm">
              {botName}
            </Badge>
          ) : null}
        </DialogTitle>
        <DialogDescription>
          {isZh
            ? "将这条回复记入改进线索（高优先级），方便后续沉淀为规则、工具或流程优化。"
            : "Log this reply as an urgent improvement clue so rules, tools, or workflows can be refined."}
        </DialogDescription>
      </DialogHeader>

      <DialogBody>
        {previewText ? (
          <div className="flex flex-col gap-1">
            <span className="text-[11.5px] font-medium text-foreground-muted">
              {isZh ? "被标记的回复片段" : "Flagged reply"}
            </span>
            <div
              data-testid="bot-improve-preview"
              className="line-clamp-3 rounded-lg border border-border-outline bg-background-secondary/70 px-3 py-2 text-xs leading-relaxed text-foreground-secondary"
            >
              {previewText}
            </div>
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <span className="text-[11.5px] font-medium text-foreground-muted">
            {isZh ? "改进说明" : "What should change"}
          </span>
          <Textarea
            rows={3}
            size="sm"
            value={note}
            disabled={submitting}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            placeholder={
              isZh
                ? "哪里不对劲？希望以后怎么做？（选填）"
                : "What felt off, or how should it behave next time? (optional)"
            }
            aria-label={isZh ? "改进说明" : "Improvement note"}
            data-testid="bot-improve-note-input"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-[11.5px] font-medium text-foreground-muted">
            {isZh ? "归类方向" : "Area"}
          </span>
          <div
            className="flex flex-wrap items-center gap-1.5"
            data-testid="bot-improve-area-chips"
          >
            {BOT_IMPROVEMENT_AREAS.map((opt) => {
              const selected = area === opt;
              return (
                <Button
                  key={opt}
                  variant={selected ? "default" : "outline"}
                  size="xs"
                  disabled={submitting}
                  aria-pressed={selected}
                  className="rounded-full"
                  onClick={() => setArea(opt)}
                  data-testid={`bot-improve-area-${opt}`}
                >
                  {formatImprovementAreaLabel(opt, isZh)}
                </Button>
              );
            })}
          </div>
        </div>

        {error ? (
          <NoticeBanner
            tone="danger"
            icon={<AlertCircle className="size-4 text-danger" />}
            title={error}
            data-testid="bot-improve-error-banner"
          />
        ) : null}
      </DialogBody>

      <DialogFooter>
        <Button
          variant="outline"
          size="sm"
          disabled={submitting}
          onClick={() => onOpenChange(false)}
          data-testid="bot-improve-cancel-btn"
        >
          {isZh ? "取消" : "Cancel"}
        </Button>
        <Button
          variant="primary"
          size="sm"
          disabled={submitting}
          onClick={() => void handleSubmit()}
          data-testid="bot-improve-submit-btn"
        >
          {submitting ? <Loader2 className="size-3.5 animate-spin" /> : null}
          <span>{isZh ? "提交改进线索" : "Submit improvement"}</span>
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

export default BotImproveDialog;
