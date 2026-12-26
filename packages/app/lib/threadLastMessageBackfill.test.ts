import { describe, expect, it } from "vitest";
import {
  backfillTargets,
  hubTimedThreadIds,
  latestMessageAt,
  transcriptActivityAt,
} from "./threadLastMessageBackfill";

describe("latestMessageAt", () => {
  it("takes the latest real message time and ignores messages without one", () => {
    expect(latestMessageAt([{ at_ms: 5 }, {}, { at_ms: 9 }, { at_ms: Number.NaN }])).toBe(9);
    expect(latestMessageAt([{}, {}])).toBe(0);
  });
});

describe("backfillTargets", () => {
  const rec = (id: string, updatedAt: number, machineId: string | null = "m") =>
    ({ id, updatedAt, machineId }) as { id: string; updatedAt: number; machineId: string };
  it("reads conversations not read yet, most recent first, once per session", () => {
    const known = new Map([["seen", 100]]);
    const tried = new Set(["tried"]);
    const targets = backfillTargets(
      [rec("old", 1), rec("seen", 50), rec("tried", 60), rec("new", 70), rec("nomachine", 80, null)],
      (id) => known.get(id),
      tried,
    );
    expect(targets.map((t) => t.id)).toEqual(["new", "old"]);
    expect(backfillTargets([rec("a", 1), rec("b", 2), rec("c", 3)], () => undefined, new Set(), 2).map((t) => t.id)).toEqual(["c", "b"]);
  });
});

describe("hubTimedThreadIds", () => {
  it("names the conversations the Hub gives a last message time for", () => {
    const terminals = [{ id: "a", last_message_ms: 5 }, { id: "b" }, { id: "c", last_message_ms: null }];
    expect([...hubTimedThreadIds(terminals as Parameters<typeof hubTimedThreadIds>[0])]).toEqual(["a"]);
    expect(hubTimedThreadIds(undefined).size).toBe(0);
  });
});

describe("transcriptActivityAt", () => {
  const NOW = 1_000_000;
  it("moves a conversation to its last real message, history or not", () => {
    const msgs = [{ id: "a", at_ms: 10 }, { id: "b", at_ms: 30 }, { id: "c" }];
    expect(transcriptActivityAt(msgs, false, NOW)).toBe(30);
    expect(transcriptActivityAt(msgs, true, NOW)).toBe(30);
  });

  it("never stamps a conversation as just active for opening it", () => {
    // Loading the history: messages without a time leave the list alone
    expect(transcriptActivityAt([{ id: "a" }, { id: "b" }], false, NOW)).toBe(0);
    expect(transcriptActivityAt([], false, NOW)).toBe(0);
    expect(transcriptActivityAt([], true, NOW)).toBe(0);
  });

  it("counts a new message without a time as now", () => {
    expect(transcriptActivityAt([{ id: "a" }], true, NOW)).toBe(NOW);
  });

  it("leaves our own unconfirmed messages out (counted when sent)", () => {
    expect(transcriptActivityAt([{ id: "optimistic-send-1", at_ms: 50 }], true, NOW)).toBe(0);
    expect(
      transcriptActivityAt([{ id: "optimistic-send-1", at_ms: 50 }, { id: "r", at_ms: 20 }], true, NOW),
    ).toBe(20);
  });
});
