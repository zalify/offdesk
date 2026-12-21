import { afterEach, describe, expect, it, vi } from "vitest";
import { getTerminalSessionView } from "./terminalTranscriptApi";

const okBody = {
  terminal_id: "t",
  machine_id: "m",
  found: true,
  messages: [],
  queued_prompts: [],
  activity: "idle",
  revision_ms: 1,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("getTerminalSessionView", () => {
  it("keeps using the session view after one terminal's machine is offline", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("Machine not found or offline", { status: 404 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(okBody), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await getTerminalSessionView("offline", "t1")).toBeNull();
    expect(await getTerminalSessionView("m", "t2")).toMatchObject({ found: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("stops asking a Hub that has no session-view route", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("", { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await getTerminalSessionView("m", "t1")).toBeNull();
    expect(await getTerminalSessionView("m", "t2")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
