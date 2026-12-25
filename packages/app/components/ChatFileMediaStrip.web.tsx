import React, { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ImageOff, Play } from "lucide-react";
import { UnstyledAction } from "@/components/odk-ui";
import { cn } from "@/lib/cn";
import { readFile, RemoteFileError } from "@/lib/api";
import {
  remoteFileBlobUrl,
  sentAttachmentName,
} from "@/lib/precisionChatAttachments";
import type { LocalMediaRef } from "@/lib/precisionChatMarkdown";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";
import {
  MediaLightbox,
  type MediaLightboxItem,
} from "./MediaLightbox.web";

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
  const name = sentAttachmentName(item.path);
  // Videos load only when opened: a thumbnail isn't worth reading the whole file.
  const query = useQuery(
    { ...remoteFileBlobQuery(machineId, item.path, cwd), enabled: item.kind === "image" },
    odkQueryClient,
  );
  const failed = item.kind === "image" && query.isError;
  const missing =
    failed && query.error instanceof RemoteFileError && query.error.code === "not_found";

  if (item.kind === "image" && query.data) {
    return (
      <UnstyledAction
        className="group relative inline-flex max-h-[240px] max-w-[260px] min-h-[64px] min-w-[64px] shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border-outline/80 bg-surface shadow-2xs transition-colors hover:border-foreground-muted/60"
        title={item.path}
        aria-label={isZh ? `查看 ${name}` : `View ${name}`}
        data-testid="chat-file-media-thumb"
        onClick={onOpen}
      >
        <img
          src={query.data}
          alt={name}
          className="block h-auto max-h-[240px] w-auto max-w-[260px] object-contain"
        />
        <span className="pointer-events-none absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/70 via-black/45 to-transparent px-2.5 pb-1.5 pt-4 text-left font-mono text-[11px] text-white/95 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
          {name}
        </span>
      </UnstyledAction>
    );
  }

  if (item.kind === "video") {
    return (
      <UnstyledAction
        className="group relative flex h-[112px] w-[180px] shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border-outline/80 bg-neutral-900 shadow-2xs transition-colors hover:border-foreground-muted/60"
        title={item.path}
        aria-label={isZh ? `播放 ${name}` : `Play ${name}`}
        data-testid="chat-file-media-thumb"
        onClick={onOpen}
      >
        <span className="flex size-10 items-center justify-center rounded-full border border-white/25 bg-white/15 text-white shadow-md backdrop-blur-md transition-transform duration-150 group-hover:scale-105">
          <Play size={18} strokeWidth={2} className="translate-x-0.5 fill-current" />
        </span>
        <span className="pointer-events-none absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/80 via-black/45 to-transparent px-2.5 py-1 text-left font-mono text-[11px] text-white/90">
          {name}
        </span>
      </UnstyledAction>
    );
  }

  return (
    <UnstyledAction
      className="group relative flex h-[120px] w-[160px] shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border-outline/80 bg-surface shadow-2xs transition-colors hover:border-foreground-muted/60"
      title={item.path}
      aria-label={isZh ? `查看 ${name}` : `View ${name}`}
      data-testid="chat-file-media-thumb"
      onClick={onOpen}
    >
      {failed ? (
        <span className="flex flex-col items-center gap-1.5 px-2 text-center text-[11.5px] text-foreground-muted">
          <ImageOff size={18} strokeWidth={1.75} />
          {missing ? (isZh ? "文件已不在" : "File is gone") : isZh ? "读取失败" : "Couldn't load"}
        </span>
      ) : (
        <span className="h-full w-full animate-pulse bg-surface-hover/60" />
      )}
    </UnstyledAction>
  );
}

/**
 * Thumbnails of the images a user attached to their message, read from the
 * machine through the Hub (the same `fs/read` the file preview uses); one
 * opens the media lightbox at full size. Files an agent reply names are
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
  /** When provided, routes clicks into the unified viewer instead of the fallback lightbox. */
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

  const lightboxItems = useMemo<MediaLightboxItem[]>(
    () =>
      resolved.map((r) => {
        const cachedThumb =
          r.item.kind === "image"
            ? odkQueryClient.getQueryData<string>(
                odkQueryKeys.remoteFileBlob(r.machineId, r.item.path),
              )
            : undefined;
        return {
          id: `${r.machineId}:${r.item.path}`,
          name: sentAttachmentName(r.item.path),
          subtitle: r.item.path,
          kind: r.item.kind,
          thumbSrc: cachedThumb,
          resolveUrl: async () => {
            try {
              return await odkQueryClient.fetchQuery(
                remoteFileBlobQuery(r.machineId, r.item.path, cwd),
              );
            } catch (err) {
              if (err instanceof RemoteFileError && err.code === "not_found") {
                throw new Error(
                  isZh
                    ? "这个文件已经不在电脑上了"
                    : "This file is no longer on the computer",
                );
              }
              throw err;
            }
          },
        };
      }),
    // Re-read cached thumbnail URLs whenever the lightbox opens so loaded thumbs show immediately.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cwd, isZh, resolved, openIndex !== null],
  );

  if (resolved.length === 0) return null;
  return (
    <div
      className={cn(
        "flex max-w-full flex-wrap items-end gap-2",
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
        <MediaLightbox
          open
          items={lightboxItems}
          activeIndex={openIndex}
          onSelectIndex={setOpenIndex}
          onClose={() => setOpenIndex(null)}
          isZh={isZh}
        />
      ) : null}
    </div>
  );
}
