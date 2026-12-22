import type { AgentBrowserInputEvent } from "@offdesk/shared";
import {
  TOUCH_LONG_PRESS_MS,
  TOUCH_TAP_SLOP_PX,
  dragWheelEvent,
  tapEvents,
  type Point,
} from "./agentBrowserInput";

export interface AgentBrowserTouchDeps {
  /** Client point to page CSS px; null outside the picture unless `clamp`. */
  toPage: (clientX: number, clientY: number, clamp: boolean) => Point | null;
  /** Page CSS px that one client px covers. */
  pagePerClientPx: () => number;
  /** Send now, in order, after anything queued. */
  send: (event: AgentBrowserInputEvent) => void;
  /** Moves and wheels: may be merged into one per frame. */
  queue: (event: AgentBrowserInputEvent) => void;
}

function mouse(action: "move" | "down" | "up", point: Point): AgentBrowserInputEvent {
  return {
    kind: "mouse",
    action,
    x: point.x,
    y: point.y,
    button: "left",
    buttons: action === "up" ? 0 : 1,
    click_count: action === "move" ? 0 : 1,
    modifiers: 0,
  };
}

/**
 * One finger on the live page, as the mouse the page expects:
 *
 * - a tap clicks;
 * - a swipe that starts up or down scrolls, the page following the finger;
 * - one that starts sideways, or after holding still, drags with the button
 *   down (sliders, captcha puzzles, sortable rows), in any direction from then on.
 *
 * Extra fingers are ignored.
 */
export class AgentBrowserTouch {
  private touch: {
    id: number;
    mode: "pending" | "scroll" | "drag";
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    start: Point;
    last: Point;
  } | null = null;
  private holdTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly deps: AgentBrowserTouchDeps) {}

  /** False when the touch is not one to follow (outside the page, a second finger). */
  down(id: number, clientX: number, clientY: number): boolean {
    if (this.touch) return false;
    const start = this.deps.toPage(clientX, clientY, false);
    if (!start) return false;
    this.touch = {
      id,
      mode: "pending",
      startX: clientX,
      startY: clientY,
      lastX: clientX,
      lastY: clientY,
      start,
      last: start,
    };
    this.holdTimer = setTimeout(() => this.grab(), TOUCH_LONG_PRESS_MS);
    return true;
  }

  move(id: number, clientX: number, clientY: number): void {
    const touch = this.touch;
    if (!touch || touch.id !== id) return;
    if (touch.mode === "pending") {
      const dx = Math.abs(clientX - touch.startX);
      const dy = Math.abs(clientY - touch.startY);
      if (Math.hypot(dx, dy) <= TOUCH_TAP_SLOP_PX) return;
      if (dx > dy) this.grab();
      else {
        this.clearHold();
        touch.mode = "scroll";
      }
    }
    const point = this.deps.toPage(clientX, clientY, true) ?? touch.last;
    if (touch.mode === "drag") {
      this.deps.queue(mouse("move", point));
    } else {
      this.deps.queue(
        dragWheelEvent(
          touch.start,
          clientX - touch.lastX,
          clientY - touch.lastY,
          this.deps.pagePerClientPx(),
        ),
      );
    }
    touch.last = point;
    touch.lastX = clientX;
    touch.lastY = clientY;
  }

  up(id: number, clientX: number, clientY: number): void {
    const touch = this.touch;
    if (!touch || touch.id !== id) return;
    this.clearHold();
    this.touch = null;
    if (touch.mode === "pending") {
      for (const event of tapEvents(touch.start)) this.deps.send(event);
    } else if (touch.mode === "drag") {
      this.deps.send(
        mouse("up", this.deps.toPage(clientX, clientY, true) ?? touch.last),
      );
    }
  }

  /** The system took the touch, or control was lost: let go of the button. */
  cancel(): void {
    const touch = this.touch;
    this.clearHold();
    this.touch = null;
    if (touch?.mode === "drag") this.deps.send(mouse("up", touch.last));
  }

  private grab(): void {
    const touch = this.touch;
    if (!touch || touch.mode !== "pending") return;
    this.clearHold();
    touch.mode = "drag";
    // Hover first, as a real pointer would.
    this.deps.send({
      kind: "mouse",
      action: "move",
      x: touch.start.x,
      y: touch.start.y,
      button: "none",
      buttons: 0,
    });
    this.deps.send(mouse("down", touch.start));
  }

  private clearHold(): void {
    if (this.holdTimer !== null) clearTimeout(this.holdTimer);
    this.holdTimer = null;
  }
}
