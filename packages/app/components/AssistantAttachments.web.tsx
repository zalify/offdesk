// Image attachments of the 助理 composer and thread: upload chips above the field, and thumbnails
// for owner lines that carry `[Attached image: path]` markers.

import { FileImage, Loader2, RotateCcw, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { RemoteFileError, readRange, uploadAbort, uploadBegin, uploadChunk, uploadEnd } from "@/lib/api";
import {
  ASSISTANT_UPLOAD_DIR,
  MAX_ASSISTANT_IMAGES,
  attachFilename,
  imageMimeFromPath,
  pathBasename,
  splitAttachMessage,
  validateAssistantImage,
} from "@/lib/assistantAttach";
import { isAbortError, uploadToDirectory } from "@/lib/fileManager";
import { base64ToBytes } from "@/lib/filePreview";

export interface AttachmentItem {
  id: string;
  name: string;
  previewUrl: string;
  state: "uploading" | "done" | "error";
  path?: string;
  error?: string;
}

/** What a sent message remembers of its images, to draw the optimistic bubble. */
export interface SentImage {
  name: string;
  previewUrl: string;
}

function describeUploadError(err: unknown): string {
  if (err instanceof RemoteFileError && err.status === 507) return "电脑磁盘满了，传不上去。";
  if (err instanceof RemoteFileError && err.status === 413) return "图片太大，传不上去。";
  return "没传上去，点重试。";
}

/** Staged images of one composer, each uploaded to `machineId` as soon as it is added. */
export function useAttachments(machineId: string) {
  const [items, setItems] = useState<AttachmentItem[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const files = useRef(new Map<string, { file: File; abort: AbortController }>());
  const itemsRef = useRef<AttachmentItem[]>([]);
  itemsRef.current = items;

  const patch = useCallback((id: string, next: Partial<AttachmentItem>) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...next } : it)));
  }, []);

  const upload = useCallback(
    async (id: string) => {
      const entry = files.current.get(id);
      if (!entry) return;
      entry.abort = new AbortController();
      patch(id, { state: "uploading", error: undefined });
      try {
        const res = await uploadToDirectory({
          machineId,
          destDir: ASSISTANT_UPLOAD_DIR,
          file: entry.file,
          onConflict: "keep_both",
          signal: entry.abort.signal,
          api: { uploadBegin, uploadChunk, uploadEnd, uploadAbort },
        });
        if (files.current.has(id)) patch(id, { state: "done", path: res.path });
      } catch (err) {
        if (isAbortError(err)) return;
        patch(id, { state: "error", error: describeUploadError(err) });
      }
    },
    [machineId, patch],
  );

  const add = useCallback(
    (picked: File[]) => {
      if (!machineId || picked.length === 0) return;
      const room = MAX_ASSISTANT_IMAGES - itemsRef.current.length;
      const accepted: AttachmentItem[] = [];
      let complaint: string | null = null;
      for (const file of picked) {
        const problem = validateAssistantImage(file);
        if (problem) {
          complaint = problem;
          continue;
        }
        if (accepted.length >= room) {
          complaint = `一次最多附 ${MAX_ASSISTANT_IMAGES} 张图片。`;
          break;
        }
        const name = attachFilename(file, itemsRef.current.length + accepted.length + 1);
        const id = `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        files.current.set(id, {
          file: new File([file], name, { type: file.type || "image/png" }),
          abort: new AbortController(),
        });
        accepted.push({ id, name, previewUrl: URL.createObjectURL(file), state: "uploading" });
      }
      setNotice(complaint);
      if (accepted.length === 0) return;
      setItems((prev) => [...prev, ...accepted]);
      for (const it of accepted) void upload(it.id);
    },
    [machineId, upload],
  );

  const remove = useCallback((id: string) => {
    const entry = files.current.get(id);
    entry?.abort.abort();
    files.current.delete(id);
    setItems((prev) => {
      const gone = prev.find((it) => it.id === id);
      if (gone) URL.revokeObjectURL(gone.previewUrl);
      return prev.filter((it) => it.id !== id);
    });
  }, []);

  /** Hand the staged images to a send; `restore` puts them back if the send fails. */
  const take = useCallback((): AttachmentItem[] => {
    const taken = itemsRef.current;
    files.current.clear();
    setItems([]);
    setNotice(null);
    return taken;
  }, []);

  const restore = useCallback((back: AttachmentItem[]) => {
    for (const it of back) {
      // The upload is already on the machine; only the retry source is gone, which `done` never needs.
      files.current.set(it.id, { file: new File([], it.name), abort: new AbortController() });
    }
    setItems((prev) => [...back, ...prev]);
  }, []);

  // Leaving the composer drops what is still uploading.
  useEffect(
    () => () => {
      for (const entry of files.current.values()) entry.abort.abort();
      for (const it of itemsRef.current) URL.revokeObjectURL(it.previewUrl);
    },
    [],
  );

  return {
    items,
    notice,
    setNotice,
    add,
    remove,
    retry: upload,
    take,
    restore,
    uploading: items.some((it) => it.state === "uploading"),
    failed: items.some((it) => it.state === "error"),
  };
}

export function AttachmentStrip({
  items,
  phone,
  onRemove,
  onRetry,
}: {
  items: AttachmentItem[];
  phone: boolean;
  onRemove: (id: string) => void;
  onRetry: (id: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className="odk-as-chips" data-testid="assistant-attachments">
      {items.map((it) => (
        <div
          key={it.id}
          className="odk-as-chip"
          data-testid="assistant-attachment"
          data-state={it.state}
          title={it.error ?? it.name}
        >
          <img src={it.previewUrl} alt={it.name} />
          {it.state === "uploading" && (
            <span className="odk-as-chip-over" data-testid="assistant-attachment-spinner" aria-label="上传中">
              <Loader2 size={18} aria-hidden className="odk-as-spin" />
            </span>
          )}
          {it.state === "error" && (
            <button
              type="button"
              className="odk-as-chip-over odk-as-chip-err"
              data-testid="assistant-attachment-retry"
              aria-label="重试上传"
              onClick={() => onRetry(it.id)}
            >
              <RotateCcw size={16} aria-hidden />
            </button>
          )}
          <button
            type="button"
            className="odk-as-chip-x"
            data-testid="assistant-attachment-remove"
            aria-label={`移除 ${it.name}`}
            data-phone={phone ? "true" : undefined}
            onClick={() => onRemove(it.id)}
          >
            <X size={12} aria-hidden />
          </button>
        </div>
      ))}
    </div>
  );
}

// --- thumbnails of files that already live on a machine ------------------------------------------

const urlCache = new Map<string, Promise<string>>();

function loadMachineImage(machineId: string, path: string): Promise<string> {
  const key = `${machineId}:${path}`;
  const cached = urlCache.get(key);
  if (cached) return cached;
  const task = (async () => {
    const parts: Uint8Array[] = [];
    let offset = 0;
    for (;;) {
      const range = await readRange(machineId, path, offset, 4 * 1024 * 1024);
      const bytes = base64ToBytes(range.data_base64);
      parts.push(bytes);
      offset += bytes.length;
      if (range.eof || bytes.length === 0) break;
    }
    return URL.createObjectURL(new Blob(parts as BlobPart[], { type: imageMimeFromPath(path) }));
  })();
  urlCache.set(key, task);
  task.catch(() => urlCache.delete(key));
  return task;
}

/** One image of a machine as a thumbnail; a file chip with its name when it cannot be read. */
export function MachineImage({ machineId, path }: { machineId: string; path: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setUrl(null);
    setFailed(false);
    if (!machineId) {
      setFailed(true);
      return;
    }
    loadMachineImage(machineId, path).then(
      (u) => live && setUrl(u),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [machineId, path]);
  const name = pathBasename(path);
  if (failed) {
    return (
      <span className="odk-as-filechip" data-testid="assistant-message-file" title={path}>
        <FileImage size={14} aria-hidden />
        {name}
      </span>
    );
  }
  return (
    <a
      className="odk-as-thumb"
      data-testid="assistant-message-image"
      data-loaded={url ? "true" : "false"}
      href={url ?? undefined}
      target="_blank"
      rel="noreferrer"
      title={name}
    >
      {url ? <img src={url} alt={name} /> : <Loader2 size={16} aria-hidden className="odk-as-spin" />}
    </a>
  );
}

/** An owner line: its words, and under them the images it points at (or `sent` while optimistic). */
export function OwnerBubble({
  text,
  machineId,
  sent,
}: {
  text: string;
  machineId: string;
  sent?: SentImage[];
}) {
  const { text: words, paths } = splitAttachMessage(text);
  const hasImages = paths.length > 0 || (sent?.length ?? 0) > 0;
  return (
    <div className="odk-as-bubble">
      {words}
      {hasImages && (
        <div className="odk-as-thumbs" data-has-text={words ? "true" : "false"}>
          {sent && sent.length > 0
            ? sent.map((img) => (
                <span key={img.previewUrl} className="odk-as-thumb" data-testid="assistant-message-image" data-loaded="true">
                  <img src={img.previewUrl} alt={img.name} />
                </span>
              ))
            : paths.map((p) => <MachineImage key={p} machineId={machineId} path={p} />)}
        </div>
      )}
    </div>
  );
}
