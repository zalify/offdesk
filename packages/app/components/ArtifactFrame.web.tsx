import React, { useLayoutEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ARTIFACT_FRAME_HTML,
  ARTIFACT_FRAME_URL,
  allowsScripts,
  hostedSandbox,
  inlineSandbox,
  isArtifactFrameReady,
  sandboxWithoutScripts,
  usesArtifactFrameHost,
  withoutScripts,
} from "@/lib/artifactFrame";
import { isAndroidTauri } from "@/lib/artifactStage";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";

export interface ArtifactFrameProps
  extends Omit<
    React.IframeHTMLAttributes<HTMLIFrameElement>,
    "src" | "srcDoc" | "sandbox" | "children"
  > {
  title: string;
  /** The page itself; wins over `src`. */
  html?: string | null;
  /** Served address of the page, for Cloud boards that come without their HTML. */
  src?: string | null;
  /** What the page may do. Inline HTML never gets `allow-same-origin`. */
  sandbox: string;
  "data-testid"?: string;
}

/**
 * The one way to show HTML made by an agent. Every web component goes through it, so the
 * page also shows in the paired iOS app, where `srcDoc` and remote frames stay white
 * (see lib/artifactFrame.ts). In the Android app its scripts don't run; there
 * `RunArtifactButton` opens it where they do.
 */
export function ArtifactFrame({ html, src, sandbox: asked, ...props }: ArtifactFrameProps) {
  const sandbox = isAndroidTauri() ? sandboxWithoutScripts(asked) : asked;
  if (usesArtifactFrameHost()) {
    return <HostedArtifactFrame {...props} html={html} src={src} sandbox={sandbox} />;
  }
  return html ? (
    <iframe {...props} srcDoc={html} sandbox={inlineSandbox(sandbox)} />
  ) : (
    <iframe {...props} src={src ?? undefined} sandbox={sandbox} />
  );
}

function HostedArtifactFrame({ html, src, sandbox, ...props }: ArtifactFrameProps) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const { data: fetched } = useQuery<string, Error>(
    {
      queryKey: odkQueryKeys.canvasBoardHtml(src ?? ""),
      queryFn: async ({ signal }) => {
        const response = await fetch(src!, { signal, credentials: "omit", referrerPolicy: "no-referrer" });
        if (!response.ok) throw new Error(`Artboard request failed (${response.status})`);
        return response.text();
      },
      enabled: !html && Boolean(src),
      staleTime: Infinity,
    },
    odkQueryClient,
  );
  // Served boards are static: the Cloud takes their scripts out and forbids them
  const page = html
    ? allowsScripts(sandbox)
      ? html
      : withoutScripts(html)
    : fetched
      ? withoutScripts(fetched)
      : null;

  const pageRef = useRef(page);
  // Whether the empty page is waiting for its HTML, and whether it already took one
  const waitingRef = useRef(false);
  const writtenRef = useRef(false);

  const write = () => {
    if (!waitingRef.current || pageRef.current === null) return;
    waitingRef.current = false;
    writtenRef.current = true;
    // Its origin is opaque, so there is none to name; only this frame's window gets it
    frameRef.current?.contentWindow?.postMessage(
      { type: ARTIFACT_FRAME_HTML, html: pageRef.current },
      "*",
    );
  };

  useLayoutEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!frameRef.current || event.source !== frameRef.current.contentWindow) return;
      if (!isArtifactFrameReady(event.data)) return;
      waitingRef.current = true;
      write();
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  useLayoutEffect(() => {
    if (pageRef.current === page) return;
    pageRef.current = page;
    if (writtenRef.current && frameRef.current) {
      // A written page no longer listens: start over from the empty one
      writtenRef.current = false;
      frameRef.current.src = ARTIFACT_FRAME_URL;
      return;
    }
    write();
  }, [page]);

  return (
    <iframe
      {...props}
      ref={frameRef}
      src={ARTIFACT_FRAME_URL}
      sandbox={hostedSandbox(sandbox)}
    />
  );
}
