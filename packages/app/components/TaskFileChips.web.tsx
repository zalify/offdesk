/**
 * Images, videos and files on their way onto a task or a comment, and those already
 * posted with a comment (OFF-215). A picture shows as a small square; anything else as a
 * chip with its kind, name and size.
 *
 * `useStagedTaskFiles` holds what was picked, pasted or dropped until it is sent: each
 * file is checked first (lib/taskAttachments.ts) and what was left out is said in
 * `problem`.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { FileAudio, FileText, Film, Paperclip, X } from "lucide-react";
import { NoticeBanner, UnstyledAction } from "@/components/odk-ui";
import type { CloudAttachmentItem } from "@/lib/cloudClient";
import { cn } from "@/lib/cn";
import { formatAttachmentSize } from "@/lib/formatAttachmentSize";
import { selectTaskFiles } from "@/lib/taskAttachments";
import {
  classifyAttachmentKind,
  type AttachmentMediaKind,
} from "./TaskAttachmentPreviewDialog.web";

export interface StagedTaskFile {
  id: string;
  file: File;
  /** An object URL for a picture; null for a video or a file. */
  previewUrl: string | null;
}

function revoke(items: readonly StagedTaskFile[]): void {
  for (const item of items) {
    if (!item.previewUrl) continue;
    try {
      URL.revokeObjectURL(item.previewUrl);
    } catch {
      // ignore
    }
  }
}

/** Read into memory, so a pasted or dragged file is still there after its source is gone. */
async function keepInMemory(file: File): Promise<File> {
  try {
    const buf = await file.arrayBuffer();
    return new File([buf], file.name || "file", {
      type: file.type,
      lastModified: file.lastModified || Date.now(),
    });
  } catch {
    return file;
  }
}

export interface StagedTaskFiles {
  items: StagedTaskFile[];
  /** What couldn't be added, or the upload that failed. */
  problem: string | null;
  setProblem: (problem: string | null) => void;
  /** Adds the files that pass the checks; resolves with those added. */
  add: (files: File[]) => Promise<StagedTaskFile[]>;
  remove: (id: string) => void;
  clear: () => void;
}

