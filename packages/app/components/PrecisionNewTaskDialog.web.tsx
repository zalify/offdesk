import React, { useCallback, useMemo, useRef, useState } from "react";
import type { CloudTaskList } from "@offdesk/shared";
import { Paperclip, Plus, Sparkles } from "lucide-react";
import { hubErrorMessage } from "@/lib/draftDatabases";
import { useI18n } from "@/lib/i18n";
import { useDialogOpenInit } from "@/lib/useDialogOpenInit";
import { resolveNewTaskDraftPlan } from "@/lib/taskAiEnrich";
import {
  MAX_NEW_TASK_FILES,
  extractTransferFiles,
  isTaskImageFile,
} from "@/lib/taskAttachments";
import { findPersonalTaskList } from "@/lib/personalTaskList";
import {
  FileInput,
  FormChoice,
  FormName,
  FormPage,
  FormText,
  FormTool,
  Kbd,
} from "@/components/odk-ui";
import { StagedTaskFileList, useStagedTaskFiles } from "./TaskFileChips.web";
import { parseQuickAddInput } from "./CloudMultiListView.web";

export interface NewTaskSubmitPayload {
  title: string;
  notes?: string;
  /** The list it goes to, by id. */
  listId?: string;
  tags?: string[];
  attachments?: File[];
  aiEnrich?: boolean;
}

/** What was filled in for a task that isn't there yet: the next opening brings it back. */
interface TaskDraft {
  title: string;
  notes: string;
  targetListId: string;
  files: File[];
  aiEnrich: boolean;
  aiEnrichTouched: boolean;
  /** Why it couldn't be created; null when the form was only left. */
  error: string | null;
}

export interface PrecisionNewTaskDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  lists?: readonly CloudTaskList[];
  defaultListId?: string | null;
  onCreate: (payload: NewTaskSubmitPayload) => Promise<string | void> | void;
}

