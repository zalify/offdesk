import React from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/cn";
import { movePullDown, PULL_DOWN_MAX_PX, startPullDown, type PullDown } from "@/lib/pullDown";

/** Whether nothing under the finger, up to the area itself, has anywhere to scroll up to. */
function canPull(area: HTMLElement, target: EventTarget | null): boolean {
  if (!(target instanceof Element) || target.closest("[data-sorting]")) return false;
  for (let at: Element | null = target; at; at = at.parentElement) {
    if (at.scrollTop > 1) return false;
    if (at === area) return true;
  }
  // From a menu or a sheet, which React puts inside but the page doesn't
  return false;
}

/**
 * A list that comes down with the finger when it is at its top, and opens something when it is
 * let go far enough down. Everywhere else it scrolls as always.
 *
 * It follows the finger without rendering or laying anything out: only the transform changes, by
 * fractions of a pixel too. A height that grows lays the whole list out again in every frame. And
 * it takes the touch from the browser once it is a pull, so that nothing else moves with it.
 */
export function PullDownArea({
  enabled,
  onPull,
  hint,
  armedHint,
  children,
}: {
  enabled: boolean;
  onPull: () => void;
  /** Above the list while it is pulled: what pulling on does. */
  hint: string;
  /** And what letting go does now. */
  armedHint: string;
  children: React.ReactNode;
}) {
  const areaRef = React.useRef<HTMLDivElement | null>(null);
  const contentRef = React.useRef<HTMLDivElement | null>(null);
  const [armed, setArmed] = React.useState(false);
  const latest = React.useRef({ enabled, onPull });
  latest.current = { enabled, onPull };

  React.useEffect(() => {
    const area = areaRef.current;
    const content = contentRef.current;
    if (!area || !content) return;
    let pull: PullDown | null = null;

    const letGo = () => {
      if (pull?.phase === "pulling") {
        // Back where it was already, there is no transition to end
        if (pull.offset > 0) content.dataset.settling = "";
        content.style.transform = pull.offset > 0 ? "translate3d(0, 0, 0)" : "";
        setArmed(false);
      }
      pull = null;
    };
    const settled = (e: TransitionEvent) => {
      if (e.target !== content || pull?.phase === "pulling") return;
      delete content.dataset.settling;
      content.style.transform = "";
    };
    const onStart = (e: TouchEvent) => {
      letGo();
      const touch = e.touches[0];
      // A second finger makes it something else, a pinch
      if (!touch || e.touches.length > 1) return;
      if (latest.current.enabled && canPull(area, e.target)) {
        pull = startPullDown(touch.clientX, touch.clientY);
      }
    };
    const onMove = (e: TouchEvent) => {
      const touch = e.touches[0];
      if (!pull || !touch || e.touches.length > 1) return;
      const before = pull;
      pull = movePullDown(pull, touch.clientX, touch.clientY);
      if (pull.phase !== "pulling") return;
      if (before.phase === "undecided") {
        // A long press may have opened something since, or picked the row up
        if (!latest.current.enabled || !canPull(area, e.target)) {
          pull = null;
          return;
        }
        delete content.dataset.settling;
      }
      if (e.cancelable) e.preventDefault();
      content.style.transform = `translate3d(0, ${pull.offset}px, 0)`;
      if (pull.armed !== before.armed) setArmed(pull.armed);
    };
    const onEnd = () => {
      const opens = pull?.phase === "pulling" && pull.armed;
      letGo();
      if (opens) latest.current.onPull();
    };

    area.addEventListener("touchstart", onStart, { passive: true });
    area.addEventListener("touchmove", onMove, { passive: false });
    area.addEventListener("touchend", onEnd, { passive: true });
    area.addEventListener("touchcancel", letGo, { passive: true });
    content.addEventListener("transitionend", settled);
    return () => {
      area.removeEventListener("touchstart", onStart);
      area.removeEventListener("touchmove", onMove);
      area.removeEventListener("touchend", onEnd);
      area.removeEventListener("touchcancel", letGo);
      content.removeEventListener("transitionend", settled);
    };
  }, []);

  return (
    <div
      ref={areaRef}
      data-testid="pull-down-area"
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      <div
        ref={contentRef}
        data-testid="pull-down-content"
        className="relative flex min-h-0 flex-1 flex-col data-settling:transition-transform data-settling:duration-300 data-settling:ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:data-settling:duration-[1ms]"
      >
        <div
          aria-hidden="true"
          data-testid="pull-down-hint"
          data-armed={armed ? "" : undefined}
          style={{ height: PULL_DOWN_MAX_PX }}
          className={cn(
            "pointer-events-none absolute inset-x-0 bottom-full flex items-end justify-center gap-1.5 pb-3 text-xs transition-colors",
            armed ? "font-medium text-foreground" : "text-foreground-muted",
          )}
        >
          <ChevronDown
            className={cn("size-4 transition-transform duration-150", armed && "rotate-180")}
          />
          <span>{armed ? armedHint : hint}</span>
        </div>
        {children}
      </div>
    </div>
  );
}
