// A newer phone app, as a floating Coss UI card above the key bar. Android
// installs it in place; iPhone hands over to TestFlight.

import type { ReactNode } from "react";
import { useI18n } from "@/lib/i18n";
import { useKeyBarClearance } from "@/lib/updateCardPlacement";
import { Badge, Button, CardFrame, CardPanel } from "@/components/odk-ui";

export function AppUpdateCard({
  version,
  current,
  note,
  status,
  actionLabel,
  busy,
  onAction,
  onLater,
  testId,
}: {
  version: string;
  /** The installed version; left out until it is known. */
  current: string | null;
  note: string;
  /** Progress or a problem, under the note. */
  status?: ReactNode;
  actionLabel: string;
  busy?: boolean;
  onAction: () => void;
  onLater: () => void;
  testId?: string;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const bottom = useKeyBarClearance(true);
  return (
    <div
      data-testid={testId}
      className="fixed inset-x-3 z-[10000] mx-auto max-w-[440px] font-sans"
      style={{
        bottom:
          bottom === null
            ? "max(12px, env(safe-area-inset-bottom))"
            : bottom,
      }}
    >
      <CardFrame className="shadow-lg/10">
        <CardPanel className="flex flex-col gap-3 p-4">
          <div
            role="status"
            aria-live="polite"
            className="flex items-center justify-between gap-2"
          >
            <span className="min-w-0 truncate text-sm font-semibold text-foreground">
              Offdesk {version}
            </span>
            {current ? (
              <Badge variant="secondary" className="shrink-0 font-mono">
                {isZh ? `当前 v${current}` : `You have ${current}`}
              </Badge>
            ) : null}
          </div>
          <p className="m-0 text-xs leading-relaxed text-muted-foreground">
            {note}
          </p>
          {status}
          <div className="flex items-center gap-2 pt-0.5">
            <Button
              variant="primary"
              size="default"
              onClick={onAction}
              disabled={busy}
              className="flex-1"
            >
              {actionLabel}
            </Button>
            <Button
              variant="outline"
              size="default"
              onClick={onLater}
              disabled={busy}
              className="shrink-0"
            >
              {isZh ? "稍后" : "Later"}
            </Button>
          </div>
        </CardPanel>
      </CardFrame>
    </div>
  );
}
