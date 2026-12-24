import React, { useEffect, useMemo, useState } from "react";
import { FileText, Layers } from "lucide-react";
import type {
  CloudPublicCanvas,
  CloudPublicDoc,
  CloudWebClient,
} from "@/lib/cloudWebApi";
import { renderSafeMarkdownHtml } from "@/lib/precisionChatMarkdown";
import { handleCloudWebMarkdownClick } from "@/lib/cloudDeepLinks";
import { useI18n } from "@/lib/i18n";
import { ArtifactFrame } from "../ArtifactFrame.web";
import { CloudWebPublicChrome } from "./CloudWebPublicChrome.web";
import {
  Badge,
  CardFrame,
  CardFrameDescription,
  CardFrameHeader,
  CardFrameTitle,
  CardPanel,
  EmptyDescription,
  EmptyHeader,
  EmptyState,
  EmptyTitle,
  Skeleton,
  HtmlContent,
} from "@/components/odk-ui";

export function CloudWebSharedDocView({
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
  const [doc, setDoc] = useState<CloudPublicDoc | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    client
      .getPublicDoc(token)
      .then((found) => {
        if (!cancelled) {
          setDoc(found);
          document.title = `${found.title} · Offdesk`;
        }
      })
      .catch(() => {
        if (!cancelled) setMissing(true);
      });
    return () => {
      cancelled = true;
    };
  }, [client, token]);

  const html = useMemo(() => (doc?.text ? renderSafeMarkdownHtml(doc.text) : ""), [doc?.text]);
  const extraImages = useMemo(
    () => (doc ? (doc.images ?? []).filter((img) => !doc.text?.includes(img.url)) : []),
    [doc],
  );

  return (
    <CloudWebPublicChrome onNavigate={onNavigate} showSignInAction>
      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
        {missing ? (
          <EmptyState>
            <EmptyHeader>
              <EmptyTitle>{isZh ? "文档未公开或已取消分享" : "Document not shared"}</EmptyTitle>
              <EmptyDescription>
                {isZh
                  ? "这个公开链接可能已经失效，请联系文档作者获取最新链接。"
                  : "This public link may have been turned off or removed."}
              </EmptyDescription>
            </EmptyHeader>
          </EmptyState>
        ) : !doc ? (
          <CardFrame>
            <CardPanel className="space-y-4 p-6">
              <Skeleton className="h-8 w-2/3" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-5/6" />
              <Skeleton className="h-48 w-full" />
            </CardPanel>
          </CardFrame>
        ) : (
          <CardFrame>
            <CardFrameHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Badge variant="outline" size="sm">
                  <FileText className="size-3" />
                  {isZh ? "公开文档" : "Shared doc"}
                </Badge>
                {doc.updatedAt && (
                  <span className="text-xs text-muted-foreground">
                    {isZh ? "更新于 " : "Updated "}
                    {new Date(doc.updatedAt).toLocaleDateString(isZh ? "zh-CN" : "en-US", {
                      dateStyle: "medium",
                    })}
                  </span>
                )}
              </div>
              <CardFrameTitle className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">
                {doc.title}
              </CardFrameTitle>
            </CardFrameHeader>
            <CardPanel className="space-y-6 p-6 sm:p-8">
              {html && (
                <HtmlContent
                  className="odk-md max-w-none space-y-3 text-sm leading-relaxed text-foreground [&_h1]:mt-6 [&_h1]:text-xl [&_h1]:font-semibold [&_h2]:mt-5 [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:mt-4 [&_h3]:text-base [&_h3]:font-semibold [&_p]:my-2.5 [&_ul]:my-2.5 [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5 [&_ol]:my-2.5 [&_ol]:list-decimal [&_ol]:space-y-1.5 [&_ol]:pl-5 [&_blockquote]:my-3 [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-4 [&_blockquote]:text-muted-foreground [&_code]:rounded [&_code]:bg-muted [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs [&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-3 [&_a]:underline [&_a]:underline-offset-2"
                  onClick={(e) => handleCloudWebMarkdownClick(e, onNavigate)}
                  html={html}
                />
              )}
              {extraImages.map((img) => (
                <img
                  key={img.url}
                  src={img.url}
                  width={img.width}
                  height={img.height}
                  alt=""
                  loading="lazy"
                  className="block h-auto max-w-full rounded-xl border border-border"
                />
              ))}
            </CardPanel>
          </CardFrame>
        )}
      </div>
    </CloudWebPublicChrome>
  );
}

