import { describe, expect, it } from "vitest";
import {
  formatSwarmStripHeadline,
  summarizeSwarmMembers,
} from "./SwarmStatusStrip.web";
import type { SwarmMemberInfo } from "@/lib/terminalTranscriptApi";

describe("SwarmStatusStrip helpers", () => {
  const sample: SwarmMemberInfo[] = [
    {
      name: "backend",
      conversation_id: "c-1",
      model: "gemini-3-pro",
      state: "working",
    },
    {
      name: "frontend",
      conversation_id: "c-2",
      model: "claude-opus-4-6",
      state: "working",
    },
    {
      name: "verifier",
      conversation_id: "c-3",
      state: "idle",
    },
    {
      name: "old-helper",
      conversation_id: "c-4",
      state: "stopped",
    },
  ];

  it("counts working, idle, and stopped workers accurately", () => {
    expect(summarizeSwarmMembers(sample)).toEqual({
      total: 4,
      working: 2,
      idle: 1,
      stopped: 1,
    });
    expect(summarizeSwarmMembers([])).toEqual({
      total: 0,
      working: 0,
      idle: 0,
      stopped: 0,
    });
  });

  it("formats concise English and Chinese headlines", () => {
    expect(formatSwarmStripHeadline(sample, false)).toBe(
      "Swarm · 2 working · 1 idle",
    );
    expect(formatSwarmStripHeadline(sample, true)).toBe(
      "Swarm · 2 运行中 · 1 空闲",
    );

    const allStopped: SwarmMemberInfo[] = [
      { name: "done-1", conversation_id: "c-9", state: "stopped" },
      { name: "done-2", conversation_id: "c-10", state: "stopped" },
    ];
    expect(formatSwarmStripHeadline(allStopped, false)).toBe(
      "Swarm · 2 stopped",
    );
    expect(formatSwarmStripHeadline(allStopped, true)).toBe(
      "Swarm · 2 已结束",
    );
  });
});
