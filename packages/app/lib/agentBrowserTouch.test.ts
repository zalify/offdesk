import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentBrowserInputEvent } from "@offdesk/shared";
import { AgentBrowserTouch } from "./agentBrowserTouch";

function setup() {
  const events: AgentBrowserInputEvent[] = [];
  const push = (event: AgentBrowserInputEvent) => void events.push(event);
  const touch = new AgentBrowserTouch({
    // The page is drawn at half size, 100 client px wide.
    toPage: (x, y, clamp) => {
      if (!clamp && (x < 0 || x > 100)) return null;
      return { x: Math.min(100, Math.max(0, x)) * 2, y: y * 2 };
    },
    pagePerClientPx: () => 2,
    send: push,
    queue: push,
  });
  const seen = () =>
    events.map((e) =>
      e.kind === "mouse"
        ? `${e.action} ${e.x},${e.y} b${e.buttons}${e.buttons && e.button !== "left" ? " wrong button" : ""}`
        : e.kind === "wheel"
          ? `wheel ${(e.delta_x ?? 0) + 0},${(e.delta_y ?? 0) + 0}`
          : e.kind,
    );
  return { touch, seen };
}

describe("AgentBrowserTouch", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("clicks on a tap, small wobble included", () => {
    const { touch, seen } = setup();
    expect(touch.down(1, 10, 10)).toBe(true);
    touch.move(1, 13, 12);
    touch.up(1, 13, 12);
    expect(seen()).toEqual(["move 20,20 b0", "down 20,20 b1", "up 20,20 b0"]);
  });

  it("drags a slider when the finger starts sideways, then follows it anywhere", () => {
    const { touch, seen } = setup();
    touch.down(1, 10, 10);
    touch.move(1, 30, 12);
    touch.move(1, 40, 60);
    touch.up(1, 400, 60);
    expect(seen()).toEqual([
      "move 20,20 b0",
      "down 20,20 b1",
      "move 60,24 b1",
      "move 80,120 b1",
      "up 200,120 b0",
    ]);
  });

  it("scrolls with the finger when it starts up or down, without a click", () => {
    const { touch, seen } = setup();
    touch.down(1, 50, 80);
    touch.move(1, 50, 60);
    touch.move(1, 50, 55);
    touch.up(1, 50, 55);
    expect(seen()).toEqual(["wheel 0,40", "wheel 0,10"]);
  });

  it("holding still first drags in any direction", () => {
    const { touch, seen } = setup();
    touch.down(1, 10, 10);
    vi.advanceTimersByTime(500);
    touch.move(1, 10, 40);
    touch.up(1, 10, 40);
    expect(seen()).toEqual([
      "move 20,20 b0",
      "down 20,20 b1",
      "move 20,80 b1",
      "up 20,80 b0",
    ]);
  });

  it("releases the button when the touch is cancelled", () => {
    const { touch, seen } = setup();
    touch.down(1, 10, 10);
    touch.move(1, 30, 10);
    touch.cancel();
    touch.up(1, 30, 10);
    expect(seen().at(-1)).toBe("up 60,20 b0");
    expect(seen()).toHaveLength(4);
  });

  it("ignores a second finger and touches outside the page", () => {
    const { touch, seen } = setup();
    expect(touch.down(1, 101, 10)).toBe(false);
    touch.down(1, 10, 10);
    expect(touch.down(2, 20, 20)).toBe(false);
    touch.move(2, 90, 20);
    touch.up(2, 90, 20);
    expect(seen()).toEqual([]);
  });
});
