import { Play } from "lucide-react";
import React, { useState } from "react";
import { Button } from "@/components/odk-ui";
import { hasScripts } from "@/lib/artifactFrame";
import { isAndroidTauri } from "@/lib/artifactStage";
import { openArtifactPreview } from "@/lib/nativeHtmlPreview";

/** The Android app shows this page with its scripts off, so parts of it can be missing. */
export function needsRunButton(html: string | null | undefined): html is string {
  return Boolean(html) && isAndroidTauri() && hasScripts(html!);
}

/**
 * Opens a page made by an agent in the Android app's preview window, where its scripts run
 * out of the app's reach (docs/html-file-previews.md). Nothing where they already run.
 */
export function RunArtifactButton({
  title,
  html,
  isZh,
  className,
}: {
  title: string;
  html?: string | null;
  isZh: boolean;
  className?: string;
}) {
  const [error, setError] = useState<string | null>(null);
  if (!needsRunButton(html)) return null;
  return (
    <Button
      variant="default"
      size="sm"
      data-testid="run-artifact"
      className={className}
      onClick={() => {
        setError(null);
        openArtifactPreview(title, html).catch((err: unknown) => {
          console.warn("artifact preview:", err);
          setError(isZh ? "打不开，点击重试" : "Couldn't open. Try again");
        });
      }}
    >
      <Play />
      {error ?? (isZh ? "打开完整预览" : "Open full preview")}
    </Button>
  );
}