/** A new task, from anywhere: a page of its own on the phone and the foldable, a dialog on the desktop. */
export function PrecisionNewTaskDialog({
  open,
  onOpenChange,
  lists = [],
  defaultListId = null,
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
  const personalList = useMemo(() => findPersonalTaskList(lists) ?? null, [lists]);
  const resolvedDefaultId =
    (defaultListId &&
    selectableLists.some((l) => l.id === defaultListId)
      ? defaultListId
      : personalList?.id) ??
    selectableLists[0]?.id ??
    "";

  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [targetListId, setTargetListId] = useState(resolvedDefaultId);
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
  const [error, setError] = useState<string | null>(null);
  const failedDraftsRef = useRef<TaskDraft[]>([]);
  /** Left without creating it: a swipe back mustn't lose what was typed. */
  const leftDraftRef = useRef<TaskDraft | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useDialogOpenInit(open, null, () => {
    let draft = failedDraftsRef.current.shift();
    if (!draft && leftDraftRef.current) {
      draft = leftDraftRef.current;
      leftDraftRef.current = null;
    }
    setTitle(draft?.title ?? "");
    setNotes(draft?.notes ?? "");
    setTargetListId(draft?.targetListId || resolvedDefaultId);
    staged.clear();
    if (draft) void staged.add(draft.files);
    setAiEnrich(draft?.aiEnrich ?? false);
    setAiEnrichTouched(draft?.aiEnrichTouched ?? false);
    setError(draft?.error ?? null);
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

  const takeFiles = (data: DataTransfer) => {
    const files = extractTransferFiles(data);
    if (files.length > 0) void addFiles(files);
    return files.length > 0;
  };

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

  const currentDraft = (): TaskDraft => ({
    title,
    notes,
    targetListId,
    files: staged.items.map((i) => i.file),
    aiEnrich,
    aiEnrichTouched,
    error: null,
  });

  const handleLeave = () => {
    const draft = currentDraft();
    const empty = !title.trim() && !notes.trim() && draft.files.length === 0;
    leftDraftRef.current = empty ? null : draft;
    onOpenChange(false);
  };

  // Closes at once and creates in the background, so the user goes on with what they were
  // doing; a toast says how it went (OFF-213)
  const handleSubmit = () => {
    if (!open || !canSubmit) return;
    const draft = currentDraft();
    const payload: NewTaskSubmitPayload = {
      title: draftPlan.resolvedTitle,
      notes: notes.trim() || undefined,
      listId: targetListId || undefined,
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

  const fromNotes = effectiveAiEnrich && !draftPlan.hasTitle && images.length === 0;
  const fileCount = staged.items.length;
  const choices = selectableLists.map((list) => {
    const name = list.id === personalList?.id ? (isZh ? "个人" : "Personal") : list.name;
    return { value: list.id, label: `${list.key} · ${name}`, short: name };
  });

  return (
    <FormPage
      open={open}
      testId="precision-new-task"
      title={isZh ? "新建任务" : "New task"}
      description={
        isZh
          ? "输入标题或补充说明即可创建，可附图片、视频和文件（支持 ⌘V 粘贴或拖入）；开启本机 PM AI 后，纯文字也能自动整理标题、描述、标签与排期。"
          : "Enter a title or notes; attach images, videos and files (⌘V or drop). Local PM AI enriches details from text alone or with screenshots."
      }
      submitLabel={
        effectiveAiEnrich
          ? isZh
            ? "AI 创建任务"
            : "Create with AI"
          : isZh
            ? "创建任务"
            : "Create task"
      }
      submitShort={isZh ? "创建" : "Create"}
      submitIcon={effectiveAiEnrich ? <Sparkles /> : <Plus />}
      canSubmit={canSubmit}
      onSubmit={handleSubmit}
      onClose={handleLeave}
      onCancel={() => onOpenChange(false)}
      onFiles={takeFiles}
      failure={error}
      hint={
        <>
          <Kbd>Enter</Kbd>
          <span>{isZh ? "立即创建" : "to create"}</span>
        </>
      }
      choice={
        choices.length > 1 ? (
          <FormChoice
            label={isZh ? "创建到列表" : "Target list"}
            value={targetListId || resolvedDefaultId}
            options={choices}
            onChange={setTargetListId}
            testId="precision-new-task-list"
          />
        ) : undefined
      }
      tools={
        <>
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
          <FormTool
            icon={<Paperclip />}
            label={
              fileCount > 0
                ? isZh
                  ? `添加附件 (${fileCount}/${MAX_NEW_TASK_FILES})`
                  : `Add attachment (${fileCount}/${MAX_NEW_TASK_FILES})`
                : isZh
                  ? "添加图片 / 视频 / 文件"
                  : "Add image / video / file"
            }
            short={isZh ? "附件" : "Attach"}
            disabled={fileCount >= MAX_NEW_TASK_FILES}
            onClick={() => fileInputRef.current?.click()}
            testId="precision-new-task-add-image"
          />
          <FormTool
            icon={<Sparkles />}
            label={isZh ? "本机 PM AI 自动完善" : "Local PM AI enrich"}
            short={isZh ? "AI 完善" : "AI fill"}
            active={effectiveAiEnrich}
            onClick={() => {
              setAiEnrichTouched(true);
              setAiEnrich(!effectiveAiEnrich);
            }}
            testId="precision-new-task-ai-toggle"
          />
        </>
      }
      files={
        fileCount > 0 || staged.problem ? (
          <div className="flex shrink-0 flex-col gap-2">
            <StagedTaskFileList staged={staged} isZh={isZh} />
            {fileCount > 0 ? (
              <span className="text-xs text-foreground-muted">
                {isZh
                  ? "单个文件最大 25 MB；本机 PM AI 只读取其中的图片。"
                  : "Up to 25 MB per file; local PM AI reads the images only."}
              </span>
            ) : null}
          </div>
        ) : undefined
      }
    >
      <FormName
        inputRef={titleInputRef}
        label={isZh ? "任务标题" : "Title"}
        short={
          effectiveAiEnrich
            ? isZh
              ? "标题（可留空，AI 来写）"
              : "Title (AI can write it)"
            : isZh
              ? "任务标题"
              : "Task title"
        }
        value={title}
        onChange={setTitle}
        onEnter={handleSubmit}
        placeholder={
          images.length > 0
            ? isZh
              ? "可留空，由本机 PM AI 根据截图与说明自动生成标题…"
              : "Optional — local PM AI will draft title from screenshot & notes…"
            : effectiveAiEnrich
              ? isZh
                ? "可留空，直接写下方补充说明，由本机 PM AI 自动生成标题…"
                : "Optional — write notes below and local PM AI will draft the title…"
              : isZh
                ? "例如：完善快捷键支持 #odk（支持直接 ⌘V 贴图）"
                : "e.g. Add keyboard shortcuts #odk (or ⌘V paste screenshot)"
        }
        testId="precision-new-task-title"
      />
      <FormText
        label={
          fromNotes
            ? isZh
              ? "任务描述 / 需求速记"
              : "Task description / rough notes"
            : isZh
              ? "补充说明（可选）"
              : "Notes (optional)"
        }
        short={
          fromNotes
            ? isZh
              ? "写下想法或需求，AI 会整理好"
              : "Write it down as it comes; AI sorts it out"
            : isZh
              ? "补充说明（可选）"
              : "Notes (optional)"
        }
        value={notes}
        onChange={setNotes}
        onEnter={handleSubmit}
        placeholder={
          fromNotes
            ? isZh
              ? "直接写下想法、需求或待办细节（无需截图），AI 会自动提炼标题、验收标准与日期…"
              : "Describe your idea or requirement (no screenshot needed) — AI will draft title, checklist, and dates…"
            : isZh
              ? "补充上下文、验收标准或相关链接…"
              : "Add context, acceptance criteria, or links…"
        }
        testId="precision-new-task-notes"
      />
    </FormPage>
  );
}
