import React, { useCallback, useMemo, useRef, useState } from "react";
import type { CloudTaskList } from "@offdesk/shared";
import { isImeComposingEvent } from "@/lib/imeGuard";
import { ImagePlus, Loader2, Plus, Sparkles, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { useDialogOpenInit } from "@/lib/useDialogOpenInit";
import { extractClipboardImageFiles } from "@/lib/assistantAttach";
import {
  cloneFileToMemory,
  resolveNewTaskDraftPlan,
} from "@/lib/taskAiEnrich";
import {
  ActionChip,
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FileInput,
  Input,
  Kbd,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  Textarea,
  UnstyledAction,
} from "@/components/odk-ui";
import { parseQuickAddInput } from "./CloudMultiListView.web";

export interface NewTaskSubmitPayload {
  title: string;
  notes?: string;
  projectGroup?: string;
  tags?: string[];
  attachments?: File[];
  aiEnrich?: boolean;
}

export interface PrecisionNewTaskDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  lists?: readonly CloudTaskList[];
  defaultListKey?: string | null;
  onCreate: (payload: NewTaskSubmitPayload) => Promise<string | void> | void;
}

interface StagedImage {
  id: string;
  file: File;
  previewUrl: string;
}

export function PrecisionNewTaskDialog({
  open,
  onOpenChange,
  lists = [],
  defaultListKey = null,
  onCreate,
}: PrecisionNewTaskDialogProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

  const selectableLists = useMemo(
    () =>
      lists.filter(
        (l) => l.kind === "team" || (l.kind === "personal" && l.id !== "local-odk"),
      ),
    [lists],
  );
  const personalList = useMemo(
    () =>
      selectableLists.find((l) => l.kind === "personal") ??
      lists.find((l) => l.kind === "personal") ??
      null,
    [lists, selectableLists],
  );
  const resolvedDefaultKey =
    (defaultListKey &&
    selectableLists.some((l) => l.key === defaultListKey)
      ? defaultListKey
      : personalList?.key) ??
    selectableLists[0]?.key ??
    "";

  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [targetListKey, setTargetListKey] = useState(resolvedDefaultKey);
  const [images, setImages] = useState<StagedImage[]>([]);
  const [aiEnrich, setAiEnrich] = useState(false);
  const [aiEnrichTouched, setAiEnrichTouched] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const revokeAll = useCallback((list: StagedImage[]) => {
    for (const item of list) {
      try {
        URL.revokeObjectURL(item.previewUrl);
      } catch {
        // ignore
      }
    }
  }, []);

  useDialogOpenInit(open, null, () => {
    setTitle("");
    setNotes("");
    setTargetListKey(resolvedDefaultKey);
    setImages((prev) => {
      revokeAll(prev);
      return [];
    });
    setAiEnrich(false);
    setAiEnrichTouched(false);
    setDragging(false);
    setError(null);
    const timer = window.setTimeout(() => {
      titleInputRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
  });

  const addImageFiles = useCallback(
    async (rawFiles: File[]) => {
      const imageFiles = rawFiles.filter(
        (f) => f.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name),
      );
      if (imageFiles.length === 0) return;
      const cloned = await Promise.all(imageFiles.slice(0, 4).map(cloneFileToMemory));
      const nextItems: StagedImage[] = cloned.map((file, i) => ({
        id: `${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        file,
        previewUrl: URL.createObjectURL(file),
      }));
      setImages((prev) => [...prev, ...nextItems].slice(0, 4));
      if (!aiEnrichTouched) {
        setAiEnrich(true);
      }
    },
    [aiEnrichTouched],
  );

  const handlePaste = useCallback(
    (e: React.ClipboardEvent) => {
      const pasted = extractClipboardImageFiles(e.clipboardData);
      if (pasted.length > 0) {
        e.preventDefault();
        void addImageFiles(pasted);
      }
    },
    [addImageFiles],
  );

  const parsed = parseQuickAddInput(title);
  const draftPlan = resolveNewTaskDraftPlan({
    parsedTitle: parsed.title,
    rawNotes: notes,
    imageCount: images.length,
    aiEnrich,
    aiEnrichTouched,
    isZh,
  });
  const canSubmit = !submitting && draftPlan.canSubmit;
  const effectiveAiEnrich = draftPlan.effectiveAiEnrich;

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      await onCreate({
        title: draftPlan.resolvedTitle,
        notes: notes.trim() || undefined,
        projectGroup: targetListKey || undefined,
        tags: parsed.tags.length > 0 ? parsed.tags : undefined,
        attachments: images.length > 0 ? images.map((i) => i.file) : undefined,
        aiEnrich: effectiveAiEnrich,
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
            ? "输入标题或补充说明即可创建（截图可选，支持 ⌘V 粘贴）；开启本机 PM AI 后，纯文字也能自动整理标题、描述、标签与排期。"
            : "Enter a title or notes (screenshots optional via ⌘V). Local PM AI enriches details from text alone or with screenshots."}
        </DialogDescription>
      </DialogHeader>

      <DialogBody
        className={cn(
          "flex flex-col gap-3 transition-colors",
          dragging && "rounded-xl bg-brand/5 ring-1 ring-brand/40",
        )}
        onPaste={handlePaste}
        onDragOver={(e) => {
          e.preventDefault();
          if (!dragging) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const dropped = Array.from(e.dataTransfer.files ?? []);
          if (dropped.length > 0) void addImageFiles(dropped);
        }}
      >
        <FileInput
          inputRef={fileInputRef}
          multiple
          accept="image/*"
          onChange={(e) => {
            const picked = Array.from(e.currentTarget.files ?? []);
            e.currentTarget.value = "";
            if (picked.length > 0) void addImageFiles(picked);
          }}
        />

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
              if (isImeComposingEvent(e)) return;
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            placeholder={
              effectiveAiEnrich || images.length > 0
                ? images.length > 0
                  ? isZh
                    ? "可留空，由本机 PM AI 根据截图与说明自动生成标题…"
                    : "Optional — local PM AI will draft title from screenshot & notes…"
                  : isZh
                    ? "可留空，直接写下方补充说明，由本机 PM AI 自动生成标题…"
                    : "Optional — write notes below and local PM AI will draft the title…"
                : isZh
                  ? "例如：完善快捷键支持 #odk（支持直接 ⌘V 贴图）"
                  : "e.g. Add keyboard shortcuts #odk (or ⌘V paste screenshot)"
            }
            data-testid="precision-new-task-title"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-foreground-secondary">
            {effectiveAiEnrich && !draftPlan.hasTitle && images.length === 0
              ? isZh
                ? "任务描述 / 需求速记"
                : "Task description / rough notes"
              : isZh
                ? "补充说明（可选）"
                : "Notes (optional)"}
          </label>
          <Textarea
            rows={3}
            value={notes}
            disabled={submitting}
            onChange={(e) => setNotes(e.target.value)}
            onKeyDown={(e) => {
              if (isImeComposingEvent(e)) return;
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            placeholder={
              effectiveAiEnrich && !draftPlan.hasTitle && images.length === 0
                ? isZh
                  ? "直接写下想法、需求或待办细节（无需截图），AI 会自动提炼标题、验收标准与日期…"
                  : "Describe your idea or requirement (no screenshot needed) — AI will draft title, checklist, and dates…"
                : isZh
                  ? "补充上下文、验收标准或相关链接…"
                  : "Add context, acceptance criteria, or links…"
            }
            data-testid="precision-new-task-notes"
          />
        </div>

        {/* Target list selector (when multiple Cloud lists exist) */}
        {selectableLists.length > 1 ? (
          <div className="flex flex-col gap-1.5">
            <label className="text-[11px] font-medium text-foreground-secondary">
              {isZh ? "创建到列表" : "Target list"}
            </label>
            {(() => {
              const activeKey = targetListKey || resolvedDefaultKey;
              const matched = selectableLists.find((l) => l.key === activeKey);
              const label = matched
                ? `${matched.key} · ${matched.kind === "personal" ? (isZh ? "个人" : "Personal") : matched.name}`
                : activeKey;
              return (
                <Select
                  value={activeKey}
                  onValueChange={(val) => {
                    if (typeof val === "string" && val) {
                      setTargetListKey(val);
                    }
                  }}
                >
                  <SelectTrigger size="sm" className="w-full">
                    <SelectValue>{label}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {selectableLists.map((list) => (
                      <SelectItem key={list.id} value={list.key}>
                        {list.key} ·{" "}
                        {list.kind === "personal"
                          ? isZh
                            ? "个人"
                            : "Personal"
                          : list.name}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              );
            })()}
          </div>
        ) : null}

        {/* Screenshot attachments + Local PM AI toggle */}
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={submitting || images.length >= 4}
              onClick={() => fileInputRef.current?.click()}
              className="gap-1.5"
              data-testid="precision-new-task-add-image"
            >
              <ImagePlus size={12} strokeWidth={1.9} />
              <span>
                {isZh
                  ? images.length > 0
                    ? `添加截图 (${images.length}/4)`
                    : "添加截图 / ⌘V 粘贴"
                  : images.length > 0
                    ? `Add screenshot (${images.length}/4)`
                    : "Add screenshot / ⌘V"}
              </span>
            </Button>

            <ActionChip
              active={effectiveAiEnrich}
              onClick={() => {
                setAiEnrichTouched(true);
                setAiEnrich(!effectiveAiEnrich);
              }}
              data-testid="precision-new-task-ai-toggle"
              className={cn(
                "h-7 rounded-lg px-2.5 text-[11.5px]",
                effectiveAiEnrich
                  ? "border-brand/40 bg-brand/10 font-medium text-brand"
                  : "text-foreground-secondary",
              )}
            >
              <Sparkles size={12} strokeWidth={1.9} />
              <span>
                {isZh ? "本机 PM AI 自动完善" : "Local PM AI enrich"}
              </span>
            </ActionChip>
          </div>

          {images.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {images.map((item) => (
                <div
                  key={item.id}
                  className="group relative size-16 overflow-hidden rounded-lg border border-border-outline bg-background"
                >
                  <img
                    src={item.previewUrl}
                    alt={item.file.name}
                    className="size-full object-cover"
                  />
                  <UnstyledAction
                    onClick={() => {
                      try {
                        URL.revokeObjectURL(item.previewUrl);
                      } catch {
                        // ignore
                      }
                      setImages((prev) => prev.filter((x) => x.id !== item.id));
                    }}
                    aria-label={isZh ? "移除截图" : "Remove screenshot"}
                    className="absolute top-0.5 right-0.5 flex size-5 items-center justify-center rounded-full bg-black/65 text-white transition-opacity hover:bg-black/85"
                  >
                    <X size={11} />
                  </UnstyledAction>
                </div>
              ))}
            </div>
          ) : null}
        </div>

        {error ? (
          <div className="rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">
            {error}
          </div>
        ) : null}
      </DialogBody>

      <DialogFooter className="items-center sm:justify-between">
        <span className="hidden items-center gap-1 text-[11px] text-foreground-muted sm:inline-flex">
          <Kbd>Enter</Kbd>
          <span>{isZh ? "立即创建" : "to create"}</span>
        </span>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={submitting}
            onClick={() => onOpenChange(false)}
          >
            {isZh ? "取消" : "Cancel"}
          </Button>
          <Button
            type="button"
            variant="default"
            size="sm"
            disabled={!canSubmit}
            onClick={() => void handleSubmit()}
            data-testid="precision-new-task-submit"
          >
            {submitting ? (
              <Loader2 size={13} className="animate-spin" />
            ) : effectiveAiEnrich ? (
              <Sparkles size={13} strokeWidth={2} />
            ) : (
              <Plus size={13} strokeWidth={2} />
            )}
            <span>
              {effectiveAiEnrich
                ? isZh
                  ? "AI 创建任务"
                  : "Create with AI"
                : isZh
                  ? "创建任务"
                  : "Create Task"}
            </span>
          </Button>
        </div>
      </DialogFooter>
    </Dialog>
  );
}
