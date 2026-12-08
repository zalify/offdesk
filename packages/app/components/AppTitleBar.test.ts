import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AppTitleBar } from "./AppTitleBar.web";

const ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 16; SM-F977B) AppleWebKit/537.36";
const LINUX_DESKTOP_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36";

function render(): string {
  return renderToStaticMarkup(createElement(AppTitleBar, { isMobile: false }));
}

describe("AppTitleBar", () => {
  const ORIGINAL_WINDOW = globalThis.window;
  const ORIGINAL_NAVIGATOR = globalThis.navigator;

  afterEach(() => {
    vi.unstubAllGlobals();
    if (ORIGINAL_WINDOW === undefined) {
      // @ts-expect-error -- cleanup
      delete globalThis.window;
    } else {
      vi.stubGlobal("window", ORIGINAL_WINDOW);
    }
    if (ORIGINAL_NAVIGATOR === undefined) {
      // @ts-expect-error -- cleanup
      delete globalThis.navigator;
    } else {
      vi.stubGlobal("navigator", ORIGINAL_NAVIGATOR);
    }
  });

  it("renders nothing outside Tauri (plain web)", () => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("navigator", { userAgent: LINUX_DESKTOP_UA });
    expect(render()).toBe("");
  });

  it("renders nothing in the Tauri Android shell — no window to minimize/maximize", () => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    vi.stubGlobal("navigator", { userAgent: ANDROID_UA });
    expect(render()).toBe("");
  });

  it("renders the drag region and window controls on Tauri desktop", () => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    vi.stubGlobal("navigator", { userAgent: LINUX_DESKTOP_UA });
    const html = render();
    expect(html).toContain("data-tauri-drag-region");
  });
});

describe("AppTitleBar pinned terminals", () => {
  afterEach(() => vi.unstubAllGlobals());

  const noop = () => {};
  const terminal = (id: string, over: Record<string, unknown> = {}) => ({
    id, machine_id: "m1", title: id, cwd: "/srv/app", reachable: true, ...over,
  });

  it("draws state with a word, keeps 终端 the selected tab and gives pins no tab role", () => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("navigator", { userAgent: LINUX_DESKTOP_UA });
    const items = [
      terminal("ask", { attention: "confirmation" }),
      terminal("busy", { last_activity_ms: Date.now() }),
      terminal("gone", { reachable: false }),
    ].map((t) => ({ pin: { id: t.id, machineId: "m1", title: t.id }, terminal: t as never }));
    const html = renderToStaticMarkup(
      createElement(AppTitleBar, {
        isMobile: false,
        tabs: {
          page: "workbench",
          artifacts: [],
          onSelectPage: noop,
          onSelectArtifact: noop,
          onCloseArtifact: noop,
          pins: {
            items: [...items, { pin: { id: "away", machineId: "m2", title: "remembered" }, terminal: null }],
            focusedId: "busy",
            onJump: noop,
            onUnpin: noop,
          },
        },
      }),
    );
    const button = (testId: string) =>
      new RegExp(`<button[^>]*data-testid="${testId}"[^>]*>.*?</button>`).exec(html)?.[0] ?? "";

    expect(html).toContain('role="group" aria-label="固定的终端"');
    expect(button("title-tab-workbench")).toContain('aria-selected="true"');
    expect(button("title-pin-ask")).toContain("等你");
    expect(button("title-pin-busy")).toContain('aria-label="运行中"');
    expect(button("title-pin-busy")).toContain('aria-current="true"');
    expect(button("title-pin-ask")).not.toContain("aria-current");
    expect(button("title-pin-gone")).toContain('data-state="offline"');
    expect(button("title-pin-away")).toContain('data-state="offline"');
    expect(button("title-pin-away")).toContain("remembered");
    for (const id of ["ask", "busy", "gone", "away"]) {
      expect(button(`title-pin-${id}`)).not.toContain('role="tab"');
    }
    // Order: 终端, then the pins.
    expect(html.indexOf("title-tab-workbench")).toBeLessThan(html.indexOf("title-pin-ask"));
  });
});
