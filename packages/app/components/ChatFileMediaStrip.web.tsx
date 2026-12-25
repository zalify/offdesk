import React, { useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ImageOff, Play } from "lucide-react";
import { UnstyledAction } from "@/components/odk-ui";
import { cn } from "@/lib/cn";
import { readFile, RemoteFileError } from "@/lib/api";
import type { CloudAttachmentItem } from "@/lib/cloudClient";
import {
  remoteFileBlobUrl,
  sentAttachmentPreviewItems,
} from "@/lib/precisionChatAttachments";
import type { LocalMediaRef } from "@/lib/precisionChatMarkdown";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";
import { TaskAttachmentPreviewDialog } from "./TaskAttachmentPreviewDialog.web";

const BLOB_QUERY_PREFIX = "remote-file-blob";

// A thumbnail's blob: URL lives as long as its cache entry.
let revokeSubscribed = false;
function ensureBlobRevoke() {
  if (revokeSubscribed) return;
  revokeSubscribed = true;
  odkQueryClient.getQueryCache().subscribe((event) => {
    if (event.type !== "removed") return;
    const key = event.query.queryKey;
    if (key[2] !== BLOB_QUERY_PREFIX) return;
    const url = event.query.state.data;
    if (typeof url === "string" && url.startsWith("blob:")) {
      URL.revokeObjectURL(url);
    }
  });
}

function remoteFileBlobQuery(machineId: string, path: string, cwd?: string) {
  return {
    queryKey: odkQueryKeys.remoteFileBlob(machineId, path),
    queryFn: async () => remoteFileBlobUrl(await readFile(machineId, path, cwd)),
    staleTime: Infinity,
    gcTime: 10 * 60_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  };
}

function MediaThumb({
  item,
  machineId,
  cwd,
  isZh,
  onOpen,
}: {
  item: LocalMediaRef;
  machineId: string;
  cwd?: string;
  isZh: boolean;
  onOpen: () => void;
}) {
  const name = item.path.split("/").pop() || item.path;
  // Videos load only when opened: a thumbnail isn't worth reading the whole file.
  const query = useQuery(
    { ...remoteFileBlobQuery(machineId, item.path, cwd), enabled: item.kind === "image" },
    odkQueryClient,
  );
  const failed = item.kind === "image" && query.isError;
  const missing =
    failed && query.error instanceof RemoteFileError && query.error.code === "not_found";
  return (
    <UnstyledAction
      className="group relative flex h-[120px] w-[160px] shrink-0 items-center justify-center overflow-hidden rounded-[10px] border border-border-outline bg-surface hover:border-foreground-muted/60"
      title={item.path}
      aria-label={isZh ? `查看 ${name}` : `View ${name}`}
      data-testid="chat-file-media-thumb"
      onClick={onOpen}
    >
      {item.kind === "image" && query.data ? (
        <img src={query.data} alt={name} className="h-full w-full object-cover" />
      ) : item.kind === "video" ? (
        <span className="flex flex-col items-center gap-1.5 text-foreground-muted">
          <Play size={22} strokeWidth={1.75} />
        </span>
      ) : failed ? (
        <span className="flex flex-col items-center gap-1.5 px-2 text-center text-[11.5px] text-foreground-muted">
          <ImageOff size={18} strokeWidth={1.75} />
          {missing ? (isZh ? "文件已不在" : "File is gone") : isZh ? "读取失败" : "Couldn't load"}
        </span>
      ) : (
        <span className="h-full w-full animate-pulse bg-surface-hover/60" />
      )}
      <span className="absolute inset-x-0 bottom-0 truncate bg-background/80 px-2 py-0.5 text-left font-mono text-[11px] text-foreground-secondary">
        {name}
      </span>
    </UnstyledAction>
  );
}

/**
 * Thumbnails of the images a user attached to their message, read from the
 * machine through the Hub (the same `fs/read` the file preview uses); one
 * opens the attachment preview at full size. Files an agent reply names are
 * plain links, not thumbnails (OFF-195).
 */
export function ChatFileMediaStrip({
  items,
  machineId,
  cwd,
  isZh,
  align = "start",
  onOpenMedia,
}: {
  items: readonly LocalMediaRef[];
  /** The conversation's machine, for paths whose link didn't name one. */
  machineId: string;
  cwd?: string;
  isZh: boolean;
  align?: "start" | "end";
  /** When provided, routes clicks into the unified right-side content viewer instead of a modal dialog. */
  onOpenMedia?: (
    item: LocalMediaRef,
    gallery: readonly LocalMediaRef[],
  ) => void;
}) {
  ensureBlobRevoke();
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const resolved = useMemo(
    () =>
      items
        .map((item) => ({ item, machineId: item.machineId || machineId }))
        .filter((r) => r.machineId),
    [items, machineId],
  );
  const previewItems = useMemo(
    () => sentAttachmentPreviewItems(resolved.map((r) => r.item.path)),
    [resolved],
  );
  const resolveBlobUrl = useCallback(
    async (att: CloudAttachmentItem) => {
      const target = resolved.find((r) => r.item.path === att.url);
      if (!target) throw new Error(isZh ? "电脑没有连接" : "The computer isn't connected");
      try {
        return await odkQueryClient.fetchQuery(
          remoteFileBlobQuery(target.machineId, att.url, cwd),
        );
      } catch (err) {
        if (err instanceof RemoteFileError && err.code === "not_found") {
          throw new Error(
            isZh ? "这个文件已经不在电脑上了" : "This file is no longer on the computer",
          );
        }
        throw err;
      }
    },
    [cwd, isZh, resolved],
  );
  if (resolved.length === 0) return null;
  return (
    <div
      className={cn(
        "flex max-w-full flex-wrap gap-2",
        align === "end" && "justify-end",
      )}
      data-testid="chat-file-media-strip"
    >
      {resolved.map((r, index) => (
        <MediaThumb
          key={r.item.path}
          item={r.item}
          machineId={r.machineId}
          cwd={cwd}
          isZh={isZh}
          onOpen={() => {
            if (onOpenMedia) {
              onOpenMedia(
                r.item,
                resolved.map((entry) => entry.item),
              );
              return;
            }
            setOpenIndex(index);
          }}
        />
      ))}
      {!onOpenMedia && openIndex !== null ? (
        <TaskAttachmentPreviewDialog
          open
          onOpenChange={(open) => {
            if (!open) setOpenIndex(null);
          }}
          attachments={previewItems}
          activeIndex={openIndex}
          onSelectIndex={setOpenIndex}
          resolveBlobUrl={resolveBlobUrl}
          isZh={isZh}
        />
      ) : null}
    </div>
  );
}
