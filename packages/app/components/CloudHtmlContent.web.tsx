import React, { useEffect, useMemo, useState } from "react";
import { HtmlContent, type HtmlContentProps } from "@/components/odk-ui";
import { cloudAttachmentBlobs } from "@/lib/attachmentBlobCache";
import type { CloudWorkspaceState } from "@/lib/cloudClient";
import { cloudImageIdsInHtml, placeCloudImages } from "@/lib/cloudMarkdownImages";

/** Sanitized Markdown HTML from Offdesk Cloud, with the images uploaded there downloaded and shown. */
export function CloudHtmlContent({
  html,
  cloudWorkspace,
  isZh,
  ...rest
}: Omit<HtmlContentProps, "html"> & {
  html: string;
  cloudWorkspace?: CloudWorkspaceState;
  isZh: boolean;
}) {
  const baseUrl = cloudWorkspace?.baseUrl ?? "";
  const status = cloudWorkspace?.status;
  const fetchBlobUrl = cloudWorkspace?.fetchAttachmentBlobUrl;
  const idsKey = useMemo(() => cloudImageIdsInHtml(html, baseUrl).join(","), [html, baseUrl]);
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  // Bumped when a copy arrives; the copies themselves are in the shared cache
  const [arrived, setArrived] = useState(0);

  useEffect(() => {
    if (!idsKey || !fetchBlobUrl) return;
    let cancelled = false;
    // Try again after a reconnect
    setFailed((prev) => (prev.size > 0 ? new Set() : prev));
    for (const id of idsKey.split(",")) {
      if (cloudAttachmentBlobs.peek(baseUrl, id, "full")) continue;
      // Its name and size aren't in the text; a name lets it share a thumbnail's download
      const image = { id, url: `/api/attachments/${id}`, thumbUrl: null, size: 0, name: id };
      cloudAttachmentBlobs.loadFull(baseUrl, image, fetchBlobUrl).then(
        () => {
          if (!cancelled) setArrived((n) => n + 1);
        },
        () => {
          if (!cancelled) setFailed((prev) => new Set(prev).add(id));
        },
      );
    }
    return () => {
      cancelled = true;
    };
  }, [idsKey, baseUrl, fetchBlobUrl, status]);

  const shown = useMemo(
    () =>
      placeCloudImages(
        html,
        baseUrl,
        (id) => cloudAttachmentBlobs.peek(baseUrl, id, "full") ?? (failed.has(id) ? "failed" : undefined),
        isZh,
      ),
    // `arrived`: the cache has a new copy
    [html, baseUrl, failed, arrived, isZh],
  );

  return <HtmlContent {...rest} html={shown} />;
}
