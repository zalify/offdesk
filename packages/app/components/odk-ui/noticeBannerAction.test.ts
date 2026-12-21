import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { useOdkUiStore } from "@/lib/odkUiStore";
import { NoticeBanner, NoticeBannerAction, NoticeBannerActionButton } from "./patterns";

const KEY = "task-ai:retry:t1:1";
// The button's disabled attribute (its class list also mentions `disabled:` variants)
const DISABLED = /<button[^>]*\sdisabled=""/;

function renderBanner(extra: Record<string, unknown> = {}) {
  return renderToStaticMarkup(
    createElement(NoticeBanner, {
      tone: "danger",
      title: "本机 PM AI 分析失败",
      actions: createElement(NoticeBannerAction, {
        actionKey: KEY,
        onAction: () => {},
        runningLabel: "重试中…",
        children: "重试 AI 分析",
        ...extra,
      }),
    }),
  );
}

describe("runTrackedAction (Zustand)", () => {
  beforeEach(() => useOdkUiStore.setState({ actionStates: {} }));

  it("records a tap as running, then done", async () => {
    let release!: () => void;
    const run = useOdkUiStore
      .getState()
      .runTrackedAction(KEY, () => new Promise<void>((r) => (release = r)));
    expect(useOdkUiStore.getState().actionStates[KEY]?.status).toBe("running");
    release();
    await run;
    expect(useOdkUiStore.getState().actionStates[KEY]?.status).toBe("done");
  });

  it("ignores a second tap while the first still runs", async () => {
    let calls = 0;
    let release!: () => void;
    const first = useOdkUiStore.getState().runTrackedAction(KEY, () => {
      calls += 1;
      return new Promise<void>((r) => (release = r));
    });
    await useOdkUiStore.getState().runTrackedAction(KEY, () => {
      calls += 1;
    });
    release();
    await first;
    expect(calls).toBe(1);
  });

  it("keeps a failure in the state instead of throwing", async () => {
    await useOdkUiStore.getState().runTrackedAction(KEY, async () => {
      throw new Error("Request timed out after 20s");
    });
    expect(useOdkUiStore.getState().actionStates[KEY]).toMatchObject({
      status: "failed",
      error: "Request timed out after 20s",
    });
    useOdkUiStore.getState().clearActionState(KEY);
    expect(useOdkUiStore.getState().actionStates[KEY]).toBeUndefined();
  });
});

function renderButton(status: "idle" | "running" | "done" | "failed", extra: Record<string, unknown> = {}) {
  return renderToStaticMarkup(
    createElement(NoticeBannerActionButton, {
      status,
      onClick: () => {},
      runningLabel: "重试中…",
      children: "重试 AI 分析",
      ...extra,
    }),
  );
}

describe("NoticeBannerAction", () => {
  beforeEach(() => useOdkUiStore.setState({ actionStates: {} }));

  it("puts the actions on their own row under the text on narrow screens", () => {
    const html = renderBanner();
    // flex-col below the 32rem container breakpoint, one row from it
    expect(html).toContain("flex flex-col");
    expect(html).toContain("@lg:flex-row");
    expect(html.indexOf("本机 PM AI 分析失败")).toBeLessThan(html.indexOf("重试 AI 分析"));
    expect(html).toContain('data-action-state="idle"');
  });

  it("shows the recorded state: spinner and no second tap while running", () => {
    expect(renderButton("idle")).not.toMatch(DISABLED);

    const running = renderButton("running");
    expect(running).toContain('data-action-state="running"');
    expect(running).toContain("重试中…");
    expect(running).toMatch(DISABLED);

    expect(renderButton("done")).toMatch(DISABLED);
    expect(renderButton("done", { disableWhenDone: false })).not.toMatch(DISABLED);

    const failed = renderButton("failed");
    expect(failed).toContain('data-action-state="failed"');
    expect(failed).not.toMatch(DISABLED);
  });
});
