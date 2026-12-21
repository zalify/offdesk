import { describe, expect, it, vi } from "vitest";
import { FeedbackError, submitFeedback, feedbackErrorMessage } from "./feedbackApi";
import { buildFeedbackEnvironment } from "./feedbackEnvironment";

const environment = buildFeedbackEnvironment({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X)", inApp: true });

function input() {
  return {
    description: "节点不上报配额 token=abc123secret",
    environment,
    logs: "Authorization: Bearer abcdefghijklmnop",
    screenshots: [new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" })],
    clientKey: "11111111-2222-4333-8444-555555555555",
  };
}

describe("submitFeedback", () => {
  it("posts the form to Cloud and returns the issue", async () => {
    const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
      new Response(JSON.stringify({ number: 42, url: "", task: "OFF-300" }), { status: 201 }),
    );
    const receipt = await submitFeedback(input(), { fetchImpl: fetchImpl as unknown as typeof fetch, baseUrl: "https://cloud.test/", token: "tok" });
    expect(receipt).toEqual({ number: 42, url: "" });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://cloud.test/api/feedback");
    expect((init?.headers as Record<string, string>).authorization).toBe("Bearer tok");
    const form = init?.body as FormData;
    expect(form.get("description")).toBe("节点不上报配额 token=[已隐藏]");
    expect(form.get("logs")).not.toContain("abcdefghijklmnop");
    expect(JSON.parse(form.get("environment") as string).platform).toBe("ios");
    expect(form.getAll("screenshots")).toHaveLength(1);
    expect(form.get("clientKey")).toBe("11111111-2222-4333-8444-555555555555");
  });

  it("retries without the account after a 401", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response("{}", { status: 401 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ number: 7, url: "u" }), { status: 201 }));
    await submitFeedback(input(), { fetchImpl, baseUrl: "https://cloud.test", token: "old" });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[1][1].headers).toBeUndefined();
  });

  it("turns failures into codes people can act on", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: "rate_limited" }), { status: 429 }));
    const error = await submitFeedback(input(), { fetchImpl, baseUrl: "https://cloud.test", token: null }).catch((e) => e);
    expect(error).toBeInstanceOf(FeedbackError);
    expect(feedbackErrorMessage(error, true)).toContain("太频繁");
    const offline = await submitFeedback(input(), {
      fetchImpl: vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
      baseUrl: "https://cloud.test",
      token: null,
    }).catch((e) => e);
    expect(feedbackErrorMessage(offline, true)).toContain("网络");
    expect(feedbackErrorMessage(new FeedbackError("feedback_in_progress", 409), true)).toContain("还在处理");
  });
});
