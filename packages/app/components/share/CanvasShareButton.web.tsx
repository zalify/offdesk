// Shares a Cloud canvas (wireframes) to the web. The page always shows the canvas as it is now.
import React from "react";
import { useMutation } from "@tanstack/react-query";
import { Share2 } from "lucide-react";
import {
  Button,
  IconButton,
  Popover,
  PopoverPopup,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/odk-ui";
import type { CloudFullCanvas, CloudWorkspaceState } from "@/lib/cloudClient";
import { cn } from "@/lib/cn";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";
import { PublicLinkRow, StopSharingButton, copyLink, shareErrorText } from "./PublicLink.web";

export function CanvasShareButton({
  canvas,
  cloudWorkspace,
  isZh,
}: {
  canvas: CloudFullCanvas;
  cloudWorkspace: CloudWorkspaceState;
  isZh: boolean;
}) {
  const [copied, setCopied] = React.useState(false);
  const token = canvas.publicToken ?? null;
  const setPublic = useMutation(
    {
      mutationFn: (isPublic: boolean) => cloudWorkspace.setCanvasPublic(canvas.id, isPublic),
      onSuccess: async (result) => {
        setCopied(result.shareUrl ? await copyLink(result.shareUrl) : false);
        odkQueryClient.setQueryData<CloudFullCanvas>(
          odkQueryKeys.cloudCanvas(cloudWorkspace.baseUrl, canvas.id),
          (prev) => (prev ? { ...prev, publicToken: result.publicToken } : prev),
        );
      },
    },
    odkQueryClient,
  );
  const label = token
    ? isZh ? "分享（已公开）" : "Share (public)"
    : isZh ? "分享" : "Share";
  return (
    <Popover>
      <PopoverTrigger
        render={
          <IconButton
            variant="ghost"
            size="icon-xs"
            aria-label={label}
            title={label}
            data-testid={`canvas-share-${canvas.id}`}
            className={cn(token && "text-brand")}
          />
        }
      >
        <Share2 size={13} strokeWidth={1.8} />
      </PopoverTrigger>
      <PopoverPopup align="end" className="w-80 max-w-[calc(100vw-1rem)]" data-testid="canvas-share-panel">
        <div className="flex flex-col gap-3">
          <PopoverTitle className="text-sm">{isZh ? "分享画布" : "Share canvas"}</PopoverTitle>
          {setPublic.error ? (
            <p className="text-xs text-destructive-foreground" role="alert">
              {shareErrorText(setPublic.error, isZh)}
            </p>
          ) : null}
          <p className="text-xs leading-relaxed text-foreground-muted">
            {isZh
              ? "任何拿到链接的人都能看，不用登录。画布改了，链接里也会跟着变。"
              : "Anyone with the link can see it, no sign-in needed. It always shows the latest version."}
          </p>
          {token ? (
            <>
              <PublicLinkRow
                key={token}
                url={`${cloudWorkspace.baseUrl}/s/c/${encodeURIComponent(token)}`}
                isZh={isZh}
                copied={copied}
              />
              <StopSharingButton busy={setPublic.isPending} isZh={isZh} onStop={() => setPublic.mutate(false)} />
            </>
          ) : (
            <Button
              variant="primary"
              size="sm"
              data-testid="canvas-share-create"
              loading={setPublic.isPending}
              onClick={() => setPublic.mutate(true)}
            >
              {isZh ? "创建公开链接" : "Create public link"}
            </Button>
          )}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
