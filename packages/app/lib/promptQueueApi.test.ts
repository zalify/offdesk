import { describe, expect, it, vi } from "vitest";
import {
  buildPromptQueuePath,
  buildTerminalRewindCheckpointPath,
  buildTerminalRewindPath,
  checkTerminalRewindCheckpoint,
  moveQueueItem,
  rewindTerminalMessage,
} from "./promptQueueApi";

describe("promptQueueApi", () => {
  it("builds encoded queue paths for all endpoints", () => {
    expect(buildPromptQueuePath("term/1")).toBe("/api/terminals/term%2F1/queue");
    expect(buildPromptQueuePath("t1", "steer")).toBe("/api/terminals/t1/queue/steer");
    expect(buildPromptQueuePath("t1", "item-1/jump")).toBe(
      "/api/terminals/t1/queue/item-1/jump",
    );
    expect(buildTerminalRewindPath("term/1")).toBe("/api/terminals/term%2F1/rewind");
    expect(buildTerminalRewindCheckpointPath("term/1", "seq-5")).toBe(
      "/api/terminals/term%2F1/rewind/checkpoint?message_id=seq-5",
    );
    expect(buildTerminalRewindCheckpointPath("term/1", "seq-5", "fix bug")).toBe(
      "/api/terminals/term%2F1/rewind/checkpoint?message_id=seq-5&text=fix+bug",
    );
    expect(buildTerminalRewindCheckpointPath("t1", "10:0", "")).toBe(
      "/api/terminals/t1/rewind/checkpoint?message_id=10%3A0",
    );
  });

  it("checks rewind checkpoint availability with GET and optional AbortSignal", async () => {
    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            can_restore_files: true,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );
    const prevFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as typeof fetch;
    try {
      const controller = new AbortController();
      const status = await checkTerminalRewindCheckpoint(
        "sess-1",
        "seq-3",
        "refactor parser",
        controller.signal,
      );
      expect(status).toEqual({ can_restore_files: true });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toContain(
        "/api/terminals/sess-1/rewind/checkpoint?message_id=seq-3&text=refactor+parser",
      );
      expect(init.method).toBe("GET");
      expect(init.signal).toBe(controller.signal);
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it("forwards revert_files only when requested in rewindTerminalMessage", async () => {
    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            terminal_id: "t1",
            agent: "antigravity",
            session_id: "conv-1",
            files_restored: true,
            portable: true,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );
    const prevFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as typeof fetch;
    try {
      await rewindTerminalMessage("t1", "10:0", "hello", "dev-1");
      const res2 = await rewindTerminalMessage("t1", "20:0", "edit", "dev-1", true);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      const body1 = JSON.parse(String(fetchMock.mock.calls[0][1]?.body ?? "{}"));
      const body2 = JSON.parse(String(fetchMock.mock.calls[1][1]?.body ?? "{}"));
      expect(body1).toEqual({
        message_id: "10:0",
        text: "hello",
        device_id: "dev-1",
      });
      expect(body2).toEqual({
        message_id: "20:0",
        text: "edit",
        device_id: "dev-1",
        revert_files: true,
      });
      expect(res2).toEqual({
        terminal_id: "t1",
        agent: "antigravity",
        session_id: "conv-1",
        files_restored: true,
        portable: true,
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it("moves queue items up and down within bounds", () => {
    const items = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(moveQueueItem(items, "b", "up")).toEqual(["b", "a", "c"]);
    expect(moveQueueItem(items, "b", "down")).toEqual(["a", "c", "b"]);
    expect(moveQueueItem(items, "a", "up")).toEqual(["a", "b", "c"]);
    expect(moveQueueItem(items, "c", "down")).toEqual(["a", "b", "c"]);
    expect(moveQueueItem(items, "missing", "up")).toEqual(["a", "b", "c"]);
  });
});
