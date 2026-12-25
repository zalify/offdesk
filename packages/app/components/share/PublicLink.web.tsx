// A public link to something: copy, open and turn off. Used by the share panels of drafts
// and Cloud canvases.
import React, { useEffect, useRef, useState } from "react";
import { Check, Copy, ExternalLink } from "lucide-react";
import { Button, IconButton, Input } from "@/components/odk-ui";
import { openExternalUrl } from "@/lib/openExternalUrl";

export async function copyLink(url: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(url);
    return true;
  } catch {
    return false;
  }
}

export const shareErrorText = (error: unknown, isZh: boolean): string => {
  const detail = error instanceof Error ? error.message : String(error);
  return isZh ? `没有成功：${detail}` : `That didn't work: ${detail}`;
};

export function PublicLinkRow({
  url,
  isZh,
  copied: justCopied = false,
}: {
  url: string;
  isZh: boolean;
  /** The link was copied when it was made. */
  copied?: boolean;
}) {
  const [copied, setCopied] = useState(justCopied);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <div className="flex items-center gap-1.5">
      <Input
        ref={inputRef}
        readOnly
        size="sm"
        value={url}
        aria-label={isZh ? "公开链接" : "Public link"}
        data-testid="public-link-url"
        className="min-w-0 flex-1"
        onFocus={(e) => e.currentTarget.select()}
      />
      <Button
        variant="primary"
        size="sm"
        data-testid="public-link-copy"
        onClick={() =>
          void copyLink(url).then((ok) => {
            if (ok) setCopied(true);
            // Copying was refused: leave the link selected, ready to copy by hand
            else inputRef.current?.focus();
          })
        }
      >
        {copied ? <Check /> : <Copy />}
        {copied ? (isZh ? "已复制" : "Copied") : isZh ? "复制" : "Copy"}
      </Button>
      <IconButton
        variant="outline"
        size="icon-sm"
        data-testid="public-link-open"
        aria-label={isZh ? "打开公开页面" : "Open the public page"}
        title={isZh ? "打开公开页面" : "Open the public page"}
        onClick={() => openExternalUrl(url)}
      >
        <ExternalLink />
      </IconButton>
    </div>
  );
}

/** Turning a link off can't be undone (sharing again makes another link), so it asks once. */
export function StopSharingButton({
  busy,
  isZh,
  onStop,
}: {
  busy: boolean;
  isZh: boolean;
  onStop: () => void;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <Button
        variant="destructive-outline"
        size="sm"
        className="self-start"
        data-testid="public-link-stop"
        disabled={busy}
        onClick={() => setAsking(true)}
      >
        {isZh ? "停止分享" : "Stop sharing"}
      </Button>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs text-foreground-muted">
        {isZh ? "链接会马上失效，再分享时是新链接。" : "The link stops working now. Sharing again makes a new one."}
      </span>
      <div className="flex gap-1.5">
        <Button
          variant="destructive"
          size="sm"
          data-testid="public-link-stop-confirm"
          loading={busy}
          onClick={onStop}
        >
          {isZh ? "停止分享" : "Stop sharing"}
        </Button>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => setAsking(false)}>
          {isZh ? "取消" : "Cancel"}
        </Button>
      </div>
    </div>
  );
}
