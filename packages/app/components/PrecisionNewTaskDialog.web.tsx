import React, { useEffect, useRef, useState } from "react";
import { Loader2, Plus } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import {
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Kbd,
  Textarea,
} from "@/components/odk-ui";
import { parseQuickAddInput } from "./CloudMultiListView.web";

export interface NewTaskSubmitPayload {
  title: string;
  notes?: string;
  tags?: string[];
}

export interface PrecisionNewTaskDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (payload: NewTaskSubmitPayload) => Promise<void>;
}

export function PrecisionNewTaskDialog({
  open,
  onOpenChange,
  onCreate,
}: PrecisionNewTaskDialogProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setTitle("");
    setNotes("");
    setError(null);
    const timer = window.setTimeout(() => {
      titleInputRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [open]);

  const parsed = parseQuickAddInput(title);
  const canSubmit = !submitting && Boolean(parsed.title.trim());

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      await onCreate({
        title: parsed.title,
        notes: notes.trim() || undefined,
        tags: parsed.tags.length > 0 ? parsed.tags : undefined,
      });
      onOpenChange(false);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isZh
            ? "创建任务失败，请稍后重试"
            : "Failed to create task",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!submitting) onOpenChange(next);
      }}
      data-testid="precision-new-task-dialog"
      maxWidth="sm"
    >
      <DialogHeader>
        <DialogTitle>{isZh ? "新建任务" : "New Task"}</DialogTitle>
        <DialogDescription>
          {isZh
            ? "输入任务标题（支持 #标签），按回车快速创建。"
            : "Enter a task title (supports #tags) and press Enter to create."}
        </DialogDescription>
      </DialogHeader>

      <DialogBody className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-foreground-secondary">
            {isZh ? "任务标题" : "Title"}
          </label>
          <Input
            ref={titleInputRef}
            size="sm"
            value={title}
            disabled={submitting}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            placeholder={
              isZh
                ? "例如：完善快捷键支持 #odk"
                : "e.g. Add keyboard shortcuts #odk"
            }
            data-testid="precision-new-task-title"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-foreground-secondary">
            {isZh ? "补充说明（可选）" : "Notes (optional)"}
          </label>
          <Textarea
            rows={3}
            value={notes}
            disabled={submitting}
            onChange={(e) => setNotes(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                (e.metaKey || e.ctrlKey) &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            placeholder={
              isZh
                ? "补充上下文、验收标准或相关链接…"
                : "Add context, acceptance criteria, or links…"
            }
            data-testid="precision-new-task-notes"
          />
        </div>

        {error ? (
          <div className="rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">
            {error}
          </div>
        ) : null}
      </DialogBody>

      <DialogFooter className="items-center sm:justify-between">
        <div className="hidden items-center gap-1.5 text-xs text-foreground-muted sm:flex">
          <Kbd>⌘T</Kbd>
          <span>{isZh ? "随时打开" : "Quick open"}</span>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={submitting}
            onClick={() => onOpenChange(false)}
          >
            {isZh ? "取消" : "Cancel"}
          </Button>
          <Button
            variant="default"
            size="sm"
            disabled={!canSubmit}
            onClick={() => void handleSubmit()}
            data-testid="precision-new-task-submit"
          >
            {submitting ? (
              <>
                <Loader2 size={13} className="animate-spin" />
                <span>{isZh ? "创建中…" : "Creating…"}</span>
              </>
            ) : (
              <>
                <Plus size={13} strokeWidth={2} />
                <span>{isZh ? "创建任务" : "Create task"}</span>
              </>
            )}
          </Button>
        </div>
      </DialogFooter>
    </Dialog>
  );
}

export default PrecisionNewTaskDialog;
