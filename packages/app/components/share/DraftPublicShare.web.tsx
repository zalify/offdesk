// Sharing a draft or a page artifact with anyone: a copy goes to Offdesk Cloud, which gives it
// a public link. The Hub that keeps it can't be reached by others, so its own links only open
// here.
import React, { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  Button,
  SegmentedControl,
  SegmentedControlItem,
  Skeleton,
} from "@/components/odk-ui";
import { getBaseUrl, getDraft } from "@/lib/api";
import type { CloudSharedPage, CloudWorkspaceState } from "@/lib/cloudClient";
import { useCloudWorkspaceContext } from "@/lib/cloudWorkspaceContext";
import { useOdkUiStore } from "@/lib/odkUiStore";
import {
  PUBLIC_LINK_ENDS,
  buildPublicPage,
  endOption,
  isPublicHubUrl,
} from "@/lib/publicPage";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";
import { loadRemoteImageDataUrl } from "../DraftArtifactPreview.web";
import { PublicLinkRow, StopSharingButton, copyLink, shareErrorText } from "./PublicLink.web";

/**
 * The Cloud workspace drafts are shared through, or null where the Hub's own links are used:
 * someone running their Hub at a public address without Offdesk Cloud.
 */
export function useDraftShareCloud(): CloudWorkspaceState | null {
  const cloud = useCloudWorkspaceContext();
  if (!cloud) return null;
  const hubUrl = getBaseUrl() || window.location.origin;
  return cloud.status === "logged-out" && isPublicHubUrl(hubUrl) ? null : cloud;
}

/** Whether the Hub's own share links open for people elsewhere. */
export const hubIsPublic = (): boolean => isPublicHubUrl(getBaseUrl() || window.location.origin);

/** The public page of a draft or a page artifact; only asked for once signed in. */
export function useSharedPage(cloud: CloudWorkspaceState | null, draftId: string) {
  return useQuery<CloudSharedPage | null, Error>(
    {
      queryKey: odkQueryKeys.cloudSharedPage(cloud?.baseUrl ?? "", draftId),
      queryFn: () => cloud!.fetchSharedPage(draftId),
      enabled: cloud?.status === "connected",
      staleTime: 60_000,
      retry: 1,
    },
    odkQueryClient,
  );
}

export const isLive = (page: CloudSharedPage | null | undefined): boolean =>
  Boolean(page && (page.expiresAt === null || Date.parse(page.expiresAt) > Date.now()));

const sameNumber = (a: number | null | undefined, b: number | null) => a === b;

/** How long a link lasts: one of PUBLIC_LINK_ENDS. */
export function EndPicker({
  value,
  disabled,
  isZh,
  onPick,
}: {
  value: number | null | undefined;
  disabled?: boolean;
  isZh: boolean;
  onPick: (days: number | null) => void;
}) {
  return (
    <SegmentedControl size="sm" className="w-full" data-testid="public-link-end">
      {PUBLIC_LINK_ENDS.map((o) => (
        <SegmentedControlItem
          key={o.en}
          className="flex-1"
          disabled={disabled}
          aria-pressed={sameNumber(value, o.days)}
          data-testid={`public-link-end-${o.days ?? "never"}`}
          onClick={() => {
            if (!sameNumber(value, o.days)) onPick(o.days);
          }}
        >
          {isZh ? o.zh : o.en}
        </SegmentedControlItem>
      ))}
    </SegmentedControl>
  );
}

/** What is put on Cloud: the page as it is now. */
export type PublicPageSource = () => Promise<{ title: string; content: string; missingImages: string[] }>;

const draftPage = (draftId: string, isZh: boolean): PublicPageSource => async () => {
  const draft = await getDraft(draftId);
  const title = draft.title.trim() || (isZh ? "未命名" : "Untitled");
  const built = await buildPublicPage(
    { title, content: draft.content },
    async (host, path) => {
      const image = await loadRemoteImageDataUrl(host, path, draft.source_machine_id);
      return image.ok ? image.dataUrl : null;
    },
    isZh,
  );
  return { title, ...built };
};

export function DraftPublicSharePanel(props: {
  cloud: CloudWorkspaceState;
  draftId: string;
  isZh: boolean;
  onClose: () => void;
}) {
  return <PublicSharePanel {...props} load={draftPage(props.draftId, props.isZh)} />;
}

