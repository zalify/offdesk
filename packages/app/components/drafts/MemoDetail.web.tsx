import { useEffect, useState } from "react";
import {
  Archive,
  AtSign,
  CheckSquare,
  Copy,
  FileText,
  Pencil,
  RotateCcw,
  Share2,
  Trash2,
} from "lucide-react";
import type { DraftInfo } from "@/lib/api";
import { formatFullTimestamp, draftDisplayTitle } from "@/lib/draftTags";
import { useI18n } from "@/lib/i18n";
import { hydrateDraft } from "@/lib/usePrecisionHubState";
import { showNotice } from "@/lib/workspaceToast";
import {
  ConfirmDeleteDialog,
  DetailBar,
  DetailBarAction,
  DetailBarButton,
  DetailBarMenu,
  DetailBody,
  DetailTitle,
  Input,
  MenuItem,
  MenuSeparator,
  Textarea,
  UnstyledAction,
  useDetailFrame,
} from "@/components/odk-ui";
import { CompactMemoMarkdown } from "../DraftArtifactPreview.web";
import { OutputChatAction, type OutputMade } from "../PrecisionOutputsParts.web";
import { LazyShareButton } from "../draftdb/ShareControl.web";

/** One memo, opened from the list: read it, change it, or make a doc or a task of it. */
export function MemoDetail({
  memo: summary,
  made = null,
  activeMachineId = null,
  onSave,
  onCopy,
  onArchive,
  onDelete,
  onSelectTag,
  onShareCreated,
  onPromoteToDoc,
  onTurnIntoTodo,
  onSend,
}: {
  memo: DraftInfo;
  /** Who wrote it and when. */
  made?: OutputMade | null;
  activeMachineId?: string | null;
  onSave: (draft: DraftInfo, patch: { title: string; content: string }) => Promise<void>;
  onCopy: (draft: DraftInfo) => void;
  onArchive: (draft: DraftInfo) => void;
  onDelete: (draft: DraftInfo) => Promise<void>;
  onSelectTag: (tag: string) => void;
  onShareCreated?: () => void;
  onPromoteToDoc: (draft: DraftInfo) => Promise<void>;
  onTurnIntoTodo: (draft: DraftInfo) => void;
  onSend?: (draft: DraftInfo) => void;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const touch = useDetailFrame().density === "touch";
  const [full, setFull] = useState<DraftInfo | null>(null);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  // The list only has the beginning of a long memo
  useEffect(() => {
    if (!summary.summary_only) {
      setFull(null);
      return;
    }
    let cancelled = false;
    void hydrateDraft(summary)
      .then((next) => {
        if (!cancelled) setFull(next);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [summary.id, summary.summary_only, summary.updated_at]);

  const memo = summary.summary_only && full?.id === summary.id ? full : summary;
  const complete = !memo.summary_only;
  const body = complete ? memo.content : (memo.content_preview ?? memo.content);
  const name = draftDisplayTitle(memo, 40);

  const run = async (action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  const save = () => {
    if (!title.trim() && !content.trim()) {
      setError(isZh ? "闪念内容不能为空" : "Memo cannot be empty.");
      return;
    }
    void run(async () => {
      await onSave(memo, { title: title.trim(), content });
      setEditing(false);
    });
  };

  return (
    <div data-testid="memo-detail" className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface">
      <DetailBar
        actions={
          editing ? (
            <>
              <DetailBarButton
                disabled={busy}
                onClick={() => {
                  setEditing(false);
                  setError(null);
                }}
              >
                {isZh ? "取消" : "Cancel"}
              </DetailBarButton>
              <DetailBarButton
                primary
                busy={busy}
                disabled={busy}
                data-testid="memo-detail-save"
                onClick={save}
              >
                {isZh ? "保存" : "Save"}
              </DetailBarButton>
            </>
          ) : (
            <>
              <DetailBarAction
                label={isZh ? "编辑" : "Edit"}
                disabled={!complete}
                data-testid="memo-detail-edit"
                onClick={() => {
                  setTitle(memo.title);
                  setContent(memo.content);
                  setError(null);
                  setEditing(true);
                }}
              >
                <Pencil />
              </DetailBarAction>
              <OutputChatAction made={made} />
              <LazyShareButton
                targetId={memo.id}
                compact={touch}
                size={touch ? "icon-lg" : "icon-sm"}
                testId="memo-detail-share"
                onCreated={onShareCreated}
              >
                <Share2 size={touch ? 19 : 16} strokeWidth={1.8} />
              </LazyShareButton>
            </>
          )
        }
        menu={
          editing ? null : (
            <DetailBarMenu testId="memo-detail-more">
              <MenuItem
                onClick={() => {
                  onCopy(memo);
                  showNotice(isZh ? "已复制" : "Copied");
                }}
              >
                <Copy />
                <span>{isZh ? "复制内容" : "Copy"}</span>
              </MenuItem>
              {onSend ? (
                <MenuItem onClick={() => onSend(memo)}>
                  <AtSign />
                  <span>{isZh ? "在对话中引用" : "Cite in chat"}</span>
                </MenuItem>
              ) : null}
              <MenuItem
                disabled={busy}
                data-testid="memo-detail-promote"
                onClick={() => void run(() => onPromoteToDoc(memo))}
              >
                <FileText />
                <span>{isZh ? "转为文档" : "Make it a doc"}</span>
              </MenuItem>
              <MenuItem onClick={() => onTurnIntoTodo(memo)}>
                <CheckSquare />
                <span>{isZh ? "转为任务" : "Make it a task"}</span>
              </MenuItem>
              <MenuSeparator />
              <MenuItem onClick={() => onArchive(memo)}>
                {memo.archived ? <RotateCcw /> : <Archive />}
                <span>
                  {memo.archived ? (isZh ? "取消归档" : "Unarchive") : isZh ? "归档" : "Archive"}
                </span>
              </MenuItem>
              <MenuItem variant="destructive" onClick={() => setDeleting(true)}>
                <Trash2 />
                <span>{isZh ? "删除" : "Delete"}</span>
              </MenuItem>
            </DetailBarMenu>
          )
        }
      >
        {made ? (
          <DetailTitle
            value={memo.title.trim() || (isZh ? "闪念" : "Memo")}
            meta={made.meta}
            picture={made.picture}
          />
        ) : null}
      </DetailBar>

      <DetailBody className="gap-3">
        {error ? (
          <div role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-[13px] text-danger">
            {error}
          </div>
        ) : null}
        {editing ? (
          <>
            <Input
              data-testid="memo-detail-title-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={isZh ? "标题（可不填）" : "Title (optional)"}
              aria-label={isZh ? "标题" : "Title"}
              className="font-semibold"
            />
            <Textarea
              autoFocus
              data-testid="memo-detail-content-input"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              aria-label={isZh ? "内容" : "Text"}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  save();
                }
              }}
              className="min-h-[200px] flex-1 leading-relaxed"
            />
          </>
        ) : (
          <>
            {memo.title.trim() ? (
              <h1 className="odk-selectable m-0 text-xl font-semibold text-foreground">
                {memo.title}
              </h1>
            ) : null}
            <div className="text-[13px] tabular-nums text-muted-foreground">
              {formatFullTimestamp(memo.created_at)}
            </div>
            <div className="odk-selectable text-[15px] leading-relaxed text-foreground">
              <CompactMemoMarkdown
                content={body}
                sourceMachineId={memo.source_machine_id}
                activeMachineId={activeMachineId}
                onSelectTag={onSelectTag}
              />
            </div>
            {(memo.tags ?? []).length > 0 ? (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {(memo.tags ?? []).map((tag) => (
                  <UnstyledAction
                    key={tag}
                    onClick={() => onSelectTag(tag)}
                    className="inline-flex h-6 items-center rounded-md bg-secondary px-2 text-xs text-secondary-foreground transition-colors hover:bg-secondary/80"
                  >
                    #{tag}
                  </UnstyledAction>
                ))}
              </div>
            ) : null}
          </>
        )}
      </DetailBody>
      <ConfirmDeleteDialog
        open={deleting}
        name={name}
        onClose={() => setDeleting(false)}
        onDelete={() => onDelete(memo)}
      />
    </div>
  );
}
