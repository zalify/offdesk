import React, { useCallback, useMemo, useRef, useState } from "react";
import type { CloudTaskList } from "@offdesk/shared";
import { isImeComposingEvent } from "@/lib/imeGuard";
import { Paperclip, Plus, Sparkles } from "lucide-react";
import { cn } from "@/lib/cn";
import { hubErrorMessage } from "@/lib/draftDatabases";
import { useI18n } from "@/lib/i18n";
import { useDialogOpenInit } from "@/lib/useDialogOpenInit";
import { resolveNewTaskDraftPlan } from "@/lib/taskAiEnrich";
import {
  MAX_NEW_TASK_FILES,
  extractTransferFiles,
  isTaskImageFile,
} from "@/lib/taskAttachments";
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
} from "@/components/odk-ui";
import { StagedTaskFileList, useStagedTaskFiles } from "./TaskFileChips.web";
import { parseQuickAddInput } from "./CloudMultiListView.web";

export interface NewTaskSubmitPayload {
  title: string;
  notes?: string;
  projectGroup?: string;
  tags?: string[];
  attachments?: File[];
  aiEnrich?: boolean;
}

/** What was filled in for a task that couldn't be created: the next opening brings it back. */
interface FailedDraft {
  title: string;
  notes: string;
  targetListKey: string;
  files: File[];
  aiEnrich: boolean;
  aiEnrichTouched: boolean;
  error: string;
}

export interface PrecisionNewTaskDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  lists?: readonly CloudTaskList[];
  defaultListKey?: string | null;
  onCreate: (payload: NewTaskSubmitPayload) => Promise<string | void> | void;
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
  // Screenshots, videos and files; the local PM AI reads the screenshots only
  const staged = useStagedTaskFiles(MAX_NEW_TASK_FILES, isZh);
  const images = useMemo(
    () => staged.items.filter((item) => isTaskImageFile(item.file)),
    [staged.items],
  );
  const firstOtherFile =
    staged.items.find((item) => !isTaskImageFile(item.file))?.file.name ?? null;
  const [aiEnrich, setAiEnrich] = useState(false);
  const [aiEnrichTouched, setAiEnrichTouched] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const failedDraftsRef = useRef<FailedDraft[]>([]);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useDialogOpenInit(open, null, () => {
    const failed = failedDraftsRef.current.shift();
    setTitle(failed?.title ?? "");
    setNotes(failed?.notes ?? "");
    setTargetListKey(failed?.targetListKey || resolvedDefaultKey);
    staged.clear();
    if (failed) void staged.add(failed.files);
    setAiEnrich(failed?.aiEnrich ?? false);
    setAiEnrichTouched(failed?.aiEnrichTouched ?? false);
    setDragging(false);
    setError(failed?.error ?? null);
    const timer = window.setTimeout(() => {
      titleInputRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
  });

  const stagedAdd = staged.add;
  const addFiles = useCallback(
    async (rawFiles: File[]) => {
      const added = await stagedAdd(rawFiles);
      if (!aiEnrichTouched && added.some((item) => isTaskImageFile(item.file))) {
        setAiEnrich(true);
      }
    },
    [aiEnrichTouched, stagedAdd],
  );

  const handlePaste = useCallback(
    (e: React.ClipboardEvent) => {
      const pasted = extractTransferFiles(e.clipboardData);
      if (pasted.length > 0) {
        e.preventDefault();
        void addFiles(pasted);
      }
    },
    [addFiles],
  );

  const parsed = parseQuickAddInput(title);
  const draftPlan = resolveNewTaskDraftPlan({
    parsedTitle: parsed.title,
    rawNotes: notes,
    imageCount: images.length,
    firstFileName: firstOtherFile,
    aiEnrich,
    aiEnrichTouched,
    isZh,
  });
  const canSubmit = draftPlan.canSubmit;
  const effectiveAiEnrich = draftPlan.effectiveAiEnrich;

  // Closes at once and creates in the background, so the user goes on with what they were
  // doing; a toast says how it went (OFF-213)
  const handleSubmit = () => {
    if (!open || !canSubmit) return;
    const draft: FailedDraft = {
      title,
      notes,
      targetListKey,
      files: staged.items.map((i) => i.file),
      aiEnrich,
      aiEnrichTouched,
      error: "",
    };
    const payload: NewTaskSubmitPayload = {
      title: draftPlan.resolvedTitle,
      notes: notes.trim() || undefined,
      projectGroup: targetListKey || undefined,
      tags: parsed.tags.length > 0 ? parsed.tags : undefined,
      attachments: draft.files.length > 0 ? draft.files : undefined,
      aiEnrich: effectiveAiEnrich,
    };
    onOpenChange(false);
    void (async () => {
      try {
        await onCreate(payload);
      } catch (err) {
        failedDraftsRef.current.push({
          ...draft,
          error:
            hubErrorMessage(err) ||
            (isZh ? "创建任务失败，请稍后重试" : "Failed to create task"),
        });
      }
    })();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      data-testid="precision-new-task-dialog"
      maxWidth="sm"
    >
      <DialogHeader>
        <DialogTitle>{isZh ? "新建任务" : "New Task"}</DialogTitle>
        <DialogDescription>
          {isZh
            ? "输入标题或补充说明即可创建，可附图片、视频和文件（支持 ⌘V 粘贴或拖入）；开启本机 PM AI 后，纯文字也能自动整理标题、描述、标签与排期。"
            : "Enter a title or notes; attach images, videos and files (⌘V or drop). Local PM AI enriches details from text alone or with screenshots."}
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
          if (dropped.length > 0) void addFiles(dropped);
        }}
      >
        <FileInput
          inputRef={fileInputRef}
          multiple
          data-testid="precision-new-task-file-input"
          onChange={(e) => {
            const picked = Array.from(e.currentTarget.files ?? []);
            e.currentTarget.value = "";
            if (picked.length > 0) void addFiles(picked);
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
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (isImeComposingEvent(e)) return;
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSubmit();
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
            onChange={(e) => setNotes(e.target.value)}
            onKeyDown={(e) => {
              if (isImeComposingEvent(e)) return;
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                handleSubmit();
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
              disabled={staged.items.length >= MAX_NEW_TASK_FILES}
              onClick={() => fileInputRef.current?.click()}
              className="gap-1.5"
              data-testid="precision-new-task-add-image"
            >
              <Paperclip size={12} strokeWidth={1.9} />
              <span>
                {isZh
                  ? staged.items.length > 0
                    ? `添加附件 (${staged.items.length}/${MAX_NEW_TASK_FILES})`
                    : "添加图片 / 视频 / 文件"
                  : staged.items.length > 0
                    ? `Add attachment (${staged.items.length}/${MAX_NEW_TASK_FILES})`
                    : "Add image / video / file"}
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

          <StagedTaskFileList staged={staged} isZh={isZh} />
          {staged.items.length > 0 ? (
            <span className="text-[11px] text-foreground-muted">
              {isZh
                ? "单个文件最大 25 MB；本机 PM AI 只读取其中的图片。"
                : "Up to 25 MB per file; local PM AI reads the images only."}
            </span>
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
            onClick={() => onOpenChange(false)}
          >
            {isZh ? "取消" : "Cancel"}
          </Button>
          <Button
            type="button"
            variant="default"
            size="sm"
            disabled={!canSubmit}
            onClick={() => handleSubmit()}
            data-testid="precision-new-task-submit"
          >
            {effectiveAiEnrich ? (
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
