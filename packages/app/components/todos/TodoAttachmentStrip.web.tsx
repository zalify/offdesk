import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Image as ImageIcon, Loader2, X } from "lucide-react";
import type { TodoAttachmentInfo } from "@/lib/api";

import {
  getTodoAttachmentObjectUrl,
  peekTodoAttachmentObjectUrl,
} from "@/lib/todoImagePaste";
import { colors } from "@/lib/colors";
import { rem } from "@/lib/rem";

interface TodoAttachmentStripProps {
  todoId: string;
  attachments: TodoAttachmentInfo[];
  uploadingCount?: number;
  onDelete?: (attachmentId: string) => Promise<void>;
}

function AttachmentThumb({
  todoId,
  attachment,
  onOpen,
  onDelete,
}: {
  todoId: string;
  attachment: TodoAttachmentInfo;
  onOpen: (url: string, att: TodoAttachmentInfo) => void;
  onDelete?: (attachmentId: string) => Promise<void>;
}) {
  const [url, setUrl] = useState<string | null>(() => peekTodoAttachmentObjectUrl(attachment.id));
  const [failed, setFailed] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    const cached = peekTodoAttachmentObjectUrl(attachment.id);
    if (cached) {
      setUrl(cached);
      setFailed(false);
      return;
    }
    let active = true;
    void getTodoAttachmentObjectUrl(todoId, attachment.id)
      .then((resolved) => {
        if (active) {
          setUrl(resolved);
          setFailed(false);
        }
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [todoId, attachment.id]);

  return (
    <div
      data-testid={`todo-attachment-${attachment.id}`}
      title={attachment.filename}
      style={{
        position: "relative",
        width: 64,
        height: 64,
        borderRadius: 7,
        border: `1px solid ${colors.lineSoft}`,
        background: colors.bg1,
        overflow: "hidden",
        flexShrink: 0,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {url ? (
        <button
          type="button"
          data-testid={`todo-attachment-open-${attachment.id}`}
          aria-label={`View ${attachment.filename}`}
          onClick={() => onOpen(url, attachment)}
          style={{
            width: "100%",
            height: "100%",
            padding: 0,
            border: "none",
            background: "transparent",
            cursor: "zoom-in",
            display: "block",
          }}
        >
          <img
            src={url}
            alt={attachment.filename}
            style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
          />
        </button>
      ) : failed ? (
        <ImageIcon size={18} color={colors.fg3} />
      ) : (
        <Loader2 size={15} color={colors.fg3} style={{ animation: "spin 1s linear infinite" }} />
      )}

      {onDelete && (
        <button
          type="button"
          data-testid={`todo-attachment-delete-${attachment.id}`}
          aria-label={`Remove ${attachment.filename}`}
          title="Remove image"
          disabled={deleting}
          onClick={(e) => {
            e.stopPropagation();
            if (deleting) return;
            setDeleting(true);
            void onDelete(attachment.id).finally(() => setDeleting(false));
          }}
          style={{
            position: "absolute",
            top: 3,
            right: 3,
            width: 17,
            height: 17,
            borderRadius: "50%",
            border: "none",
            background: "rgb(0 0 0 / 0.65)",
            color: "#fff",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 0,
            cursor: deleting ? "default" : "pointer",
            opacity: deleting ? 0.5 : 1,
          }}
        >
          <X size={10} strokeWidth={2.5} />
        </button>
      )}
    </div>
  );
}

export function TodoAttachmentStrip({
  todoId,
  attachments,
  uploadingCount = 0,
  onDelete,
}: TodoAttachmentStripProps) {
  const [preview, setPreview] = useState<{ url: string; att: TodoAttachmentInfo } | null>(null);

  useEffect(() => {
    if (!preview) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setPreview(null);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [preview]);

  if (attachments.length === 0 && uploadingCount === 0) return null;

  return (
    <>
      <div
        data-testid={`todo-attachments-${todoId}`}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          flexWrap: "wrap",
          marginTop: 4,
        }}
      >
        {attachments.map((att) => (
          <AttachmentThumb
            key={att.id}
            todoId={todoId}
            attachment={att}
            onOpen={(url, info) => setPreview({ url, att: info })}
            onDelete={onDelete}
          />
        ))}
        {uploadingCount > 0 && (
          <div
            data-testid={`todo-attachments-uploading-${todoId}`}
            style={{
              height: 64,
              padding: "0 10px",
              borderRadius: 7,
              border: `1px dashed ${colors.lineSoft}`,
              background: "rgb(var(--color-fg-0) / 0.03)",
              color: colors.fg2,
              fontSize: rem(11.5),
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            <Loader2 size={13} />
            <span>Uploading{uploadingCount > 1 ? ` (${uploadingCount})` : ""}…</span>
          </div>
        )}
      </div>

      {preview &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            data-todo-editor-popover="true"
            data-testid="todo-attachment-lightbox"
            role="dialog"
            aria-label={preview.att.filename}
            onClick={() => setPreview(null)}
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 9999,
              background: "rgb(0 0 0 / 0.78)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 20,
            }}
          >
            <button
              type="button"
              aria-label="Close preview"
              onClick={() => setPreview(null)}
              style={{
                position: "fixed",
                top: 16,
                right: 16,
                width: 34,
                height: 34,
                borderRadius: "50%",
                border: "none",
                background: "rgb(0 0 0 / 0.6)",
                color: "#fff",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              <X size={18} />
            </button>
            <img
              src={preview.url}
              alt={preview.att.filename}
              onClick={(e) => e.stopPropagation()}
              style={{
                maxWidth: "92vw",
                maxHeight: "88vh",
                borderRadius: 8,
                boxShadow: "0 16px 48px rgb(0 0 0 / 0.5)",
                objectFit: "contain",
              }}
            />
          </div>,
          document.body,
        )}
    </>
  );
}