export function CloudWebSharedCanvasView({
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
  const [canvas, setCanvas] = useState<CloudPublicCanvas | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    client
      .getPublicCanvas(token)
      .then((found) => {
        if (!cancelled) {
          setCanvas(found);
          document.title = `${found.title} · Offdesk`;
        }
      })
      .catch(() => {
        if (!cancelled) setMissing(true);
      });
    return () => {
      cancelled = true;
    };
  }, [client, token]);

  const boards = canvas?.boards ?? canvas?.artboards ?? [];

  return (
    <CloudWebPublicChrome onNavigate={onNavigate} showSignInAction>
      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-12">
        {missing ? (
          <EmptyState>
            <EmptyHeader>
              <EmptyTitle>{isZh ? "画布未公开或已取消分享" : "Canvas not shared"}</EmptyTitle>
              <EmptyDescription>
                {isZh
                  ? "这个公开画布链接已失效或关闭访问。"
                  : "This public canvas link is no longer available."}
              </EmptyDescription>
            </EmptyHeader>
          </EmptyState>
        ) : !canvas ? (
          <CardFrame>
            <CardPanel className="space-y-4 p-6">
              <Skeleton className="h-8 w-1/3" />
              <Skeleton className="h-[55dvh] w-full" />
            </CardPanel>
          </CardFrame>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <Badge variant="outline" size="sm">
                  <Layers className="size-3" />
                  {isZh ? "公开画布" : "Shared canvas"}
                </Badge>
                <h1 className="mt-2 text-2xl font-semibold tracking-tight text-foreground">
                  {canvas.title}
                </h1>
              </div>
              <span className="text-xs text-muted-foreground">
                {boards.length} {isZh ? "张画板" : boards.length === 1 ? "artboard" : "artboards"}
              </span>
            </div>

            {boards.length === 0 ? (
              <CardFrame>
                <CardPanel className="p-8 text-center text-sm text-muted-foreground">
                  {isZh ? "该画布暂无可展示的画板。" : "No artboards in this canvas yet."}
                </CardPanel>
              </CardFrame>
            ) : (
              <div className="grid gap-6 lg:grid-cols-2">
                {boards.map((board) => {
                  const frameUrl = board.url ?? board.src;
                  const height = Math.min(Math.max(board.h ?? board.height ?? 520, 320), 760);
                  return (
                    <CardFrame key={board.id}>
                      <CardFrameHeader>
                        <CardFrameTitle>{board.title ?? board.name ?? board.id}</CardFrameTitle>
                        {(board.w || board.width) && (board.h || board.height) && (
                          <CardFrameDescription>
                            {board.w ?? board.width} × {board.h ?? board.height}
                          </CardFrameDescription>
                        )}
                      </CardFrameHeader>
                      <CardPanel className="overflow-hidden bg-white p-0">
                        {frameUrl ? (
                          <ArtifactFrame
                            src={frameUrl}
                            title={board.title ?? board.name ?? board.id}
                            sandbox="allow-scripts allow-same-origin"
                            className="block w-full border-0"
                            style={{ height }}
                          />
                        ) : board.html ? (
                          <ArtifactFrame
                            html={board.html}
                            title={board.title ?? board.name ?? board.id}
                            sandbox="allow-scripts"
                            className="block w-full border-0"
                            style={{ height }}
                          />
                        ) : null}
                      </CardPanel>
                    </CardFrame>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </CloudWebPublicChrome>
  );
}