/** The share panel of anything that has a page on Cloud; `draftId` is what the page is of. */
export function PublicSharePanel({
  cloud,
  draftId,
  isZh,
  onClose,
  load,
}: {
  cloud: CloudWorkspaceState;
  draftId: string;
  isZh: boolean;
  onClose: () => void;
  load: PublicPageSource;
}) {
  const query = useSharedPage(cloud, draftId);
  const page = query.data;
  const [days, setDays] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [missing, setMissing] = useState<string[]>([]);

  const store = (next: CloudSharedPage | null) =>
    odkQueryClient.setQueryData(odkQueryKeys.cloudSharedPage(cloud.baseUrl, draftId), next);

  const publish = useMutation(
    {
      mutationFn: async (expiresInDays: number | null | undefined) => {
        const built = await load();
        const shared = await cloud.sharePage(draftId, {
          title: built.title,
          content: built.content,
          ...(expiresInDays === undefined ? {} : { expiresInDays }),
        });
        return { shared, missing: built.missingImages };
      },
      onSuccess: async (result, expiresInDays) => {
        setMissing(result.missing);
        if (expiresInDays !== undefined) setCopied(await copyLink(result.shared.url));
        store(result.shared);
      },
    },
    odkQueryClient,
  );
  const changeEnd = useMutation(
    {
      mutationFn: (expiresInDays: number | null) => cloud.sharePage(draftId, { expiresInDays }),
      onSuccess: store,
    },
    odkQueryClient,
  );
  const stop = useMutation(
    {
      mutationFn: () => cloud.unsharePage(draftId),
      onSuccess: () => {
        setCopied(false);
        setMissing([]);
        store(null);
      },
    },
    odkQueryClient,
  );

  const busy = publish.isPending || changeEnd.isPending || stop.isPending;
  const error = publish.error ?? changeEnd.error ?? stop.error;
  const clearErrors = () => {
    publish.reset();
    changeEnd.reset();
    stop.reset();
  };
  const muted = "text-xs leading-relaxed text-foreground-muted";

  if (cloud.status === "logged-out") {
    return (
      <div className="flex flex-col gap-3" data-testid="draft-public-share-signed-out">
        <p className={muted}>
          {isZh
            ? "公开链接放在 Offdesk Cloud 上，登录后才能创建。"
            : "Public links are kept on Offdesk Cloud. Sign in to make one."}
        </p>
        <Button
          variant="primary"
          size="sm"
          data-testid="draft-public-share-sign-in"
          onClick={() => {
            onClose();
            const ui = useOdkUiStore.getState();
            ui.setSettingsSection("account");
            ui.setActiveNav("settings");
          }}
        >
          {isZh ? "去登录" : "Sign in"}
        </Button>
      </div>
    );
  }

  if (page === undefined) {
    return query.isError ? (
      <div className="flex flex-col gap-3">
        <p className="text-xs text-destructive-foreground" role="alert">
          {shareErrorText(query.error, isZh)}
        </p>
        <Button size="sm" variant="outline" onClick={() => void query.refetch()}>
          {isZh ? "重试" : "Retry"}
        </Button>
      </div>
    ) : cloud.status === "connected" || cloud.status === "loading" ? (
      <div className="flex flex-col gap-3" aria-busy="true">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-8 w-full" />
      </div>
    ) : (
      <p className={muted}>
        {isZh ? "现在连不上 Offdesk Cloud，稍后再试。" : "Offdesk Cloud can't be reached right now. Try again later."}
      </p>
    );
  }

  const time = (iso: string) =>
    new Date(iso).toLocaleString(isZh ? "zh-CN" : "en-US", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });

  return (
    <div className="flex flex-col gap-3" data-testid="draft-public-share">
      {error ? (
        <p className="text-xs text-destructive-foreground" role="alert" data-testid="draft-public-share-error">
          {shareErrorText(error, isZh)}
        </p>
      ) : null}
      {page ? (
        <>
          <PublicLinkRow key={page.publicToken} url={page.url} isZh={isZh} copied={copied} />
          <div className="flex items-center gap-2">
            <p className={`min-w-0 flex-1 ${muted}`}>
              {isZh
                ? `任何拿到链接的人都能看 ${time(page.updatedAt)} 的内容，之后的修改要更新才会公开。`
                : `Anyone with the link sees it as of ${time(page.updatedAt)}. Later edits show once you update.`}
            </p>
            <Button
              variant="outline"
              size="sm"
              data-testid="draft-public-share-update"
              loading={publish.isPending}
              disabled={busy}
              onClick={() => {
                clearErrors();
                publish.mutate(undefined);
              }}
            >
              {isZh ? "更新" : "Update"}
            </Button>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className={muted} data-testid="draft-public-share-end">
              {page.expiresAt === null
                ? isZh ? "有效期" : "Link ends"
                : isLive(page)
                  ? isZh ? `有效期到 ${time(page.expiresAt)}` : `Link ends ${time(page.expiresAt)}`
                  : isZh ? "链接已过期，重新选有效期就能恢复" : "The link has ended. Pick a new end to bring it back"}
            </span>
            <EndPicker
              value={isLive(page) ? endOption(page.expiresAt) : undefined}
              disabled={busy}
              isZh={isZh}
              onPick={(next) => {
                clearErrors();
                changeEnd.mutate(next);
              }}
            />
          </div>
          <StopSharingButton
            busy={busy}
            isZh={isZh}
            onStop={() => {
              clearErrors();
              stop.mutate();
            }}
          />
        </>
      ) : (
        <>
          <p className={muted}>
            {isZh
              ? "会上传一份到 Offdesk Cloud。任何拿到链接的人都能看，不用登录。"
              : "A copy goes to Offdesk Cloud. Anyone with the link can see it, no sign-in needed."}
          </p>
          <div className="flex flex-col gap-1.5">
            <span className={muted}>{isZh ? "有效期" : "Link ends"}</span>
            <EndPicker value={days} disabled={busy} isZh={isZh} onPick={setDays} />
          </div>
          <Button
            variant="primary"
            size="sm"
            data-testid="draft-public-share-create"
            loading={publish.isPending}
            onClick={() => {
              clearErrors();
              publish.mutate(days);
            }}
          >
            {isZh ? "创建公开链接" : "Create public link"}
          </Button>
        </>
      )}
      {missing.length > 0 ? (
        <p className={muted} data-testid="draft-public-share-missing">
          {isZh
            ? `${missing.length} 张图片读不到，没有放进去：${missing.join("、")}`
            : `${missing.length} ${missing.length === 1 ? "image" : "images"} couldn't be read and ${missing.length === 1 ? "is" : "are"} left out: ${missing.join(", ")}`}
        </p>
      ) : null}
    </div>
  );
}
