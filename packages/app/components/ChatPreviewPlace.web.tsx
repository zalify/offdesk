import React, { createContext, useContext, useState } from "react";
import { createPortal } from "react-dom";

import { cn } from "@/lib/cn";

const PlaceContext = createContext<HTMLElement | null>(null);

/**
 * A chat under its bar, and beside both the place for what it opens (a canvas, a doc, a file):
 * that has one bar of its own, from the top of the window. On a narrow screen it covers the chat.
 */
export function ChatWithPreview({
  className,
  children,
  ...props
}: React.ComponentProps<"div"> & { [data: `data-${string}`]: string }) {
  const [place, setPlace] = useState<HTMLElement | null>(null);
  return (
    <div {...props} className={cn("@container relative flex h-full min-h-0 flex-row", className)}>
      {/* Covered by the preview: keep the layout (and scroll position), drop paint and focus */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col @max-[640px]:has-[+[data-chat-preview]>*]:invisible">
        <PlaceContext.Provider value={place}>{children}</PlaceContext.Provider>
      </div>
      <div ref={setPlace} data-chat-preview="" className="contents" />
    </div>
  );
}

/** Where a chat's preview goes, when it is in a `ChatWithPreview`. */
export function useChatPreviewPlace(): HTMLElement | null {
  return useContext(PlaceContext);
}

export function ChatPreview({ children }: { children: React.ReactNode }) {
  const place = useChatPreviewPlace();
  return place ? createPortal(children, place) : <>{children}</>;
}
