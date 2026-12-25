import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Film,
  Loader2,
  PanelRight,
  RotateCw,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { FullscreenOverlay, UnstyledAction } from "@/components/odk-ui";
import { cn } from "@/lib/cn";
import { blobToBase64 } from "@/lib/fileManager";
import { useMobileBackHandler } from "@/lib/mobileBackNavigation";
import { inferMimeFromFilename, saveDownloadedFile } from "@/lib/saveDownload";

export const MIN_LIGHTBOX_ZOOM = 0.25;
export const MAX_LIGHTBOX_ZOOM = 5;
export const LIGHTBOX_ZOOM_STEP = 0.25;
export const LIGHTBOX_DOUBLE_TAP_ZOOM = 2.5;

export interface LightboxPoint {
  x: number;
  y: number;
}

export function clampLightboxZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(
    MAX_LIGHTBOX_ZOOM,
    Math.max(MIN_LIGHTBOX_ZOOM, Math.round(zoom * 100) / 100),
  );
}

export function stepLightboxZoom(current: number, direction: 1 | -1): number {
  const base = Number.isFinite(current) ? current : 1;
  return clampLightboxZoom(base + direction * LIGHTBOX_ZOOM_STEP);
}

export function nextLightboxRotation(current: number): 0 | 90 | 180 | 270 {
  if (!Number.isFinite(current)) return 90;
  const normalized = (((Math.round(current / 90) * 90) % 360) + 360) % 360;
  return ((normalized + 90) % 360) as 0 | 90 | 180 | 270;
}

