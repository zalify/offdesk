import React from "react";
import { createPortal } from "react-dom";
import { ChevronLeft } from "lucide-react";
import { cn } from "@/lib/cn";
import { moveEdgeSwipe, startEdgeSwipe, type EdgeSwipe } from "@/lib/edgeSwipe";

/**
 * A swipe in from the left edge goes back, where the system has no such gesture for the app
 * (the iPhone app). An arrow comes in with the finger, and fills once letting go goes back.
 * The shell renders it once; pages register their way back with `useMobileBackHandler`.
 */
export function EdgeBack({
  canGoBack,
  onBack,
}: {
  /** Asked when a finger comes down: nothing shows where there is no way back. */
  canGoBack: () => boolean;
  onBack: () => void;
}) {
  const [shown, setShown] = React.useState<EdgeSwipe | null>(null);
  const latest = React.useRef({ canGoBack, onBack });
  latest.current = { canGoBack, onBack };

  React.useEffect(() => {
    let swipe: EdgeSwipe | null = null;
    const end = () => {
      swipe = null;
      setShown(null);
    };
    const onStart = (e: TouchEvent) => {
      const touch = e.touches[0];
      // A second finger makes it something else, a pinch
      if (!touch || e.touches.length > 1) return end();
      const started = startEdgeSwipe(touch.clientX, touch.clientY, e.timeStamp);
      swipe = started && latest.current.canGoBack() ? started : null;
    };
    const onMove = (e: TouchEvent) => {
      const touch = e.touches[0];
      if (!swipe || !touch) return;
      swipe = moveEdgeSwipe(swipe, touch.clientX, touch.clientY, e.timeStamp);
      if (swipe.phase !== "swiping") return;
      // What is under the finger doesn't also pull or drag along
      e.stopPropagation();
      setShown(swipe);
    };
    const onEnd = () => {
      const goes = swipe?.phase === "swiping" && swipe.armed;
      end();
      if (goes) latest.current.onBack();
    };
    const options = { capture: true, passive: true };
    window.addEventListener("touchstart", onStart, options);
    window.addEventListener("touchmove", onMove, options);
    window.addEventListener("touchend", onEnd, options);
    window.addEventListener("touchcancel", end, options);
    return () => {
      window.removeEventListener("touchstart", onStart, options);
      window.removeEventListener("touchmove", onMove, options);
      window.removeEventListener("touchend", onEnd, options);
      window.removeEventListener("touchcancel", end, options);
    };
  }, []);

  // Where it was, while it slides out
  const y = React.useRef(0);
  if (shown) y.current = shown.y;
  return createPortal(
    <>
      {/* A framed page keeps its touches to itself; its very edge is ours */}
      <div
        aria-hidden="true"
        className="fixed inset-y-0 left-0 z-[120] hidden w-3 [body:has(iframe)_&]:block"
      />
      <div
        aria-hidden="true"
        data-testid="edge-back"
        data-armed={shown?.armed ? "" : undefined}
        style={{
          top: y.current,
          transform: `translate(${shown ? Math.min(shown.dx * 0.6, 56) - 44 : -52}px, -50%)`,
        }}
        className={cn(
          "pointer-events-none fixed left-0 z-[120] flex size-10 items-center justify-center rounded-full border shadow-lg/5",
          shown?.armed
            ? "border-primary bg-primary text-primary-foreground"
            : "bg-popover text-foreground-secondary",
          shown ? "transition-colors" : "transition-transform duration-200 motion-reduce:transition-none",
        )}
      >
        <ChevronLeft size={20} />
      </div>
    </>,
    document.body,
  );
}
