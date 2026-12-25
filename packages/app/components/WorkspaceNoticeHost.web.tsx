import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Loader2, X } from "lucide-react";
import { cn } from "@/lib/cn";
import {
  subscribeWorkspaceDismiss,
  subscribeWorkspaceMessages,
  type WorkspaceMessage,
} from "@/lib/workspaceToast";
import {
  Button,
  CardFrame,
  CardPanel,
  IconButton,
  StatusDot,
} from "@/components/odk-ui";

function isProgressNotice(msg: WorkspaceMessage): boolean {
  if (msg.tone === "error") return false;
  if (msg.progress) return true;
  if (msg.key === "ui-ota" && msg.timeoutMs === 0) return true;
  return /downloading|verifying|reloading|updating|正在下载|正在校验|正在更新|正在重新加载/i.test(
    msg.text,
  );
}

/**
 * How far from the bottom a notice stands to leave the bars there usable: the navigation
 * of a phone, a message box. They mark themselves with `data-notice-avoid`.
 */
function bottomBarsHeight(): number {
  let top = window.innerHeight;
  for (const bar of document.querySelectorAll<HTMLElement>("[data-notice-avoid]")) {
    const box = bar.getBoundingClientRect();
    const atBottom = box.height > 0 && box.bottom > window.innerHeight - 24;
    if (atBottom && box.height < window.innerHeight * 0.4) top = Math.min(top, box.top);
  }
  return window.innerHeight - top;
}

/**
 * Global Coss UI floating banner/toast host for `showNotice` and `showWorkspaceToast`
 * (including Web UI OTA download progress, countdown, saved-download actions, and errors).
 * Subscribing here supersedes the legacy vanilla-DOM fallback in `workspaceToast.ts`.
 */
export function WorkspaceNoticeHost(): React.ReactElement | null {
  const [notice, setNotice] = useState<WorkspaceMessage | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const clearTimer = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const unsubMsg = subscribeWorkspaceMessages((msg) => {
      clearTimer();
      setNotice(msg);
      if (msg.timeoutMs > 0) {
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          setNotice((cur) => (cur && cur.id === msg.id ? null : cur));
        }, msg.timeoutMs);
      }
    });

    const unsubDismiss = subscribeWorkspaceDismiss((key) => {
      setNotice((cur) => {
        if (!cur) return null;
        if (!key || cur.key === key) {
          clearTimer();
          return null;
        }
        return cur;
      });
    });

    return () => {
      clearTimer();
      unsubMsg();
      unsubDismiss();
    };
  }, []);

  const [barsHeight, setBarsHeight] = useState(0);
  useLayoutEffect(() => {
    if (!notice) return;
    const measure = () => setBarsHeight(bottomBarsHeight());
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [notice]);

  if (!notice) return null;

  const isError = notice.tone === "error";
  const showSpinner = isProgressNotice(notice);
  const dismissable = notice.dismissOnClick !== false;

  const handleDismiss = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setNotice(null);
  };

  return (
    <div
      data-testid={notice.kind === "toast" ? "workspace-toast" : "offdesk-notice"}
      data-notice-id={notice.key ?? ""}
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-3 z-[10001] mx-auto flex max-w-[460px] justify-center font-sans"
      style={{
        bottom: barsHeight > 0 ? barsHeight + 4 : "max(16px, env(safe-area-inset-bottom))",
      }}
    >
      <CardFrame
        className={cn(
          "pointer-events-auto w-auto max-w-full rounded-xl shadow-lg/12",
          isError && "border-danger/45",
        )}
      >
        <CardPanel
          onClick={() => {
            if (dismissable) handleDismiss();
          }}
          className={cn(
            "flex items-center gap-2.5 px-3.5 py-2.5",
            dismissable && "cursor-pointer",
          )}
        >
          {isError ? (
            <StatusDot tone="err" size="xs" className="shrink-0" />
          ) : showSpinner ? (
            <Loader2
              size={14}
              strokeWidth={2}
              aria-hidden="true"
              className="shrink-0 animate-spin text-brand"
            />
          ) : (
            <StatusDot tone="ok" size="xs" className="shrink-0" />
          )}

          <span className="min-w-0 flex-1 break-words text-[13px] font-medium leading-snug text-foreground">
            {notice.text}
          </span>

          {notice.action ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              className="shrink-0"
              onClick={(e) => {
                e.stopPropagation();
                const action = notice.action;
                handleDismiss();
                action?.run();
              }}
            >
              {notice.action.label}
            </Button>
          ) : null}

          {dismissable && !notice.action ? (
            <IconButton
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Dismiss notification"
              className="h-6 w-6 shrink-0 text-foreground-muted hover:text-foreground"
              onClick={(e) => {
                e.stopPropagation();
                handleDismiss();
              }}
            >
              <X size={13} strokeWidth={2} />
            </IconButton>
          ) : null}
        </CardPanel>
      </CardFrame>
    </div>
  );
}
