import React, { useEffect, useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { ArtifactFrame } from "./ArtifactFrame.web";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";
import { deckFilesKey, listDeckFiles, loadSlideDeck, type DeckSlide, type SlideDeck } from "@/lib/slideDeck";

/** A deck's slides, read again when an agent changes one. */
export function useSlideDeck(artifactId: string | null) {
  const files = useQuery(
    {
      queryKey: odkQueryKeys.slideDeckFiles(artifactId ?? ""),
      queryFn: () => listDeckFiles(artifactId!),
      enabled: Boolean(artifactId),
      staleTime: 0,
      refetchInterval: 4_000,
    },
    odkQueryClient,
  );
  const deck = useQuery<SlideDeck, Error>(
    {
      queryKey: odkQueryKeys.slideDeck(artifactId ?? "", files.data ? deckFilesKey(files.data) : ""),
      queryFn: () => loadSlideDeck(artifactId!, files.data!),
      enabled: Boolean(artifactId && files.data),
      staleTime: Infinity,
      gcTime: 60_000,
      // What was read is kept, so going on after a failed read only asks for the rest
      refetchInterval: (query) => (query.state.status === "error" ? 5_000 : false),
      // The old slides stay up while the changed ones load, but never another deck's
      placeholderData: (previous, query) =>
        query?.queryKey[2] === artifactId ? keepPreviousData(previous) : undefined,
    },
    odkQueryClient,
  );
  return { slides: deck.data?.slides ?? null, error: deck.error ?? (files.data ? null : files.error) };
}

function SlideFrame({
  slide,
  number,
  width,
  isZh,
  scrollRoot,
}: {
  slide: DeckSlide;
  number: number;
  width: number;
  isZh: boolean;
  scrollRoot: Element | null;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  // A frame per slide is heavy: each one starts when it is about to be seen
  const [near, setNear] = useState(number <= 2);
  useEffect(() => {
    if (near || !ref.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setNear(true);
      },
      { root: scrollRoot, rootMargin: "800px" },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [near, scrollRoot]);
  const scale = width / slide.width;

  return (
    <div
      ref={ref}
      data-testid="slide-deck-slide"
      className="relative shrink-0 overflow-hidden rounded-lg border border-border-outline bg-white"
      style={{ width, height: Math.round(slide.height * scale) }}
    >
      {near && width > 0 ? (
        <ArtifactFrame
          title={isZh ? `第 ${number} 页` : `Slide ${number}`}
          html={slide.html}
          sandbox=""
          tabIndex={-1}
          // Scrolling over a slide scrolls the deck
          className="pointer-events-none absolute left-0 top-0 origin-top-left border-0"
          style={{ width: slide.width, height: slide.height, transform: `scale(${scale})` }}
        />
      ) : null}
    </div>
  );
}

/** Every slide of a deck, one under the other, as wide as the pane. */
export function SlideDeckViewer({ slides, error, isZh }: { slides: DeckSlide[] | null; error: Error | null; isZh: boolean }) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const hasSlides = Boolean(slides && slides.length > 0);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const measure = () => setSize({ width: list.clientWidth, height: list.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, [hasSlides]);

  if (!hasSlides) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 p-6 text-center text-xs text-foreground-muted">
        {error ? (
          <span>{isZh ? `无法读取幻灯片：${error.message}` : `Could not read the slides: ${error.message}`}</span>
        ) : slides ? (
          <span>{isZh ? "这份 PPT 还没有幻灯片" : "This deck has no slides yet"}</span>
        ) : (
          <>
            <Loader2 size={15} className="animate-spin" />
            <span>{isZh ? "正在加载幻灯片…" : "Loading slides…"}</span>
          </>
        )}
      </div>
    );
  }

  return (
    <div
      ref={listRef}
      data-testid="slide-deck-viewer"
      // On phones the last slide scrolls clear of the floating navigation
      className="flex min-h-0 flex-1 flex-col items-center gap-3 overflow-y-auto bg-surface-muted p-3 max-md:pb-28"
    >
      {slides!.map((slide, i) => {
        // The whole slide fits the pane, wide or tall
        const width = Math.max(0, Math.min(size.width - 24, ((size.height - 24) * slide.width) / slide.height));
        return (
          <SlideFrame
            key={slide.id}
            slide={slide}
            number={i + 1}
            width={width}
            isZh={isZh}
            scrollRoot={listRef.current}
          />
        );
      })}
    </div>
  );
}