export function computePinchDistance(a: LightboxPoint, b: LightboxPoint): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function computePinchMidpoint(a: LightboxPoint, b: LightboxPoint): LightboxPoint {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/**
 * Pure pinch-zoom + pan solver anchored around the two-finger midpoint relative to the
 * stage center, matching native WeChat / Photos pinch physics.
 */
export function computePinchTransform(params: {
  startZoom: number;
  startPan: LightboxPoint;
  startDistance: number;
  currentDistance: number;
  startMidpoint: LightboxPoint;
  currentMidpoint: LightboxPoint;
  stageCenter: LightboxPoint;
}): { zoom: number; pan: LightboxPoint } {
  const safeStartZoom = clampLightboxZoom(params.startZoom);
  if (
    !Number.isFinite(params.startDistance) ||
    params.startDistance <= 0 ||
    !Number.isFinite(params.currentDistance) ||
    params.currentDistance <= 0
  ) {
    return { zoom: safeStartZoom, pan: params.startPan };
  }
  const nextZoom = clampLightboxZoom(
    safeStartZoom * (params.currentDistance / params.startDistance),
  );
  if (nextZoom <= 1) {
    return { zoom: nextZoom, pan: { x: 0, y: 0 } };
  }
  const scaleRatio = nextZoom / safeStartZoom;
  const startRelX = params.startMidpoint.x - params.stageCenter.x;
  const startRelY = params.startMidpoint.y - params.stageCenter.y;
  const curRelX = params.currentMidpoint.x - params.stageCenter.x;
  const curRelY = params.currentMidpoint.y - params.stageCenter.y;
  return {
    zoom: nextZoom,
    pan: {
      x: Math.round((curRelX - (startRelX - params.startPan.x) * scaleRatio) * 100) / 100 || 0,
      y: Math.round((curRelY - (startRelY - params.startPan.y) * scaleRatio) * 100) / 100 || 0,
    },
  };
}

/**
 * Toggle between 1x and zoomed-in view on double-tap / double-click, anchoring the zoom
 * toward the tapped point relative to stage center.
 */
export function computeDoubleTapTransform(params: {
  currentZoom: number;
  tapPoint: LightboxPoint;
  stageCenter: LightboxPoint;
  targetZoom?: number;
}): { zoom: number; pan: LightboxPoint } {
  if (params.currentZoom > 1.05) {
    return { zoom: 1, pan: { x: 0, y: 0 } };
  }
  const nextZoom = clampLightboxZoom(params.targetZoom ?? LIGHTBOX_DOUBLE_TAP_ZOOM);
  const relX = params.tapPoint.x - params.stageCenter.x;
  const relY = params.tapPoint.y - params.stageCenter.y;
  return {
    zoom: nextZoom,
    pan: {
      x: Math.round(-relX * (nextZoom - 1) * 100) / 100 || 0,
      y: Math.round(-relY * (nextZoom - 1) * 100) / 100 || 0,
    },
  };
}

export interface MediaLightboxItem {
  id: string;
  name: string;
  subtitle?: string;
  kind: "image" | "video";
  mime?: string;
  src?: string;
  thumbSrc?: string;
  resolveUrl?: () => Promise<string>;
  onDownload?: (resolvedUrl: string) => Promise<void> | void;
}

export interface MediaLightboxProps {
  open: boolean;
  items: readonly MediaLightboxItem[];
  activeIndex: number;
  onSelectIndex: (index: number) => void;
  onClose: () => void;
  isZh: boolean;
  /** Optional: pin the active item into the right-hand split viewer */
  onDockToSide?: (item: MediaLightboxItem) => void;
  /** Optional test id override (default: "media-lightbox") */
  testId?: string;
}

async function blobToPngBlob(blob: Blob): Promise<Blob> {
  if (blob.type === "image/png") return blob;
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Failed to decode image"));
      el.src = objectUrl;
    });
    const width = img.naturalWidth || img.width || 1;
    const height = img.naturalHeight || img.height || 1;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas context unavailable");
    ctx.drawImage(img, 0, 0, width, height);
    const pngBlob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((out) => resolve(out), "image/png");
    });
    if (!pngBlob) throw new Error("Failed to encode PNG");
    return pngBlob;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function MediaLightbox({
  open,
  items,
  activeIndex,
  onSelectIndex,
  onClose,
  isZh,
  onDockToSide,
  testId = "media-lightbox",
}: MediaLightboxProps): React.ReactElement | null {
  const safeIndex =
    open && activeIndex >= 0 && activeIndex < items.length ? activeIndex : -1;
  const activeItem = safeIndex >= 0 ? items[safeIndex] : null;
  const canPrev = safeIndex > 0;
  const canNext = safeIndex >= 0 && safeIndex < items.length - 1;

  const [resolvedCache, setResolvedCache] = useState<Record<string, string>>({});
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState<0 | 90 | 180 | 270>(0);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);

  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const panRef = useRef(pan);
  panRef.current = pan;

  const [copyState, setCopyState] = useState<"idle" | "copied" | "error">("idle");
  const [downloading, setDownloading] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone: "info" | "error" } | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const activePointersRef = useRef<Map<number, LightboxPoint>>(new Map());
  const pinchRef = useRef<{
    startZoom: number;
    startPan: LightboxPoint;
    startDistance: number;
    startMidpoint: LightboxPoint;
    stageCenter: LightboxPoint;
  } | null>(null);
  const panDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const lastTouchTapRef = useRef<{ at: number; x: number; y: number } | null>(null);
  const suppressBackdropClickRef = useRef(false);
  const noticeTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useMobileBackHandler(open && Boolean(activeItem), onClose);

  const showNotice = useCallback((text: string, tone: "info" | "error" = "info") => {
    if (typeof window === "undefined") return;
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    setNotice({ text, tone });
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice(null);
      noticeTimerRef.current = null;
    }, 2400);
  }, []);

  // Clean up timers on unmount
  useEffect(() => {
    return () => {
      if (typeof window !== "undefined") {
        if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  // Body scroll lock while open
  useEffect(() => {
    if (!open || !activeItem || typeof document === "undefined") return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open, activeItem]);

  // Clear per-session resolved URL cache when closed so revoked blob URLs are never reused
  useEffect(() => {
    if (!open) {
      setResolvedCache({});
    }
  }, [open]);

  // Reset transform & resolve URL when active item changes
  const activeItemId = activeItem?.id ?? null;
  const activeItemSrc = activeItem?.src;
  const activeItemResolveUrl = activeItem?.resolveUrl;

  useEffect(() => {
    setZoom(1);
    setRotation(0);
    setPan({ x: 0, y: 0 });
    setIsPanning(false);
    activePointersRef.current.clear();
    pinchRef.current = null;
    panDragRef.current = null;
    lastTouchTapRef.current = null;
    suppressBackdropClickRef.current = false;
    setCopyState("idle");
    setNotice(null);

    if (!open || !activeItemId) {
      setResolvedUrl(null);
      setLoading(false);
      setError(null);
      return;
    }

    if (activeItemSrc && !activeItemResolveUrl) {
      setResolvedUrl(activeItemSrc);
      setLoading(false);
      setError(null);
      return;
    }

    const cached = resolvedCache[activeItemId];
    if (cached && retryNonce === 0) {
      setResolvedUrl(cached);
      setLoading(false);
      setError(null);
      return;
    }

    if (!activeItemResolveUrl) {
      setResolvedUrl(activeItemSrc ?? null);
      setLoading(false);
      setError(activeItemSrc ? null : isZh ? "无法加载媒体" : "Unable to load media");
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setResolvedUrl(null);

    void activeItemResolveUrl()
      .then((url) => {
        if (cancelled) return;
        setResolvedUrl(url);
        setResolvedCache((prev) =>
          prev[activeItemId] === url ? prev : { ...prev, [activeItemId]: url },
        );
      })
      .catch((err) => {
        if (cancelled) return;
        const msg =
          err instanceof Error && err.message
            ? err.message
            : isZh
              ? "加载失败，请重试"
              : "Failed to load media";
        setError(msg);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, activeItemId, activeItemSrc, activeItemResolveUrl, retryNonce, isZh]);

  const applyZoom = useCallback((updater: (prev: number) => number) => {
    setZoom((prev) => {
      const next = clampLightboxZoom(updater(prev));
      if (next <= 1) {
        setPan({ x: 0, y: 0 });
      }
      return next;
    });
  }, []);

  const handleResetView = useCallback(() => {
    setZoom(1);
    setRotation(0);
    setPan({ x: 0, y: 0 });
  }, []);

  // Non-passive wheel zoom + touch pinch prevention on image stage (stops mobile
  // WebView/browser from hijacking 2-finger pinch gestures on the outer viewport).
  useEffect(() => {
    if (!open || activeItem?.kind !== "image") return;
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.deltaY === 0) return;
      const direction: 1 | -1 = e.deltaY < 0 ? 1 : -1;
      const delta =
        Math.abs(e.deltaY) >= 50
          ? LIGHTBOX_ZOOM_STEP
          : Math.min(0.3, Math.max(0.06, Math.abs(e.deltaY) * 0.005));
      applyZoom((z) => z + direction * delta);
    };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length >= 2 || zoomRef.current > 1) {
        e.preventDefault();
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchmove", onTouchMove);
    };
  }, [open, activeItem?.kind, applyZoom]);

  // Keyboard shortcuts while open
  useEffect(() => {
    if (!open || !activeItem || typeof window === "undefined") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "ArrowLeft") {
        if (canPrev) {
          e.preventDefault();
          onSelectIndex(safeIndex - 1);
        }
        return;
      }
      if (e.key === "ArrowRight") {
        if (canNext) {
          e.preventDefault();
          onSelectIndex(safeIndex + 1);
        }
        return;
      }
      if (activeItem.kind !== "image") return;
      if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        applyZoom((z) => stepLightboxZoom(z, 1));
      } else if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        applyZoom((z) => stepLightboxZoom(z, -1));
      } else if (e.key === "0") {
        e.preventDefault();
        handleResetView();
      } else if (e.key === "r" || e.key === "R") {
        e.preventDefault();
        setRotation((r) => nextLightboxRotation(r));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    open,
    activeItem,
    canPrev,
    canNext,
    safeIndex,
    onClose,
    onSelectIndex,
    applyZoom,
    handleResetView,
  ]);

  // Effective URL: support SSR when `src` is passed synchronously before effects run
  const effectiveUrl =
    resolvedUrl ??
    (activeItem && activeItem.src && !activeItem.resolveUrl ? activeItem.src : null);

  const handleCopyImage = useCallback(async () => {
    if (!activeItem || activeItem.kind !== "image" || !effectiveUrl) return;
    if (
      typeof navigator === "undefined" ||
      !navigator.clipboard ||
      typeof navigator.clipboard.write !== "function" ||
      typeof ClipboardItem === "undefined"
    ) {
      setCopyState("error");
      showNotice(
        isZh ? "当前环境不支持复制图片到剪贴板" : "Image copy isn't supported here",
        "error",
      );
      return;
    }
    try {
      const res = await fetch(effectiveUrl);
      const blob = await res.blob();
      const pngBlob = await blobToPngBlob(blob);
      await navigator.clipboard.write([
        new ClipboardItem({ "image/png": pngBlob }),
      ]);
      setCopyState("copied");
      if (typeof window !== "undefined") {
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(() => {
          setCopyState("idle");
          copyTimerRef.current = null;
        }, 2000);
      }
    } catch {
      setCopyState("error");
      showNotice(
        isZh ? "复制图片失败，请尝试下载" : "Couldn't copy image; try downloading",
        "error",
      );
      if (typeof window !== "undefined") {
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(() => {
          setCopyState("idle");
          copyTimerRef.current = null;
        }, 2000);
      }
    }
  }, [activeItem, effectiveUrl, isZh, showNotice]);

  const handleDownload = useCallback(async () => {
    if (!activeItem || !effectiveUrl || downloading) return;
    setDownloading(true);
    try {
      if (activeItem.onDownload) {
        await activeItem.onDownload(effectiveUrl);
        return;
      }
      const res = await fetch(effectiveUrl);
      const blob = await res.blob();
      const dataBase64 = await blobToBase64(blob);
      const filename = activeItem.name || `media-${activeItem.id}`;
      const mime =
        activeItem.mime ||
        blob.type ||
        inferMimeFromFilename(filename);
      const saved = await saveDownloadedFile({
        filename,
        mime,
        dataBase64,
      });
      showNotice(
        isZh ? `已保存：${saved.location}` : `Saved: ${saved.location}`,
      );
    } catch {
      try {
        const a = document.createElement("a");
        a.href = effectiveUrl;
        a.download = activeItem.name || `media-${activeItem.id}`;
        document.body.appendChild(a);
        a.click();
        a.remove();
      } catch {
        showNotice(isZh ? "下载失败" : "Download failed", "error");
      }
    } finally {
      setDownloading(false);
    }
  }, [activeItem, effectiveUrl, downloading, isZh, showNotice]);

  const handleOpenExternal = useCallback(() => {
    if (!effectiveUrl || typeof window === "undefined") return;
    window.open(effectiveUrl, "_blank", "noopener,noreferrer");
  }, [effectiveUrl]);

  const getStageCenter = useCallback((): LightboxPoint => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) {
      return {
        x: typeof window !== "undefined" ? window.innerWidth / 2 : 0,
        y: typeof window !== "undefined" ? window.innerHeight / 2 : 0,
      };
    }
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    };
  }, []);

  const suppressBackdropTemporarily = useCallback(() => {
    suppressBackdropClickRef.current = true;
    if (typeof window !== "undefined") {
      window.setTimeout(() => {
        suppressBackdropClickRef.current = false;
      }, 120);
    }
  }, []);

  const handleStagePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (activeItem?.kind !== "image") return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      // Ignore taps on prev/next navigation buttons inside the stage
      if ((e.target as HTMLElement | null)?.closest("button")) return;

      const point = { x: e.clientX, y: e.clientY };
      if (e.pointerType !== "mouse") {
        activePointersRef.current.set(e.pointerId, point);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore if pointer capture is unavailable
        }

        if (activePointersRef.current.size === 2) {
          const [p1, p2] = Array.from(activePointersRef.current.values());
          const startDistance = computePinchDistance(p1, p2);
          if (startDistance > 0) {
            panDragRef.current = null;
            lastTouchTapRef.current = null;
            pinchRef.current = {
              startZoom: zoomRef.current,
              startPan: panRef.current,
              startDistance,
              startMidpoint: computePinchMidpoint(p1, p2),
              stageCenter: getStageCenter(),
            };
            setIsPanning(true);
            suppressBackdropTemporarily();
          }
          return;
        }

        if (activePointersRef.current.size === 1 && zoomRef.current > 1) {
          panDragRef.current = {
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            originX: panRef.current.x,
            originY: panRef.current.y,
            moved: false,
          };
          setIsPanning(true);
        }
        return;
      }

      // Desktop mouse pan (only when zoomed in)
      if (zoomRef.current <= 1) return;
      e.preventDefault();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable
      }
      panDragRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        originX: panRef.current.x,
        originY: panRef.current.y,
        moved: false,
      };
      setIsPanning(true);
    },
    [activeItem?.kind, getStageCenter, suppressBackdropTemporarily],
  );

  const handleStagePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (activePointersRef.current.has(e.pointerId)) {
        activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }

      const pinch = pinchRef.current;
      if (pinch && activePointersRef.current.size >= 2) {
        const [p1, p2] = Array.from(activePointersRef.current.values());
        const next = computePinchTransform({
          startZoom: pinch.startZoom,
          startPan: pinch.startPan,
          startDistance: pinch.startDistance,
          currentDistance: computePinchDistance(p1, p2),
          startMidpoint: pinch.startMidpoint,
          currentMidpoint: computePinchMidpoint(p1, p2),
          stageCenter: pinch.stageCenter,
        });
        setZoom(next.zoom);
        setPan(next.pan);
        return;
      }

      const drag = panDragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (!drag.moved && (Math.abs(dx) > 4 || Math.abs(dy) > 4)) {
        drag.moved = true;
      }
      setPan({ x: drag.originX + dx, y: drag.originY + dy });
    },
    [],
  );

  const finishStagePointer = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const wasTrackedTouch = activePointersRef.current.delete(e.pointerId);
      const wasPinching = Boolean(pinchRef.current);

      if (wasPinching) {
        suppressBackdropTemporarily();
        if (activePointersRef.current.size < 2) {
          pinchRef.current = null;
          if (zoomRef.current <= 1) {
            setPan({ x: 0, y: 0 });
          }
          // Seamlessly transition remaining finger into 1-finger pan if still zoomed in
          if (activePointersRef.current.size === 1 && zoomRef.current > 1) {
            const [[remainingId, remainingPt]] = Array.from(
              activePointersRef.current.entries(),
            );
            panDragRef.current = {
              pointerId: remainingId,
              startX: remainingPt.x,
              startY: remainingPt.y,
              originX: panRef.current.x,
              originY: panRef.current.y,
              moved: true,
            };
          } else {
            panDragRef.current = null;
            setIsPanning(false);
          }
        }
      } else {
        const drag = panDragRef.current;
        const moved = Boolean(drag && drag.pointerId === e.pointerId && drag.moved);
        if (drag && drag.pointerId === e.pointerId) {
          if (moved) {
            suppressBackdropTemporarily();
          }
          panDragRef.current = null;
          setIsPanning(false);
        }

        // Native-feeling touch double-tap to zoom in/out on the image
        if (
          wasTrackedTouch &&
          e.type === "pointerup" &&
          !moved &&
          activePointersRef.current.size === 0 &&
          (e.target as HTMLElement | null)?.closest(`[data-testid="${testId}-image"]`)
        ) {
          const now = Date.now();
          const prevTap = lastTouchTapRef.current;
          if (
            prevTap &&
            now - prevTap.at <= 300 &&
            Math.hypot(e.clientX - prevTap.x, e.clientY - prevTap.y) <= 32
          ) {
            lastTouchTapRef.current = null;
            const next = computeDoubleTapTransform({
              currentZoom: zoomRef.current,
              tapPoint: { x: e.clientX, y: e.clientY },
              stageCenter: getStageCenter(),
            });
            setZoom(next.zoom);
            setPan(next.pan);
            suppressBackdropTemporarily();
          } else {
            lastTouchTapRef.current = { at: now, x: e.clientX, y: e.clientY };
          }
        }
      }

      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
    },
    [getStageCenter, suppressBackdropTemporarily, testId],
  );

  const handleStageClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.target !== e.currentTarget) return;
      if (suppressBackdropClickRef.current) {
        suppressBackdropClickRef.current = false;
        return;
      }
      onClose();
    },
    [onClose],
  );

  const showFilmstrip = useMemo(() => {
    if (items.length <= 1 || items.length > 20) return false;
    return items.some((it) => Boolean(it.thumbSrc || it.src || resolvedCache[it.id]));
  }, [items, resolvedCache]);

  if (!open || !activeItem) return null;

  const displayImageSrc =
    effectiveUrl ?? activeItem.thumbSrc ?? activeItem.src ?? null;
  const isResolvingFull =
    loading && Boolean(activeItem.thumbSrc || activeItem.src) && !effectiveUrl;

  return (
    <FullscreenOverlay
      open={open}
      aria-label={activeItem.name}
      data-testid={testId}
      className="z-[120] flex flex-col bg-black/85 text-white backdrop-blur-[2px] select-none"
    >
      {/* Top translucent bar */}
      <div
        className="relative z-20 flex h-13 shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-black/45 px-4 backdrop-blur-md"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className="truncate text-sm font-medium text-white/95"
            title={activeItem.subtitle || activeItem.name}
          >
            {activeItem.name}
          </span>
          {items.length > 1 ? (
            <span
              className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 font-mono text-[11px] text-white/80"
              data-testid={`${testId}-counter`}
            >
              {safeIndex + 1} / {items.length}
            </span>
          ) : null}
          {activeItem.subtitle && activeItem.subtitle !== activeItem.name ? (
            <span
              className="hidden min-w-0 truncate font-mono text-[11px] text-white/45 md:inline"
              title={activeItem.subtitle}
            >
              {activeItem.subtitle}
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {onDockToSide ? (
            <UnstyledAction
              onClick={() => onDockToSide(activeItem)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-2.5 text-xs font-medium text-white/90 transition-colors hover:bg-white/20 hover:text-white"
              title={isZh ? "停靠到右侧面板" : "Dock to right side panel"}
              data-testid={`${testId}-dock`}
            >
              <PanelRight size={14} strokeWidth={1.85} />
              <span className="max-sm:hidden">
                {isZh ? "停靠右侧" : "Dock to side"}
              </span>
            </UnstyledAction>
          ) : null}
          <UnstyledAction
            onClick={onClose}
            aria-label={isZh ? "关闭" : "Close"}
            title={isZh ? "关闭 (Esc)" : "Close (Esc)"}
            className="inline-flex size-8 items-center justify-center rounded-lg text-white/80 transition-colors hover:bg-white/15 hover:text-white"
            data-testid={`${testId}-close`}
          >
            <X size={18} strokeWidth={2} />
          </UnstyledAction>
        </div>
      </div>

      {/* Main interactive stage */}
      <div
        ref={stageRef}
        onClick={handleStageClick}
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={finishStagePointer}
        onPointerCancel={finishStagePointer}
        className={cn(
          "relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4 sm:p-8",
          activeItem.kind === "image" && "touch-none",
        )}
        data-testid={`${testId}-stage`}
      >
        {/* Floating prev / next arrows */}
        {items.length > 1 ? (
          <>
            <UnstyledAction
              disabled={!canPrev}
              onClick={(e) => {
                e.stopPropagation();
                if (canPrev) onSelectIndex(safeIndex - 1);
              }}
              aria-label={isZh ? "上一项" : "Previous"}
              data-testid={`${testId}-prev`}
              className="absolute left-3 top-1/2 z-20 flex size-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/50 text-white/90 backdrop-blur-md transition-colors hover:bg-black/75 hover:text-white disabled:pointer-events-none disabled:opacity-25 sm:left-5"
            >
              <ChevronLeft size={20} strokeWidth={2} />
            </UnstyledAction>
            <UnstyledAction
              disabled={!canNext}
              onClick={(e) => {
                e.stopPropagation();
                if (canNext) onSelectIndex(safeIndex + 1);
              }}
              aria-label={isZh ? "下一项" : "Next"}
              data-testid={`${testId}-next`}
              className="absolute right-3 top-1/2 z-20 flex size-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/50 text-white/90 backdrop-blur-md transition-colors hover:bg-black/75 hover:text-white disabled:pointer-events-none disabled:opacity-25 sm:right-5"
            >
              <ChevronRight size={20} strokeWidth={2} />
            </UnstyledAction>
          </>
        ) : null}

        {/* Content */}
        {activeItem.kind === "image" ? (
          displayImageSrc ? (
            <div className="relative flex max-h-full max-w-full items-center justify-center pointer-events-none">
              <img
                src={displayImageSrc}
                alt={activeItem.name}
                draggable={false}
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  const next = computeDoubleTapTransform({
                    currentZoom: zoomRef.current,
                    tapPoint: { x: e.clientX, y: e.clientY },
                    stageCenter: getStageCenter(),
                    targetZoom: 2,
                  });
                  setZoom(next.zoom);
                  setPan(next.pan);
                }}
                style={{
                  transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom}) rotate(${rotation}deg)`,
                }}
                className={cn(
                  "pointer-events-auto max-h-[82vh] max-w-[90vw] rounded-md object-contain shadow-2xl touch-none",
                  !isPanning && "transition-transform duration-150 ease-out",
                  zoom > 1
                    ? isPanning
                      ? "cursor-grabbing"
                      : "cursor-grab"
                    : "cursor-zoom-in",
                )}
                data-testid={`${testId}-image`}
              />
              {isResolvingFull ? (
                <span
                  role="status"
                  aria-label={isZh ? "正在加载原图" : "Loading full image"}
                  className="pointer-events-none absolute right-3 bottom-3 flex items-center gap-1.5 rounded-full border border-white/15 bg-black/70 px-2.5 py-1 text-[11px] text-white/90 backdrop-blur-md"
                >
                  <Loader2 size={12} className="animate-spin" />
                  <span>{isZh ? "加载原图…" : "Loading…"}</span>
                </span>
              ) : null}
            </div>
          ) : loading ? (
            <div className="flex flex-col items-center gap-2.5 text-sm text-white/75">
              <Loader2 size={26} className="animate-spin" />
              <span>{isZh ? "正在加载图片…" : "Loading image…"}</span>
            </div>
          ) : (
            <div
              className="flex flex-col items-center gap-3 rounded-2xl border border-white/15 bg-neutral-900/80 px-6 py-5 text-center text-sm text-white/80 backdrop-blur-md"
              onClick={(e) => e.stopPropagation()}
            >
              <AlertCircle size={26} className="text-white/60" />
              <span>{error || (isZh ? "图片加载失败" : "Failed to load image")}</span>
              {activeItem.resolveUrl ? (
                <UnstyledAction
                  onClick={() => setRetryNonce((n) => n + 1)}
                  className="rounded-lg border border-white/20 bg-white/10 px-3 py-1 text-xs font-medium text-white transition-colors hover:bg-white/20"
                >
                  {isZh ? "重试" : "Retry"}
                </UnstyledAction>
              ) : null}
            </div>
          )
        ) : effectiveUrl ? (
          <video
            key={effectiveUrl}
            src={effectiveUrl}
            controls
            autoPlay
            playsInline
            onClick={(e) => e.stopPropagation()}
            className="max-h-[80vh] max-w-[90vw] rounded-lg bg-black shadow-2xl"
            data-testid={`${testId}-video`}
          />
        ) : loading ? (
          <div className="flex flex-col items-center gap-2.5 text-sm text-white/75">
            <Loader2 size={26} className="animate-spin" />
            <span>{isZh ? "正在加载视频…" : "Loading video…"}</span>
          </div>
        ) : (
          <div
            className="flex flex-col items-center gap-3 rounded-2xl border border-white/15 bg-neutral-900/80 px-6 py-5 text-center text-sm text-white/80 backdrop-blur-md"
            onClick={(e) => e.stopPropagation()}
          >
            <AlertCircle size={26} className="text-white/60" />
            <span>{error || (isZh ? "视频加载失败" : "Failed to load video")}</span>
            {activeItem.resolveUrl ? (
              <UnstyledAction
                onClick={() => setRetryNonce((n) => n + 1)}
                className="rounded-lg border border-white/20 bg-white/10 px-3 py-1 text-xs font-medium text-white transition-colors hover:bg-white/20"
              >
                {isZh ? "重试" : "Retry"}
              </UnstyledAction>
            ) : null}
          </div>
        )}
      </div>

      {/* Bottom area: status toast + optional thumbnail filmstrip + floating glass pill toolbar */}
      <div
        className="pointer-events-none relative z-20 flex shrink-0 flex-col items-center gap-2.5 px-4 pb-5 pt-1"
      >
        {notice ? (
          <div
            role="status"
            className={cn(
              "pointer-events-auto rounded-full border px-3 py-1 text-xs shadow-lg backdrop-blur-md",
              notice.tone === "error"
                ? "border-red-400/30 bg-red-950/85 text-red-100"
                : "border-white/15 bg-neutral-900/90 text-white/90",
            )}
          >
            {notice.text}
          </div>
        ) : null}

        {showFilmstrip ? (
          <div
            className="pointer-events-auto flex max-w-[min(92vw,720px)] items-center gap-1.5 overflow-x-auto rounded-xl border border-white/10 bg-black/55 p-1.5 backdrop-blur-md"
            onClick={(e) => e.stopPropagation()}
            data-testid={`${testId}-filmstrip`}
          >
            {items.map((item, idx) => {
              const thumb = item.thumbSrc || item.src || resolvedCache[item.id];
              const isActive = idx === safeIndex;
              return (
                <UnstyledAction
                  key={item.id}
                  onClick={() => onSelectIndex(idx)}
                  title={item.name}
                  aria-label={item.name}
                  aria-current={isActive ? "true" : undefined}
                  className={cn(
                    "relative flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md border-2 bg-neutral-900 transition-all",
                    isActive
                      ? "border-white opacity-100 shadow-md"
                      : "border-white/15 opacity-55 hover:border-white/50 hover:opacity-90",
                  )}
                >
                  {item.kind === "image" && thumb ? (
                    <img
                      src={thumb}
                      alt={item.name}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <Film size={15} className="text-white/75" />
                  )}
                </UnstyledAction>
              );
            })}
          </div>
        ) : null}

        {/* Bottom floating dark glass capsule toolbar */}
        <div
          className="pointer-events-auto flex items-center gap-1 rounded-full border border-white/15 bg-neutral-900/85 px-2.5 py-1.5 text-white shadow-2xl backdrop-blur-md"
          onClick={(e) => e.stopPropagation()}
          data-testid={`${testId}-toolbar`}
        >
          {activeItem.kind === "image" ? (
            <>
              <UnstyledAction
                onClick={() => applyZoom((z) => stepLightboxZoom(z, -1))}
                disabled={zoom <= MIN_LIGHTBOX_ZOOM}
                aria-label={isZh ? "缩小" : "Zoom out"}
                title={isZh ? "缩小 (-)" : "Zoom out (-)"}
                className="inline-flex size-8 items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/15 hover:text-white disabled:opacity-35"
                data-testid={`${testId}-zoom-out`}
              >
                <ZoomOut size={16} strokeWidth={1.85} />
              </UnstyledAction>
              <UnstyledAction
                onClick={handleResetView}
                title={isZh ? "重置为 100% (0)" : "Reset to 100% (0)"}
                className="inline-flex h-8 min-w-[52px] items-center justify-center rounded-full px-1.5 font-mono text-xs text-white/90 transition-colors hover:bg-white/15 hover:text-white"
                data-testid={`${testId}-zoom-reset`}
              >
                {Math.round(clampLightboxZoom(zoom) * 100)}%
              </UnstyledAction>
              <UnstyledAction
                onClick={() => applyZoom((z) => stepLightboxZoom(z, 1))}
                disabled={zoom >= MAX_LIGHTBOX_ZOOM}
                aria-label={isZh ? "放大" : "Zoom in"}
                title={isZh ? "放大 (+)" : "Zoom in (+)"}
                className="inline-flex size-8 items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/15 hover:text-white disabled:opacity-35"
                data-testid={`${testId}-zoom-in`}
              >
                <ZoomIn size={16} strokeWidth={1.85} />
              </UnstyledAction>
              <UnstyledAction
                onClick={() => setRotation((r) => nextLightboxRotation(r))}
                aria-label={isZh ? "顺时针旋转 90°" : "Rotate 90° clockwise"}
                title={isZh ? "旋转 90° (R)" : "Rotate 90° (R)"}
                className="inline-flex size-8 items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/15 hover:text-white"
                data-testid={`${testId}-rotate`}
              >
                <RotateCw size={15} strokeWidth={1.85} />
              </UnstyledAction>

              <span className="mx-1 h-4 w-px bg-white/15" aria-hidden="true" />

              <UnstyledAction
                disabled={!effectiveUrl}
                onClick={() => void handleCopyImage()}
                aria-label={isZh ? "复制图片" : "Copy image"}
                title={isZh ? "复制图片到剪贴板" : "Copy image to clipboard"}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors disabled:opacity-35",
                  copyState === "copied"
                    ? "bg-emerald-500/20 text-emerald-300"
                    : "text-white/85 hover:bg-white/15 hover:text-white",
                )}
                data-testid={`${testId}-copy`}
              >
                {copyState === "copied" ? (
                  <>
                    <Check size={14} strokeWidth={2.2} />
                    <span>{isZh ? "已复制" : "Copied"}</span>
                  </>
                ) : (
                  <Copy size={15} strokeWidth={1.85} />
                )}
              </UnstyledAction>
            </>
          ) : null}

          <UnstyledAction
            disabled={!effectiveUrl || downloading}
            onClick={() => void handleDownload()}
            aria-label={isZh ? "下载" : "Download"}
            title={isZh ? "下载" : "Download"}
            className="inline-flex size-8 items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/15 hover:text-white disabled:opacity-35"
            data-testid={`${testId}-download`}
          >
            {downloading ? (
              <Loader2 size={15} className="animate-spin" />
            ) : (
              <Download size={15} strokeWidth={1.85} />
            )}
          </UnstyledAction>

          <UnstyledAction
            disabled={!effectiveUrl}
            onClick={handleOpenExternal}
            aria-label={isZh ? "在新标签页打开" : "Open in new tab"}
            title={isZh ? "在新标签页打开" : "Open in new tab"}
            className="inline-flex size-8 items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/15 hover:text-white disabled:opacity-35"
            data-testid={`${testId}-open-external`}
          >
            <ExternalLink size={15} strokeWidth={1.85} />
          </UnstyledAction>
        </div>
      </div>
    </FullscreenOverlay>
  );
}
