import { describe, expect, it } from "vitest";
import {
  emitBotSyncEvent,
  isBotSyncEvent,
  mergeBotEventEntry,
  subscribeBotSyncEvents,
  type BotSyncEvent,
} from "./botEvents";

describe("botEvents", () => {
  it("recognizes all five agent_session BrowserEvent variants", () => {
    expect(isBotSyncEvent({ type: "agent_session_created", session: {} })).toBe(true);
    expect(isBotSyncEvent({ type: "agent_session_updated", session: {} })).toBe(true);
    expect(isBotSyncEvent({ type: "agent_session_destroyed", session_id: "s1" })).toBe(true);
    expect(
      isBotSyncEvent({ type: "agent_session_event", session_id: "s1", seq: 1, event: {} }),
    ).toBe(true);
    expect(
      isBotSyncEvent({
        type: "agent_session_rewound",
        session_id: "s1",
        cut_before_seq: 5,
        last_event_seq: 9,
        files_restored: true,
        portable: false,
      }),
    ).toBe(true);
    expect(isBotSyncEvent({ type: "draft_updated" })).toBe(false);
    expect(isBotSyncEvent(null)).toBe(false);
  });

  it("delivers emitted events to subscribers and stops after unsubscribe", () => {
    const received: BotSyncEvent[] = [];
    const unsub = subscribeBotSyncEvents((ev) => received.push(ev));
    emitBotSyncEvent({
      type: "agent_session_event",
      session_id: "s1",
      seq: 1,
      event: { type: "agent_message_chunk", text: "hi" },
    });
    unsub();
    emitBotSyncEvent({ type: "agent_session_destroyed", session_id: "s1" });
    expect(received).toHaveLength(1);
    expect(received[0].type).toBe("agent_session_event");
  });

  it("merges and deduplicates BotEventEntry by monotonic seq", () => {
    const e1 = { seq: 1, event: { type: "user_message", text: "hi" } };
    const e2 = { seq: 2, event: { type: "agent_message_chunk", text: "ok" } };
    const merged = mergeBotEventEntry(mergeBotEventEntry([], e1), e2);
    expect(merged.map((e) => e.seq)).toEqual([1, 2]);
    // Duplicate seq is ignored
    expect(mergeBotEventEntry(merged, e2)).toBe(merged);
  });
});
