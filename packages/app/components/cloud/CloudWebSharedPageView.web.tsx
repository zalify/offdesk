// /s/p/<token>: a draft someone shared from their own computer. The page fills the window, in
// a sandboxed frame on another origin (offdesk-cloud src/shared-pages.ts).
import React, { useEffect, useState } from "react";
import type { CloudPublicPage, CloudWebClient } from "@/lib/cloudWebApi";
import { OFFDESK_SITE } from "@/lib/cloudEndpoints";
import { useI18n } from "@/lib/i18n";
import {
  EmptyDescription,
  EmptyHeader,
  EmptyState,
  EmptyTitle,
  Logo,
  Skeleton,
} from "@/components/odk-ui";
import { ArtifactFrame } from "../ArtifactFrame.web";
import { CloudWebPublicChrome } from "./CloudWebPublicChrome.web";

export function CloudWebSharedPageView({
  client,
  token,
  onNavigate,
}: {
  client: CloudWebClient;
  token: string;
  onNavigate: (path: string) => void;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [page, setPage] = useState<CloudPublicPage | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    client
      .getPublicPage(token)
      .then((found) => {
        if (cancelled) return;
        setPage(found);
        document.title = `${found.title} · Offdesk`;
      })
      .catch(() => {
        if (!cancelled) setMissing(true);
      });
    return () => {
      cancelled = true;
    };
  }, [client, token]);

  if (missing || (page && !page.url)) {
    return (
      <CloudWebPublicChrome onNavigate={onNavigate} centered>
        <EmptyState>
          <EmptyHeader>
            <EmptyTitle>{isZh ? "这个链接打不开了" : "This link doesn't work anymore"}</EmptyTitle>
            <EmptyDescription>
              {isZh
                ? "它可能过期了，或者分享的人已经停止分享。"
                : "It may have ended, or the person who shared it turned it off."}
            </EmptyDescription>
          </EmptyHeader>
        </EmptyState>
      </CloudWebPublicChrome>
    );
  }

  const sharedNote = isZh ? "由 Offdesk 用户分享" : "Shared by an Offdesk user";
  return (
    <div
      className="flex h-dvh w-full flex-col bg-background text-foreground"
      data-testid="cloud-shared-page"
    >
      <header className="flex h-12 shrink-0 items-center gap-2.5 border-b border-border px-3 sm:px-4">
        <a
          href={isZh ? `${OFFDESK_SITE}/zh` : `${OFFDESK_SITE}/`}
          aria-label="Offdesk"
          className="inline-flex shrink-0"
        >
          <Logo size={22} />
        </a>
        <h1 className="min-w-0 flex-1 truncate text-sm font-medium" title={page?.title}>
          {page?.title ?? ""}
        </h1>
        <span className="shrink-0 text-xs text-muted-foreground">{sharedNote}</span>
      </header>
      {!page ? (
        <div className="mx-auto w-full max-w-3xl space-y-4 p-6" aria-busy="true">
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : (
        <ArtifactFrame
          src={page.url}
          title={page.title}
          sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
          referrerPolicy="no-referrer"
          className="block min-h-0 w-full flex-1 border-0 bg-white"
        />
      )}
    </div>
  );
}
