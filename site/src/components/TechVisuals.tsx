import * as React from "react";
import { CheckCircle2, FileText, Layers, Smartphone } from "lucide-react";
import { Badge } from "@/components/ui/badge";

/**
 * Warm, approachable Notion/Slack-style miniature UI visuals for the 3 core pillars.
 */
export function PillarVisual({ index }: { index: number }): React.ReactElement {
  if (index === 0) {
    return (
      <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border bg-sidebar/80 px-3.5 py-3">
        <div className="flex items-center gap-2.5">
          <span className="flex size-8 items-center justify-center rounded-full bg-amber-100 text-xs font-semibold text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
            M
          </span>
          <div className="flex flex-col">
            <span className="text-xs font-semibold text-foreground">Maya</span>
            <span className="text-[11px] text-muted-foreground">Product Teammate</span>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <Badge variant="outline" size="sm">Role</Badge>
          <Badge variant="outline" size="sm">Rules</Badge>
          <Badge variant="secondary" size="sm">Memory</Badge>
        </div>
      </div>
    );
  }
  if (index === 1) {
    return (
      <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border bg-sidebar/80 px-3.5 py-3">
        <div className="flex items-center gap-2">
          <span className="flex size-7 items-center justify-center rounded-lg border bg-background text-foreground shadow-xs/5">
            <FileText className="size-3.5" />
          </span>
          <span className="flex size-7 items-center justify-center rounded-lg border bg-background text-info-foreground shadow-xs/5">
            <Layers className="size-3.5" />
          </span>
          <span className="flex size-7 items-center justify-center rounded-lg border bg-background text-success-foreground shadow-xs/5">
            <CheckCircle2 className="size-3.5" />
          </span>
        </div>
        <div className="flex items-center gap-1">
          <Badge variant="outline" size="sm">Docs</Badge>
          <Badge variant="info" size="sm">Canvas</Badge>
          <Badge variant="success" size="sm">Tasks</Badge>
        </div>
      </div>
    );
  }
  return (
    <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border bg-sidebar/80 px-3.5 py-3">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border bg-background text-foreground shadow-xs/5">
          <Smartphone className="size-3.5" />
        </span>
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-xs font-semibold text-foreground">Share Q2 Launch Plan?</span>
          <span className="text-[11px] text-muted-foreground">1 tap on iPhone or Android</span>
        </div>
      </div>
      <Badge variant="default" size="sm">Approve</Badge>
    </div>
  );
}