export function useStagedTaskFiles(
  max: number | undefined,
  isZh: boolean,
): StagedTaskFiles {
  const [items, setItems] = useState<StagedTaskFile[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  useEffect(() => () => revoke(itemsRef.current), []);

  const add = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return [];
      const picked = selectTaskFiles(itemsRef.current.length, files, max, isZh);
      setProblem(picked.problem);
      if (picked.accepted.length === 0) return [];
      const kept = await Promise.all(picked.accepted.map(keepInMemory));
      const finiteCap =
        typeof max === "number" && Number.isFinite(max)
          ? Math.max(0, max - itemsRef.current.length)
          : kept.length;
      const staged = kept.slice(0, finiteCap).map((file, i) => ({
        id: `${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        file,
        previewUrl:
          classifyAttachmentKind({ contentType: file.type, name: file.name }) === "image"
            ? URL.createObjectURL(file)
            : null,
      }));
      itemsRef.current = [...itemsRef.current, ...staged];
      setItems(itemsRef.current);
      return staged;
    },
    [max, isZh],
  );

  const remove = useCallback((id: string) => {
    revoke(itemsRef.current.filter((x) => x.id === id));
    itemsRef.current = itemsRef.current.filter((x) => x.id !== id);
    setItems(itemsRef.current);
    setProblem(null);
  }, []);

  const clear = useCallback(() => {
    revoke(itemsRef.current);
    itemsRef.current = [];
    setItems([]);
    setProblem(null);
  }, []);

  return { items, problem, setProblem, add, remove, clear };
}

function KindIcon({ kind, size }: { kind: AttachmentMediaKind; size: number }) {
  if (kind === "video") return <Film size={size} />;
  if (kind === "audio") return <FileAudio size={size} />;
  if (kind === "pdf" || kind === "text") return <FileText size={size} />;
  return <Paperclip size={size} />;
}

function kindLabel(kind: AttachmentMediaKind, isZh: boolean): string {
  if (kind === "image") return isZh ? "图片" : "Image";
  if (kind === "video") return isZh ? "视频" : "Video";
  if (kind === "audio") return isZh ? "音频" : "Audio";
  if (kind === "pdf") return "PDF";
  return isZh ? "文件" : "File";
}

function FileChip({
  kind,
  name,
  size,
  thumbUrl,
  isZh,
  onOpen,
  onRemove,
}: {
  kind: AttachmentMediaKind;
  name: string;
  size: number;
  thumbUrl: string | null;
  isZh: boolean;
  onOpen?: () => void;
  onRemove?: () => void;
}) {
  const label = name || kindLabel(kind, isZh);
  const removeButton = onRemove ? (
    <UnstyledAction
      onClick={onRemove}
      aria-label={isZh ? `移除 ${label}` : `Remove ${label}`}
      className={cn(
        "flex size-5 shrink-0 items-center justify-center rounded-full transition-colors",
        kind === "image" && thumbUrl
          ? "absolute top-0.5 right-0.5 bg-black/65 text-white hover:bg-black/85"
          : "text-foreground-muted hover:bg-danger/10 hover:text-danger",
      )}
    >
      <X size={11} />
    </UnstyledAction>
  ) : null;

  if (kind === "image" && thumbUrl) {
    const picture = (
      <img src={thumbUrl} alt={label} className="size-full object-cover" />
    );
    return (
      <div
        data-testid="task-file-chip"
        data-kind={kind}
        className="relative size-14 shrink-0 overflow-hidden rounded-lg border border-border-outline bg-surface"
      >
        {onOpen ? (
          <UnstyledAction
            onClick={onOpen}
            aria-label={isZh ? `查看 ${label}` : `View ${label}`}
            className="block size-full cursor-zoom-in"
          >
            {picture}
          </UnstyledAction>
        ) : (
          picture
        )}
        {removeButton}
      </div>
    );
  }

  const body = (
    <>
      <span className="flex size-8 shrink-0 items-center justify-center rounded bg-surface-muted text-foreground-muted">
        <KindIcon kind={kind} size={14} />
      </span>
      <span className="flex min-w-0 flex-col text-left">
        <span className="max-w-[150px] truncate text-xs font-medium text-foreground">
          {label}
        </span>
        <span className="font-mono text-[10px] text-foreground-muted">
          {kindLabel(kind, isZh)} · {formatAttachmentSize(size)}
        </span>
      </span>
    </>
  );
  return (
    <div
      data-testid="task-file-chip"
      data-kind={kind}
      className="flex h-14 max-w-full items-center gap-2 rounded-lg border border-border-outline bg-surface px-2 transition-colors hover:border-border-strong"
    >
      {onOpen ? (
        <UnstyledAction
          onClick={onOpen}
          aria-label={isZh ? `查看 ${label}` : `View ${label}`}
          className="flex min-w-0 cursor-pointer items-center gap-2"
        >
          {body}
        </UnstyledAction>
      ) : (
        <div className="flex min-w-0 items-center gap-2">{body}</div>
      )}
      {removeButton}
    </div>
  );
}

/** What's staged for a new task or a comment, with what was left out below it. */
export function StagedTaskFileList({
  staged,
  isZh,
  disabled = false,
  className,
}: {
  staged: StagedTaskFiles;
  isZh: boolean;
  disabled?: boolean;
  className?: string;
}): React.ReactElement | null {
  if (staged.items.length === 0 && !staged.problem) return null;
  return (
    <div className={cn("flex flex-col gap-2", className)} data-testid="task-staged-files">
      {staged.items.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {staged.items.map((item) => (
            <FileChip
              key={item.id}
              kind={classifyAttachmentKind({
                contentType: item.file.type,
                name: item.file.name,
              })}
              name={item.file.name}
              size={item.file.size}
              thumbUrl={item.previewUrl}
              isZh={isZh}
              onRemove={disabled ? undefined : () => staged.remove(item.id)}
            />
          ))}
        </div>
      ) : null}
      {staged.problem ? (
        <NoticeBanner
          tone="danger"
          title={staged.problem}
          data-testid="task-staged-files-problem"
        />
      ) : null}
    </div>
  );
}

function PostedAttachment({
  attachment,
  loadThumb,
  isZh,
  onOpen,
}: {
  attachment: CloudAttachmentItem;
  loadThumb: (attachment: CloudAttachmentItem) => Promise<string>;
  isZh: boolean;
  onOpen: () => void;
}) {
  const kind = classifyAttachmentKind(attachment);
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  useEffect(() => {
    if (kind !== "image") return;
    let cancelled = false;
    void loadThumb(attachment)
      .then((url) => {
        if (!cancelled) setThumbUrl(url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [attachment, kind, loadThumb]);
  return (
    <FileChip
      kind={kind}
      name={attachment.name ?? ""}
      size={attachment.size}
      thumbUrl={thumbUrl}
      isZh={isZh}
      onOpen={onOpen}
    />
  );
}

/** The images, videos and files posted with a comment; each opens in the preview. */
export function PostedAttachmentList({
  attachments,
  loadThumb,
  isZh,
  onOpen,
  className,
}: {
  attachments: readonly CloudAttachmentItem[];
  /** A blob URL of the attachment's small preview (cached by the caller). */
  loadThumb: (attachment: CloudAttachmentItem) => Promise<string>;
  isZh: boolean;
  onOpen: (index: number) => void;
  className?: string;
}): React.ReactElement | null {
  if (attachments.length === 0) return null;
  return (
    <div
      className={cn("flex flex-wrap gap-2", className)}
      data-testid="task-comment-attachments"
    >
      {attachments.map((attachment, index) => (
        <PostedAttachment
          key={attachment.id}
          attachment={attachment}
          loadThumb={loadThumb}
          isZh={isZh}
          onOpen={() => onOpen(index)}
        />
      ))}
    </div>
  );
}
